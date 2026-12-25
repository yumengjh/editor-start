//! Signing in, for platforms that cannot be given a key (claude.ai, ChatGPT).
//!
//! A small authorization server: OAuth 2.1 with authorization codes, PKCE and
//! refresh tokens, and nothing else. What is unusual is where one says yes. No
//! password is typed into a web page. The page that the platform opens shows a
//! short code; the person types it into the application, on a device that has
//! the password, sees there who wants in, and says what it may do. The device
//! wraps the keys of the content with a secret that becomes the authorization
//! code. From then on they travel with the tokens: whoever has a token has the
//! half that this server does not keep.
//!
//! ```text
//! platform ─▶ /oauth/authorize ─▶ page with a code ◀─ person ─▶ application
//!                                       │                           │ find, approve
//! platform ◀── authorization code ──────┴──────── OAuth ◀───────────┘
//!     └─▶ /oauth/token ─▶ access token (an hour) and refresh token
//! ```
//!
//! What waits for a yes is only in memory. Tokens are the application's to
//! keep, see [`Logins`]: their SHA-256 and what they wrap, never themselves.

mod client;

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use axum::body::Bytes;
use axum::extract::{ConnectInfo, DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD};
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::task::spawn_blocking;
use url::{form_urlencoded, Url};
use yueditor_server::{Error, Result};
use zeroize::Zeroizing;

use crate::http::{address, KEY_START};
use crate::vault::ContentKeys;
use crate::Json;

pub use client::Client;
use client::{Clients, Fetch};

const MINUTE: i64 = 60 * 1000;
const DAY: i64 = 24 * 60 * MINUTE;
/// To type the code, and from the yes until the platform has its tokens.
const WAITS: i64 = 5 * MINUTE;
const ACCESS_LASTS: i64 = 60 * MINUTE;
/// Begins anew with every refresh.
const REFRESH_LASTS: i64 = 30 * DAY;
/// So long an old refresh token still gets new ones: the answer may have been
/// lost, or two of the platform's servers asked at once. Later it is somebody
/// who should not have it.
const AGAIN: i64 = MINUTE;
/// Pages that wait at a time, and of them from one address.
const MOST_WAITING: usize = 200;
const MOST_FROM_ONE: usize = 5;
/// Pages from one address in a minute.
const PER_MINUTE: usize = 10;
/// Codes that do not exist, by one user in a minute.
const WRONG_CODES: usize = 10;
/// How often a login gets new tokens in a minute: all are remembered for a month.
const RENEWALS: usize = 10;

const REFRESH_START: &str = "yr_";
/// What the secret has to begin with that a device makes for a yes.
pub const CODE_START: &str = "yc_";
/// 32 letters and digits that are not taken for one another: 5 bits each.
const ALPHABET: &[u8; 32] = b"0123456789abcdefghjkmnpqrstvwxyz";
/// 200 bits.
const SECRET: usize = 40;
/// Characters that are typed.
const CODE: usize = 8;
const MAX_BODY: usize = 16 << 10;
const MAX_STATE: usize = 2 << 10;
const SCOPE: &str = "notes";

type Hash = [u8; 32];

fn hash(secret: &str) -> Hash {
    Sha256::digest(secret.as_bytes()).into()
}

fn random(length: usize) -> Result<String> {
    let mut bytes = Zeroizing::new(vec![0; length]);
    getrandom::fill(&mut bytes).map_err(Error::internal)?;
    Ok(bytes.iter().map(|byte| char::from(ALPHABET[usize::from(byte % 32)])).collect())
}

/// A token as it is kept.
pub struct Sealed {
    pub hash: Hash,
    /// The keys of the content, that only the token opens.
    pub wrapped: Vec<u8>,
    /// Milliseconds since 1970.
    pub until: i64,
}

pub struct Tokens {
    pub access: Sealed,
    pub refresh: Sealed,
}

/// A yes, on its way to the platform.
pub struct Approval {
    pub client: Client,
    /// Where tokens are good.
    pub resource: String,
    /// Whatever the application needs to know: who said yes, and to what.
    pub terms: Json,
}

/// The login a refresh token belongs to.
pub struct Login {
    pub id: String,
    pub client_id: String,
    pub resource: String,
    /// The keys, that this token opens.
    pub wrapped: Vec<u8>,
    pub until: i64,
    /// Which refresh this token came with.
    pub turn: i64,
    /// Which was the last one, and when.
    pub last_turn: i64,
    pub turned_at: i64,
}

/// What the application keeps.
pub trait Logins: Send + Sync + 'static {
    /// The platform has its first tokens, of turn 0. The id of the login, or
    /// `None` when it cannot be any more.
    fn begin(&self, approval: &Approval, tokens: &Tokens, now: i64) -> Result<Option<String>>;

    /// By a refresh token, also one that was used.
    fn find(&self, refresh: &Hash) -> Result<Option<Login>>;

    /// New tokens, of this turn. In one step: only if the last turn is `last`
    /// still, else `false`. Used refresh tokens stay to be recognized.
    fn renew(&self, login: &str, last: i64, turn: i64, tokens: &Tokens, now: i64) -> Result<bool>;

    /// All tokens are worth nothing from now on, those in use as well.
    fn end(&self, login: &str) -> Result<()>;

    /// By a token of either kind.
    fn of_token(&self, token: &Hash) -> Result<Option<String>>;
}

/// What a person sees in the browser.
#[derive(Debug)]
pub enum Page<'a> {
    /// To be typed into the application, `ABCD-EFGH`. The page asks at
    /// `/oauth/wait` every second or two, with `ticket` as a form field, and
    /// gets `{"waiting":true}`, `{"go":"<address>"}` to go to, or `{"over":true}`.
    /// Its one script and one style have to carry the nonce.
    Code { code: &'a str, ticket: &'a str, nonce: &'a str, client: &'a Client, host: &'a str },
    /// It is not going to work, and why: for whoever makes the program.
    Problem(&'a str),
    /// Too many at a time.
    Busy,
}

pub struct Options {
    /// How this server is reached, `https://notes.example.com`, with nothing after it.
    pub public: String,
    /// Where the endpoint is, `/mcp`.
    pub path: String,
    /// What people call it.
    pub name: String,
    /// See [`crate::http::Options::proxies`].
    pub proxies: usize,
    /// Whether programs may register that have no address of their own.
    pub register: bool,
    /// What well-known clients say about themselves, for when their address
    /// cannot be reached from here. See [`known`].
    pub spare: Vec<Json>,
    /// The page as HTML.
    pub page: fn(&Page<'_>) -> String,
}

/// What these had published on 2026-12-26. Asked for first all the same.
pub fn known() -> Vec<Json> {
    vec![
        json!({
            "client_id": "https://claude.ai/oauth/mcp-oauth-client-metadata", "client_name": "Claude",
            "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"],
        }),
        json!({
            "client_id": "https://claude.ai/oauth/claude-code-client-metadata", "client_name": "Claude Code",
            "redirect_uris": ["http://localhost/callback", "http://127.0.0.1/callback"],
        }),
        json!({
            "client_id": "https://chatgpt.com/oauth/client.json", "client_name": "ChatGPT",
            "redirect_uris": ["https://chatgpt.com/connector_platform_oauth_redirect"],
        }),
    ]
}

/// For whatever others wrote, in a [`Page`].
pub fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

enum Stage {
    Asked,
    /// `code`: the authorization code, which opens `wrapped`.
    Approved {
        code: Zeroizing<String>,
        wrapped: Vec<u8>,
        terms: Json,
    },
    Refused,
}

struct Waiting {
    /// What the page asks with.
    ticket: Hash,
    code: String,
    client: Client,
    back: Url,
    /// As it was sent: the platform has to send the same again.
    back_text: String,
    state: Option<String>,
    challenge: String,
    from: Option<IpAddr>,
    until: i64,
    stage: Stage,
}

#[derive(Default)]
struct Desk {
    waiting: Vec<Waiting>,
    /// Authorization codes that were used, for as long as they were good.
    used: HashMap<Hash, Used>,
    /// When pages were opened, by address.
    opened: HashMap<Option<IpAddr>, Vec<i64>>,
    /// When a user typed a code that does not exist.
    wrong: HashMap<String, Vec<i64>>,
    /// When a login got new tokens.
    renewed: HashMap<String, Vec<i64>>,
}

struct Used {
    /// What it made, once it is made.
    login: Option<String>,
    /// It was sent a second time.
    twice: bool,
    until: i64,
}

impl Desk {
    fn clean(&mut self, now: i64) {
        self.waiting.retain(|it| now < it.until);
        self.used.retain(|_, it| now < it.until);
        let lately = |times: &mut Vec<i64>| {
            times.retain(|at| (now - MINUTE..=now).contains(at));
            !times.is_empty()
        };
        self.opened.retain(|_, times| lately(times));
        self.wrong.retain(|_, times| lately(times));
        self.renewed.retain(|_, times| lately(times));
    }
}

struct Inner {
    options: Options,
    resource: String,
    clients: Clients,
    logins: Arc<dyn Logins>,
    now: Box<dyn Fn() -> i64 + Send + Sync>,
    desk: Mutex<Desk>,
}

/// Who asks, for the person who has to decide.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Asking {
    pub client: Client,
    /// The host the browser goes back to. What counts: a name can be made up.
    pub back: String,
    /// A program on the computer where the page is open; it could be any there.
    pub local: bool,
}

#[derive(Clone)]
pub struct OAuth(Arc<Inner>);

/// `https://host`, or `http://localhost:4310` for trying it.
fn origin(public: &str) -> Option<Url> {
    let url = Url::parse(public).ok()?;
    let bare = url.path() == "/" && url.query().is_none() && url.fragment().is_none() && url.username().is_empty();
    (bare && url.host().is_some() && (url.scheme() == "https" || (url.scheme() == "http" && client::local(&url))))
        .then_some(url)
}

fn clock() -> i64 {
    // The end of time rather than its beginning: nothing is good then.
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(i64::MAX / 2, |since| since.as_millis() as i64)
}

/// Letters and digits, whatever stands between them, and the ones that look alike.
fn typed(code: &str) -> String {
    let plain = code.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase());
    plain
        .map(|c| {
            if c == 'o' {
                '0'
            } else if c == 'i' || c == 'l' {
                '1'
            } else {
                c
            }
        })
        .take(64)
        .collect()
}

impl OAuth {
    pub fn new(options: Options, logins: Arc<dyn Logins>) -> Result<Self> {
        Self::with(options, logins, Box::new(client::fetch), Box::new(clock))
    }

    /// With another way to get documents, and another clock.
    #[doc(hidden)]
    pub fn with(
        mut options: Options,
        logins: Arc<dyn Logins>,
        fetch: Box<Fetch>,
        now: Box<dyn Fn() -> i64 + Send + Sync>,
    ) -> Result<Self> {
        let url = origin(&options.public).ok_or_else(|| {
            Error::bad_request("The public address must be https://, a host, and nothing after it")
        })?;
        options.public = url.origin().ascii_serialization();
        let clients = Clients::new(fetch, std::mem::take(&mut options.spare), options.register);
        let resource = format!("{}{}", options.public, options.path);
        Ok(Self(Arc::new(Inner { resource, clients, options, logins, now, desk: Mutex::default() })))
    }

    /// Where tokens are good: what [`Logins`] has to compare.
    pub fn resource(&self) -> &str {
        &self.0.resource
    }

    /// For [`crate::http::Options::resource_metadata`].
    pub fn metadata(&self) -> String {
        format!("{}/.well-known/oauth-protected-resource{}", self.0.options.public, self.0.options.path)
    }

    fn desk(&self) -> (MutexGuard<'_, Desk>, i64) {
        let now = (self.0.now)();
        let mut desk = self.0.desk.lock().unwrap_or_else(PoisonError::into_inner);
        desk.clean(now);
        (desk, now)
    }

    /// Who asks with this code. `user`: who typed it, already known to the
    /// application. `None`: there is none, or `user` tried too many.
    pub fn find(&self, user: &str, code: &str) -> Option<Asking> {
        let (mut desk, now) = self.desk();
        let code = typed(code);
        if desk.wrong.get(user).is_some_and(|times| times.len() >= WRONG_CODES) {
            return None;
        }
        let found = desk.waiting.iter().find(|it| it.code == code && matches!(it.stage, Stage::Asked));
        let Some(it) = found else {
            desk.wrong.entry(user.into()).or_default().push(now);
            return None;
        };
        Some(Asking {
            client: it.client.clone(),
            back: it.back.host_str().unwrap_or_default().into(),
            local: client::local(&it.back),
        })
    }

    /// Says yes. `secret` is made by the device, [`CODE_START`] and at least 40
    /// letters and digits, and opens `wrapped`. `false`: nothing waits with this code.
    pub fn approve(&self, user: &str, code: &str, secret: String, wrapped: Vec<u8>, terms: Json) -> Result<bool> {
        let secret = Zeroizing::new(secret);
        let good = secret.starts_with(CODE_START)
            && (CODE_START.len() + SECRET..=256).contains(&secret.len())
            && secret.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_');
        if !good || ContentKeys::unwrap(&wrapped, &secret).is_none() {
            return Err(Error::bad_request("The secret is not good, or does not open what is wrapped"));
        }
        if self.find(user, code).is_none() {
            return Ok(false);
        }
        let (mut desk, now) = self.desk();
        let code = typed(code);
        let found = desk.waiting.iter_mut().find(|it| it.code == code && matches!(it.stage, Stage::Asked));
        let Some(it) = found else { return Ok(false) };
        it.stage = Stage::Approved { code: secret, wrapped, terms };
        it.until = now + WAITS;
        Ok(true)
    }

    /// Says no. The page goes back and tells the platform.
    pub fn refuse(&self, user: &str, code: &str) -> bool {
        if self.find(user, code).is_none() {
            return false;
        }
        let code = typed(code);
        let (mut desk, _) = self.desk();
        let found = desk.waiting.iter_mut().find(|it| it.code == code && matches!(it.stage, Stage::Asked));
        found.is_some_and(|it| {
            it.stage = Stage::Refused;
            true
        })
    }

    /// Everything under `/oauth/` and `/.well-known/`, for the root of the
    /// application. No CORS: a page of another origin has no business here.
    pub fn router(&self) -> Router {
        let path = &self.0.options.path;
        let mut router = Router::new()
            .route("/.well-known/oauth-protected-resource", get(resource))
            .route("/.well-known/oauth-authorization-server", get(server))
            .route("/oauth/authorize", get(authorize))
            .route("/oauth/wait", post(wait))
            .route("/oauth/token", post(token))
            .route("/oauth/revoke", post(revoke));
        if !path.is_empty() {
            router = router.route(&format!("/.well-known/oauth-protected-resource{path}"), get(resource));
        }
        if self.0.options.register {
            router = router.route("/oauth/register", post(register));
        }
        router.layer(DefaultBodyLimit::max(MAX_BODY)).with_state(self.clone())
    }
}

// ---------------------------------------------------------------- answers

fn told(status: StatusCode, body: &Json) -> Response {
    let headers = [(header::CONTENT_TYPE, "application/json"), (header::CACHE_CONTROL, "no-store")];
    (status, headers, body.to_string()).into_response()
}

/// RFC 6749, 5.2.
fn no(error: &str, why: &str) -> Response {
    told(StatusCode::BAD_REQUEST, &json!({ "error": error, "error_description": why }))
}

fn broken() -> Response {
    told(StatusCode::INTERNAL_SERVER_ERROR, &json!({ "error": "server_error" }))
}

/// The application asks its database, or somebody else's server.
async fn work(run: impl FnOnce() -> Result<Response> + Send + 'static) -> Response {
    match spawn_blocking(run).await {
        Ok(Ok(response)) => response,
        _ => broken(),
    }
}

async fn resource(State(OAuth(it)): State<OAuth>) -> Response {
    let said = json!({
        "resource": it.resource,
        "authorization_servers": [it.options.public],
        "scopes_supported": [SCOPE],
        "bearer_methods_supported": ["header"],
        "resource_name": it.options.name,
    });
    told(StatusCode::OK, &said)
}

async fn server(State(OAuth(it)): State<OAuth>) -> Response {
    let public = &it.options.public;
    let mut said = json!({
        "issuer": public,
        "authorization_endpoint": format!("{public}/oauth/authorize"),
        "token_endpoint": format!("{public}/oauth/token"),
        "revocation_endpoint": format!("{public}/oauth/revoke"),
        "response_types_supported": ["code"],
        "response_modes_supported": ["query"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"],
        "revocation_endpoint_auth_methods_supported": ["none"],
        "scopes_supported": [SCOPE],
        "client_id_metadata_document_supported": true,
        "authorization_response_iss_parameter_supported": true,
    });
    if it.options.register {
        said["registration_endpoint"] = format!("{public}/oauth/register").into();
    }
    told(StatusCode::OK, &said)
}

async fn register(State(_): State<OAuth>, body: Bytes) -> Response {
    let Ok(said) = serde_json::from_slice::<Json>(&body) else {
        return no("invalid_client_metadata", "That is not JSON");
    };
    match client::registered(&said) {
        Ok((id, client)) => {
            let mut answer = json!({
                "client_id": id,
                "token_endpoint_auth_method": "none",
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
                "redirect_uris": client.redirects,
            });
            if let Some(name) = said["client_name"].as_str() {
                answer["client_name"] = name.into();
            }
            told(StatusCode::CREATED, &answer)
        }
        Err(why) => no("invalid_client_metadata", why),
    }
}

/// Fields of a form or an address, each of them once: with two of the same
/// name, one could be checked and the other one used.
struct Fields(HashMap<String, Zeroizing<String>>);

impl Fields {
    fn read(text: &[u8]) -> Option<Self> {
        let mut fields = HashMap::new();
        for (name, value) in form_urlencoded::parse(text) {
            if fields.insert(name.into_owned(), Zeroizing::new(value.into_owned())).is_some() {
                return None;
            }
        }
        Some(Self(fields))
    }

    /// Empty is the same as not there.
    fn get(&self, name: &str) -> Option<&str> {
        self.0.get(name).map(|value| value.as_str()).filter(|value| !value.is_empty())
    }
}

fn is_form(headers: &HeaderMap) -> bool {
    let kind = headers.get(header::CONTENT_TYPE).and_then(|kind| kind.to_str().ok()).unwrap_or_default();
    kind.split(';').next().unwrap_or_default().trim().eq_ignore_ascii_case("application/x-www-form-urlencoded")
}

// ---------------------------------------------------------------- the page

impl OAuth {
    fn page(&self, status: StatusCode, page: &Page<'_>) -> Response {
        let nonce = match page {
            Page::Code { nonce, .. } => format!("'nonce-{nonce}'"),
            _ => "'unsafe-inline'".into(),
        };
        // Without scripts of its own, a page of words needs only its style.
        let script = if matches!(page, Page::Code { .. }) { nonce.as_str() } else { "'none'" };
        let policy = format!(
            "default-src 'none'; style-src {nonce}; script-src {script}; connect-src 'self'; \
             base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        );
        let headers = [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::X_FRAME_OPTIONS, "DENY"),
        ];
        let mut response = (status, headers, (self.0.options.page)(page)).into_response();
        if let Ok(policy) = HeaderValue::from_str(&policy) {
            response.headers_mut().insert(header::CONTENT_SECURITY_POLICY, policy);
        }
        response
    }

    /// Everything wrong is told on the page. Nobody is sent on without having
    /// said something: the address to go to is whatever the client wants.
    fn open(&self, query: &str, from: Option<IpAddr>) -> Result<Response> {
        let problem = |why: &str| Ok(self.page(StatusCode::BAD_REQUEST, &Page::Problem(why)));
        let busy = || Ok(self.page(StatusCode::TOO_MANY_REQUESTS, &Page::Busy));
        let Some(fields) = Fields::read(query.as_bytes()) else { return problem("Something is there twice") };
        {
            let (mut desk, now) = self.desk();
            let opened = desk.opened.entry(from).or_default();
            if opened.len() >= PER_MINUTE {
                return busy();
            }
            opened.push(now);
            if desk.waiting.len() >= MOST_WAITING {
                return busy();
            }
        }
        let Some(id) = fields.get("client_id").filter(|id| id.len() <= client::MAX_ID) else {
            return problem("client_id is missing");
        };
        let client = match self.0.clients.find(id, (self.0.now)()) {
            Ok(client) => client,
            Err(why) => return problem(&why),
        };
        let back_text = fields.get("redirect_uri").unwrap_or_default();
        let Some(back) = client.goes_back_to(back_text) else {
            return problem("redirect_uri is not one of its own");
        };
        if fields.get("response_type") != Some("code") {
            return problem("response_type has to be code");
        }
        let challenge = fields.get("code_challenge").unwrap_or_default();
        let whole = BASE64_URL_SAFE_NO_PAD.decode(challenge).is_ok_and(|bytes| bytes.len() == 32);
        if fields.get("code_challenge_method") != Some("S256") || !whole {
            return problem("PKCE with S256 is needed (code_challenge, code_challenge_method)");
        }
        if fields.get("resource").is_some_and(|asked| !self.is_here(asked)) {
            return problem("resource is another server");
        }
        let state = fields.get("state").map(str::to_owned);
        if state.as_ref().is_some_and(|state| state.len() > MAX_STATE) {
            return problem("state is too long");
        }

        let (code, ticket, nonce) = (random(CODE)?, random(SECRET)?, random(SECRET)?);
        let (mut desk, now) = self.desk();
        // The oldest one of theirs goes: a page that was closed is not told.
        let mut theirs = desk.waiting.iter().enumerate().filter(|(_, it)| it.from == from);
        let first = theirs.next().map(|(at, _)| at);
        if theirs.count() + 1 >= MOST_FROM_ONE {
            first.map(|at| desk.waiting.remove(at));
        }
        if desk.waiting.iter().any(|it| it.code == code) {
            return Err(Error::internal("The same code twice"));
        }
        let page = Page::Code {
            code: &format!("{}-{}", &code[..CODE / 2], &code[CODE / 2..]).to_uppercase(),
            ticket: &ticket,
            nonce: &nonce,
            client: &client,
            host: back.host_str().unwrap_or_default(),
        };
        let response = self.page(StatusCode::OK, &page);
        desk.waiting.push(Waiting {
            ticket: hash(&ticket),
            code,
            back,
            back_text: back_text.into(),
            state,
            challenge: challenge.into(),
            from,
            until: now + WAITS,
            stage: Stage::Asked,
            client,
        });
        Ok(response)
    }

    /// Some leave the slash at the end, some add one.
    fn is_here(&self, resource: &str) -> bool {
        resource.strip_suffix('/').unwrap_or(resource) == self.0.resource
    }
}

async fn authorize(State(oauth): State<OAuth>, request: Request) -> Response {
    let peer = request.extensions().get::<ConnectInfo<SocketAddr>>().map(|peer| peer.0.ip());
    let from = address(request.headers(), peer, oauth.0.options.proxies).map(|ip| match ip {
        // Whoever has one of IPv6 has all that begin like it.
        IpAddr::V6(ip) => IpAddr::V6((u128::from(ip) >> 64 << 64).into()),
        ip => ip,
    });
    let query = request.uri().query().unwrap_or_default().to_owned();
    work(move || oauth.open(&query, from)).await
}

async fn wait(State(oauth): State<OAuth>, headers: HeaderMap, body: Bytes) -> Response {
    let over = || told(StatusCode::OK, &json!({ "over": true }));
    let Some(fields) = Fields::read(&body).filter(|_| is_form(&headers)) else { return over() };
    let ticket = hash(fields.get("ticket").unwrap_or_default());
    let (desk, _) = oauth.desk();
    let Some(it) = desk.waiting.iter().find(|it| it.ticket == ticket) else { return over() };
    let mut go = it.back.clone();
    {
        let mut query = go.query_pairs_mut();
        match &it.stage {
            Stage::Asked => return told(StatusCode::OK, &json!({ "waiting": true })),
            Stage::Approved { code, .. } => query.append_pair("code", code),
            Stage::Refused => query.append_pair("error", "access_denied"),
        };
        if let Some(state) = &it.state {
            query.append_pair("state", state);
        }
        // RFC 9207: so that nobody takes our answer for another server's.
        query.append_pair("iss", &oauth.0.options.public);
    }
    told(StatusCode::OK, &json!({ "go": go.as_str() }))
}

// ---------------------------------------------------------------- tokens

impl OAuth {
    /// New ones for whoever has the keys, and the answer with them.
    fn issue(&self, keys: &ContentKeys, now: i64) -> Result<(Tokens, Response)> {
        let access = Zeroizing::new(format!("{KEY_START}{}", random(SECRET)?));
        let refresh = Zeroizing::new(format!("{REFRESH_START}{}", random(SECRET)?));
        let seal = |token: &str, lasts: i64| -> Result<Sealed> {
            Ok(Sealed { hash: hash(token), wrapped: keys.wrap(token)?, until: now + lasts })
        };
        let tokens = Tokens { access: seal(&access, ACCESS_LASTS)?, refresh: seal(&refresh, REFRESH_LASTS)? };
        let answer = json!({
            "access_token": *access,
            "token_type": "Bearer",
            "expires_in": ACCESS_LASTS / 1000,
            "refresh_token": *refresh,
            "scope": SCOPE,
        });
        Ok((tokens, told(StatusCode::OK, &answer)))
    }

    fn exchange(&self, fields: &Fields) -> Result<Response> {
        let wrong = || Ok(no("invalid_grant", "The code is not good, or not any more"));
        let Some(code) = fields.get("code") else { return Ok(no("invalid_request", "code is missing")) };
        let hashed = hash(code);
        let (it, now) = {
            let (mut desk, now) = self.desk();
            if let Some(used) = desk.used.get_mut(&hashed) {
                // Somebody else had it as well: whoever got the tokens loses them.
                used.twice = true;
                let login = used.login.clone();
                drop(desk);
                login.map_or(Ok(()), |login| self.0.logins.end(&login))?;
                return wrong();
            }
            let same = |it: &Waiting| matches!(&it.stage, Stage::Approved { code, .. } if hash(code) == hashed);
            let Some(at) = desk.waiting.iter().position(same) else { return wrong() };
            // Gone whatever comes next: it is good for one try.
            let it = desk.waiting.remove(at);
            desk.used.insert(hashed, Used { login: None, twice: false, until: it.until });
            (it, now)
        };
        let verifier = fields.get("code_verifier").unwrap_or_default();
        let proof = BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let fits = (43..=128).contains(&verifier.len())
            && proof == it.challenge
            && fields.get("client_id") == Some(&it.client.id)
            && fields.get("redirect_uri") == Some(&it.back_text)
            && fields.get("resource").is_none_or(|asked| self.is_here(asked));
        let Stage::Approved { wrapped, terms, .. } = it.stage else { return wrong() };
        let Some(keys) = ContentKeys::unwrap(&wrapped, code).filter(|_| fits) else { return wrong() };
        let (tokens, answer) = self.issue(&keys, now)?;
        let approval = Approval { client: it.client, resource: self.0.resource.clone(), terms };
        let Some(login) = self.0.logins.begin(&approval, &tokens, now)? else { return wrong() };
        let twice = self.desk().0.used.get_mut(&hashed).is_some_and(|used| {
            used.login = Some(login.clone());
            used.twice
        });
        if twice {
            self.0.logins.end(&login)?;
            return wrong();
        }
        Ok(answer)
    }

    fn refresh(&self, fields: &Fields) -> Result<Response> {
        let wrong = || Ok(no("invalid_grant", "The refresh token is not good, or not any more"));
        let Some(token) = fields.get("refresh_token") else {
            return Ok(no("invalid_request", "refresh_token is missing"));
        };
        let now = (self.0.now)();
        let hashed = hash(token);
        // Twice, should another request be a moment earlier.
        for _ in 0..2 {
            let Some(login) = self.0.logins.find(&hashed)? else { return wrong() };
            let theirs = fields.get("client_id") == Some(&login.client_id)
                && fields.get("resource").is_none_or(|asked| self.is_here(asked));
            if !theirs || login.resource != self.0.resource || now >= login.until {
                return wrong();
            }
            let turn = match login.last_turn - login.turn {
                0 => login.turn + 1,
                1 if (0..AGAIN).contains(&(now - login.turned_at)) => login.last_turn,
                // Long used. The platform has newer ones, so this is a copy.
                _ => {
                    self.0.logins.end(&login.id)?;
                    return wrong();
                }
            };
            let Some(keys) = ContentKeys::unwrap(&login.wrapped, token) else { return wrong() };
            {
                let (mut desk, now) = self.desk();
                let renewed = desk.renewed.entry(login.id.clone()).or_default();
                if renewed.len() >= RENEWALS {
                    let said = json!({ "error": "temporarily_unavailable", "error_description": "Too often" });
                    return Ok(told(StatusCode::TOO_MANY_REQUESTS, &said));
                }
                renewed.push(now);
            }
            let (tokens, answer) = self.issue(&keys, now)?;
            if self.0.logins.renew(&login.id, login.last_turn, turn, &tokens, now)? {
                return Ok(answer);
            }
        }
        Err(Error::internal("The login is renewed all the time"))
    }
}

async fn token(State(oauth): State<OAuth>, headers: HeaderMap, body: Bytes) -> Response {
    let Some(fields) = Fields::read(&body).filter(|_| is_form(&headers)) else {
        return no("invalid_request", "A form is needed, with every field once");
    };
    // Clients have no secret here. One that sends something is mistaken about this server.
    if headers.contains_key(header::AUTHORIZATION) || fields.get("client_secret").is_some() {
        return no("invalid_client", "Clients are not authenticated here (none)");
    }
    work(move || match fields.get("grant_type") {
        Some("authorization_code") => oauth.exchange(&fields),
        Some("refresh_token") => oauth.refresh(&fields),
        _ => Ok(no("unsupported_grant_type", "authorization_code or refresh_token")),
    })
    .await
}

/// RFC 7009: says yes also to what it does not know.
async fn revoke(State(oauth): State<OAuth>, headers: HeaderMap, body: Bytes) -> Response {
    let Some(fields) = Fields::read(&body).filter(|_| is_form(&headers)) else {
        return no("invalid_request", "A form is needed, with every field once");
    };
    work(move || {
        let logins = &oauth.0.logins;
        let found = fields.get("token").map(|token| logins.of_token(&hash(token))).transpose()?.flatten();
        found.map_or(Ok(()), |login| logins.end(&login))?;
        Ok(told(StatusCode::OK, &json!({})))
    })
    .await
}
