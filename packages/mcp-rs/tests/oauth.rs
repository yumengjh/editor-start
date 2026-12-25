//! Signing in over a real socket, as a platform, a browser and a device.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicI64, Ordering::SeqCst};
use std::sync::{Arc, Mutex};

mod common;

use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use yueditor_mcp::oauth::{escape, Approval, Login, Logins, OAuth, Options, Page, Tokens};
use yueditor_mcp::vault::ContentKeys;

const PUBLIC: &str = "https://notes.example.com";
const ID: &str = "https://platform.example/client.json";
const BACK: &str = "https://platform.example/back";
const VERIFIER: &str = "0123456789012345678901234567890123456789012";
const MINUTE: i64 = 60_000;
const START: i64 = 1_766_700_000_000;

type Hash = [u8; 32];

fn hash(text: &str) -> Hash {
    Sha256::digest(text.as_bytes()).into()
}

struct Token {
    login: String,
    refresh: bool,
    turn: i64,
    wrapped: Vec<u8>,
    until: i64,
}

#[derive(Default)]
struct Kept {
    /// Client, resource, terms, last turn, turned at; or it has ended.
    logins: HashMap<String, (String, String, Value, i64, i64)>,
    tokens: HashMap<Hash, Token>,
}

#[derive(Default)]
struct Store(Mutex<Kept>);

impl Kept {
    fn add(&mut self, login: &str, turn: i64, tokens: &Tokens) {
        for (refresh, it) in [(false, &tokens.access), (true, &tokens.refresh)] {
            let token = Token { login: login.into(), refresh, turn, wrapped: it.wrapped.clone(), until: it.until };
            self.tokens.insert(it.hash, token);
        }
    }
}

impl Logins for Store {
    fn begin(&self, it: &Approval, tokens: &Tokens, now: i64) -> yueditor_server::Result<Option<String>> {
        let mut kept = self.0.lock().unwrap();
        let id = format!("login{}", kept.logins.len());
        kept.logins.insert(id.clone(), (it.client.id.clone(), it.resource.clone(), it.terms.clone(), 0, now));
        kept.add(&id, 0, tokens);
        Ok(Some(id))
    }

    fn find(&self, refresh: &Hash) -> yueditor_server::Result<Option<Login>> {
        let kept = self.0.lock().unwrap();
        let Some(token) = kept.tokens.get(refresh).filter(|it| it.refresh) else { return Ok(None) };
        let (client_id, resource, _, last_turn, turned_at) = kept.logins[&token.login].clone();
        let (wrapped, until, turn) = (token.wrapped.clone(), token.until, token.turn);
        Ok(Some(Login {
            id: token.login.clone(),
            client_id,
            resource,
            wrapped,
            until,
            turn,
            last_turn,
            turned_at,
        }))
    }

    fn renew(
        &self,
        login: &str,
        last: i64,
        turn: i64,
        tokens: &Tokens,
        now: i64,
    ) -> yueditor_server::Result<bool> {
        let mut kept = self.0.lock().unwrap();
        let it = kept.logins.get_mut(login).unwrap();
        if it.3 != last {
            return Ok(false);
        }
        if turn != last {
            (it.3, it.4) = (turn, now);
        }
        kept.add(login, turn, tokens);
        Ok(true)
    }

    fn end(&self, login: &str) -> yueditor_server::Result<()> {
        self.0.lock().unwrap().tokens.retain(|_, it| it.login != login);
        Ok(())
    }

    fn of_token(&self, token: &Hash) -> yueditor_server::Result<Option<String>> {
        Ok(self.0.lock().unwrap().tokens.get(token).map(|it| it.login.clone()))
    }
}

struct Site {
    at: SocketAddr,
    oauth: OAuth,
    store: Arc<Store>,
    now: Arc<AtomicI64>,
    keys: ContentKeys,
}

fn page(page: &Page<'_>) -> String {
    match page {
        Page::Code { code, ticket, client, host, .. } => {
            format!("{code} {ticket} {} {host}", escape(&client.name))
        }
        Page::Problem(why) => format!("problem: {}", escape(why)),
        Page::Busy => "busy".into(),
    }
}

fn document() -> Value {
    json!({
        "client_id": ID, "client_name": "<b>Platform</b>", "redirect_uris": [BACK, "http://localhost/back"],
        "token_endpoint_auth_method": "none",
    })
}

impl Site {
    async fn open(register: bool) -> Self {
        let store = Arc::<Store>::default();
        let now = Arc::new(AtomicI64::new(START));
        let clock = now.clone();
        let options = Options {
            public: format!("{PUBLIC}/"),
            path: "/mcp".into(),
            name: "Notes".into(),
            proxies: 1,
            register,
            spare: Vec::new(),
            page,
        };
        let fetch = |url: &str| if url == ID { Ok(document().to_string().into()) } else { Err("no".into()) };
        let oauth =
            OAuth::with(options, store.clone(), Box::new(fetch), Box::new(move || clock.load(SeqCst))).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = listener.local_addr().unwrap();
        let app = oauth.router().into_make_service_with_connect_info::<SocketAddr>();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Self { at, oauth, store, now, keys: common::Fixture::new().keys() }
    }

    fn later(&self, ms: i64) {
        self.now.fetch_add(ms, SeqCst);
    }

    /// Status, headers in small letters, body.
    fn send(&self, head: &str, from: &str, body: &str) -> (u16, String, String) {
        tokio::task::block_in_place(|| {
            let mut stream = TcpStream::connect(self.at).unwrap();
            let length = body.len();
            write!(
                stream,
                "{head}\r\nHost: x\r\nX-Forwarded-For: {from}\r\nConnection: close\r\nContent-Length: {length}\r\n\r\n{body}"
            )
            .unwrap();
            let mut answer = String::new();
            stream.read_to_string(&mut answer).unwrap();
            let (head, body) = answer.split_once("\r\n\r\n").unwrap();
            (head[9..12].parse().unwrap(), head.to_lowercase(), body.into())
        })
    }

    fn form(&self, path: &str, fields: &[(&str, &str)]) -> (u16, Value) {
        let body = url::form_urlencoded::Serializer::new(String::new()).extend_pairs(fields).finish();
        let head = format!("POST {path} HTTP/1.1\r\nContent-Type: application/x-www-form-urlencoded");
        let (status, headers, body) = self.send(&head, "1.1.1.1", &body);
        assert!(headers.contains("cache-control: no-store"), "{headers}");
        (status, serde_json::from_str(&body).unwrap())
    }

    fn ask(&self, change: &[(&str, &str)], from: &str) -> (u16, String, String) {
        let challenge = BASE64_URL_SAFE_NO_PAD.encode(hash(VERIFIER));
        let mut fields = vec![
            ("response_type", "code"),
            ("client_id", ID),
            ("redirect_uri", BACK),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("state", "a&b="),
            ("scope", "notes"),
            ("resource", "https://notes.example.com/mcp"),
        ];
        for (name, value) in change {
            fields.retain(|(other, _)| other != name);
            fields.push((name, value));
        }
        let query = url::form_urlencoded::Serializer::new(String::new()).extend_pairs(fields).finish();
        self.send(&format!("GET /oauth/authorize?{query} HTTP/1.1"), from, "")
    }

    /// What to type, and what the page asks with.
    fn asked(&self) -> (String, String) {
        let (status, _, body) = self.ask(&[], "1.1.1.1");
        assert_eq!(status, 200, "{body}");
        let mut words = body.split(' ');
        (words.next().unwrap().into(), words.next().unwrap().into())
    }

    fn yes(&self, code: &str) -> bool {
        // Another one for every code, as devices do.
        let secret = format!("yc_{}{code}", "a1".repeat(20)).replace('-', "");
        let wrapped = self.keys.wrap(&secret).unwrap();
        self.oauth.approve("me", code, secret, wrapped, json!({ "may": "read" })).unwrap()
    }

    fn wait(&self, ticket: &str) -> Value {
        self.form("/oauth/wait", &[("ticket", ticket)]).1
    }

    /// An authorization code, fresh.
    fn code(&self) -> String {
        let (code, ticket) = self.asked();
        assert!(self.yes(&code));
        let go = url::Url::parse(self.wait(&ticket)["go"].as_str().unwrap()).unwrap();
        go.query_pairs().find(|(name, _)| name == "code").unwrap().1.into()
    }

    fn exchange(&self, code: &str, change: &[(&str, &str)]) -> (u16, Value) {
        let mut fields = vec![
            ("grant_type", "authorization_code"),
            ("code", code),
            ("code_verifier", VERIFIER),
            ("client_id", ID),
            ("redirect_uri", BACK),
            ("resource", "https://notes.example.com/mcp"),
        ];
        for (name, value) in change {
            fields.retain(|(other, _)| other != name);
            fields.push((name, value));
        }
        self.form("/oauth/token", &fields)
    }

    fn refresh(&self, token: &str) -> (u16, Value) {
        self.form("/oauth/token", &[("grant_type", "refresh_token"), ("refresh_token", token), ("client_id", ID)])
    }

    fn good(&self, token: &str) -> bool {
        self.store.0.lock().unwrap().tokens.contains_key(&hash(token))
    }
}

fn text<'a>(answer: &'a Value, name: &str) -> &'a str {
    answer[name].as_str().unwrap_or_else(|| panic!("{answer}"))
}

#[tokio::test(flavor = "multi_thread")]
async fn from_the_first_question_to_tokens() {
    let site = Site::open(false).await;
    let (status, _, about) = site.send("GET /.well-known/oauth-protected-resource/mcp HTTP/1.1", "1.1.1.1", "");
    let about: Value = serde_json::from_str(&about).unwrap();
    assert_eq!((status, &about["resource"]), (200, &json!("https://notes.example.com/mcp")));
    assert_eq!(about["authorization_servers"], json!([PUBLIC]));
    assert_eq!(site.oauth.metadata(), format!("{PUBLIC}/.well-known/oauth-protected-resource/mcp"));
    let (_, _, server) = site.send("GET /.well-known/oauth-authorization-server HTTP/1.1", "1.1.1.1", "");
    let server: Value = serde_json::from_str(&server).unwrap();
    assert_eq!(server["issuer"], PUBLIC);
    assert!(server["client_id_metadata_document_supported"] == true && server["registration_endpoint"].is_null());

    let (status, headers, body) = site.ask(&[], "1.1.1.1");
    assert_eq!(status, 200);
    assert!(headers.contains("frame-ancestors 'none'") && headers.contains("referrer-policy: no-referrer"));
    assert!(body.contains("&lt;b&gt;Platform&lt;/b&gt; platform.example"), "{body}");
    let (code, ticket) = site.asked();
    assert_eq!(site.wait(&ticket), json!({ "waiting": true }));

    // As people type.
    let asking = site.oauth.find("me", &format!(" {} ", code.to_lowercase().replace('-', " "))).unwrap();
    assert_eq!(
        (asking.back.as_str(), asking.local, asking.client.host.as_deref()),
        ("platform.example", false, Some("platform.example"))
    );
    assert!(site.yes(&code));
    // Good for one yes.
    assert!(!site.yes(&code) && site.oauth.find("me", &code).is_none());

    let go = site.wait(&ticket);
    let go = url::Url::parse(text(&go, "go")).unwrap();
    let sent: HashMap<_, _> = go.query_pairs().into_owned().collect();
    assert_eq!((&sent["state"][..], &sent["iss"][..]), ("a&b=", PUBLIC));
    assert!(go.as_str().starts_with("https://platform.example/back?"));

    let (status, tokens) = site.exchange(&sent["code"], &[]);
    assert_eq!((status, &tokens["token_type"], &tokens["expires_in"]), (200, &json!("Bearer"), &json!(3600)));
    let (access, refresh) = (text(&tokens, "access_token"), text(&tokens, "refresh_token"));
    assert!(access.starts_with("ym_") && refresh.starts_with("yr_") && access.len() == 43);
    assert_eq!(site.wait(&ticket), json!({ "over": true }));
    // Both open the keys, and only they do.
    let kept = site.store.0.lock().unwrap();
    assert_eq!(kept.logins["login0"].2, json!({ "may": "read" }));
    for token in [access, refresh] {
        let it = &kept.tokens[&hash(token)];
        assert!(ContentKeys::unwrap(&it.wrapped, token).is_some());
        assert!(ContentKeys::unwrap(&it.wrapped, "ym_other").is_none());
    }
    assert_eq!(kept.tokens[&hash(access)].until, START + 60 * MINUTE);
}

#[tokio::test(flavor = "multi_thread")]
async fn no_is_told_to_the_platform() {
    let site = Site::open(false).await;
    let (code, ticket) = site.asked();
    assert!(site.oauth.refuse("me", &code) && !site.oauth.refuse("me", &code));
    let go = site.wait(&ticket);
    assert!(text(&go, "go").contains("error=access_denied") && !text(&go, "go").contains("code="), "{go}");
}

#[tokio::test(flavor = "multi_thread")]
async fn pages_that_are_not_shown() {
    let site = Site::open(false).await;
    let long = "x".repeat(3000);
    let wrong: [&[(&str, &str)]; 12] = [
        &[("client_id", "https://unknown.example/me")],
        &[("client_id", "")],
        &[("redirect_uri", "https://evil.example/back")],
        &[("redirect_uri", "")],
        &[("response_type", "token")],
        &[("code_challenge", "")],
        &[("code_challenge", "short")],
        &[("code_challenge_method", "plain")],
        &[("code_challenge_method", "")],
        &[("resource", "https://other.example/mcp")],
        &[("resource", "https://notes.example.com")],
        &[("state", &long)],
    ];
    for (at, change) in wrong.iter().enumerate() {
        let (status, headers, body) = site.ask(change, &format!("2.2.2.{at}"));
        assert_eq!(status, 400, "{change:?}");
        // Nobody is sent anywhere.
        assert!(!headers.contains("location:") && body.starts_with("problem: "), "{change:?} {body}");
    }
    let (status, _, _) = site.send("GET /oauth/authorize?client_id=a&client_id=b HTTP/1.1", "3.3.3.3", "");
    assert_eq!(status, 400);
    // On a computer, any port.
    assert_eq!(site.ask(&[("redirect_uri", "http://localhost:5123/back")], "3.3.3.3").0, 200);
    // Registering is not offered.
    assert_eq!(site.send("POST /oauth/register HTTP/1.1", "3.3.3.3", "{}").0, 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn too_many() {
    let site = Site::open(false).await;
    for _ in 0..10 {
        assert_eq!(site.ask(&[], "1.1.1.1").0, 200);
    }
    assert_eq!(site.ask(&[], "1.1.1.1").0, 429);
    assert_eq!(site.ask(&[], "4.4.4.4").0, 200);
    // One network of IPv6 counts as one.
    for at in 0..10 {
        site.ask(&[], &format!("2606:4700::{at}"));
    }
    assert_eq!(site.ask(&[], "2606:4700::ffff").0, 429);
    site.later(MINUTE + 1);
    let (code, _) = site.asked();
    for _ in 0..10 {
        assert!(site.oauth.find("guesser", "ABCD-EFGH").is_none());
    }
    // Then the right one does not help either, but only for this user.
    assert!(site.oauth.find("guesser", &code).is_none() && site.oauth.find("me", &code).is_some());
    // The oldest page of five gives way.
    site.later(MINUTE + 1);
    for _ in 0..5 {
        site.asked();
    }
    assert!(site.oauth.find("me", &code).is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn codes_are_good_once_and_not_for_long() {
    let site = Site::open(false).await;
    let (code, ticket) = site.asked();
    site.later(5 * MINUTE);
    assert!(!site.yes(&code));
    assert_eq!(site.wait(&ticket), json!({ "over": true }));

    let other = "9".repeat(43);
    let wrong: [&[(&str, &str)]; 6] = [
        &[("code_verifier", &other)],
        &[("code_verifier", "")],
        &[("client_id", "https://evil.example/me")],
        &[("redirect_uri", "http://localhost/back")],
        &[("redirect_uri", "")],
        &[("resource", "https://other.example/mcp")],
    ];
    for change in wrong {
        site.later(MINUTE + 1);
        let code = site.code();
        assert_eq!(site.exchange(&code, change).1["error"], "invalid_grant", "{change:?}");
        // The one try was it.
        assert_eq!(site.exchange(&code, &[]).1["error"], "invalid_grant", "{change:?}");
    }
    assert!(site.store.0.lock().unwrap().logins.is_empty());

    site.later(MINUTE + 1);
    let code = site.code();
    let (_, tokens) = site.exchange(&code, &[]);
    assert!(site.good(text(&tokens, "access_token")));
    // Sent again: somebody has seen it, so what it made is taken back.
    assert_eq!(site.exchange(&code, &[]).0, 400);
    assert!(!site.good(text(&tokens, "access_token")) && !site.good(text(&tokens, "refresh_token")));

    let code = site.code();
    site.later(5 * MINUTE);
    assert_eq!(site.exchange(&code, &[]).1["error"], "invalid_grant");
}

#[tokio::test(flavor = "multi_thread")]
async fn refreshing() {
    let site = Site::open(false).await;
    let (_, first) = site.exchange(&site.code(), &[]);
    let first = text(&first, "refresh_token").to_owned();
    // For somebody else it is not good, and the login goes on.
    let theirs =
        [("grant_type", "refresh_token"), ("refresh_token", &first), ("client_id", "https://evil.example/me")];
    assert_eq!(site.form("/oauth/token", &theirs).1["error"], "invalid_grant");

    site.later(55 * MINUTE);
    let (status, second) = site.refresh(&first);
    assert_eq!(status, 200);
    // The answer was lost, or two asked at once.
    site.later(30_000);
    let (status, again) = site.refresh(&first);
    assert_eq!(status, 200);
    let (second, again) = (text(&second, "refresh_token").to_owned(), text(&again, "refresh_token").to_owned());
    assert!(second != again && first != again);
    let (status, third) = site.refresh(&again);
    assert_eq!(status, 200);
    let third = text(&third, "refresh_token").to_owned();

    // Later it is a copy, and everything ends.
    site.later(2 * MINUTE);
    assert!(site.good(&third));
    assert_eq!(site.refresh(&second).1["error"], "invalid_grant");
    assert!(!site.good(&third));
    assert_eq!(site.refresh(&third).1["error"], "invalid_grant");

    // Not without end.
    site.later(2 * MINUTE);
    let mut token = text(&site.exchange(&site.code(), &[]).1, "refresh_token").to_owned();
    for _ in 0..10 {
        token = text(&site.refresh(&token).1, "refresh_token").into();
    }
    assert_eq!(site.refresh(&token).0, 429);
    site.later(MINUTE + 1);
    assert_eq!(site.refresh(&token).0, 200);

    // A month without it.
    let (_, tokens) = site.exchange(&site.code(), &[]);
    let token = text(&tokens, "refresh_token").to_owned();
    site.later(30 * 24 * 60 * MINUTE);
    assert_eq!(site.refresh(&token).1["error"], "invalid_grant");
}

#[tokio::test(flavor = "multi_thread")]
async fn revoking_and_odd_requests() {
    let site = Site::open(false).await;
    let (_, tokens) = site.exchange(&site.code(), &[]);
    assert_eq!(site.form("/oauth/revoke", &[("token", "nobody's")]).0, 200);
    assert!(site.good(text(&tokens, "access_token")));
    assert_eq!(site.form("/oauth/revoke", &[("token", text(&tokens, "refresh_token"))]).0, 200);
    assert!(!site.good(text(&tokens, "access_token")));

    assert_eq!(site.form("/oauth/token", &[("grant_type", "password")]).1["error"], "unsupported_grant_type");
    assert_eq!(
        site.form("/oauth/token", &[("grant_type", "refresh_token"), ("client_secret", "x")]).1["error"],
        "invalid_client"
    );
    let (_, _, twice) = site.send(
        "POST /oauth/token HTTP/1.1\r\nContent-Type: application/x-www-form-urlencoded",
        "1.1.1.1",
        "grant_type=refresh_token&grant_type=authorization_code",
    );
    assert!(twice.contains("invalid_request"), "{twice}");
    let (status, _, json) =
        site.send("POST /oauth/token HTTP/1.1\r\nContent-Type: application/json", "1.1.1.1", "{}");
    assert!(status == 400 && json.contains("invalid_request"), "{json}");
    assert_eq!(site.send("GET /oauth/token HTTP/1.1", "1.1.1.1", "").0, 405);

    // A secret that does not open the keys, or is too short to be one.
    let (code, _) = site.asked();
    let wrapped = site.keys.wrap("yc_x").unwrap();
    assert!(site.oauth.approve("me", &code, "yc_x".into(), wrapped.clone(), Value::Null).is_err());
    assert!(site.oauth.approve("me", &code, format!("yc_{}", "b".repeat(40)), wrapped, Value::Null).is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn registering() {
    let site = Site::open(true).await;
    let send = |body: &Value| {
        let head = "POST /oauth/register HTTP/1.1\r\nContent-Type: application/json";
        let (status, _, body) = site.send(head, "1.1.1.1", &body.to_string());
        (status, serde_json::from_str::<Value>(&body).unwrap())
    };
    let (status, made) = send(&json!({ "client_name": "omp", "redirect_uris": ["http://localhost:7000/back"] }));
    assert_eq!(status, 201);
    let id = text(&made, "client_id");
    let (status, _, page) =
        site.ask(&[("client_id", id), ("redirect_uri", "http://localhost:7001/back")], "1.1.1.1");
    assert!(status == 200 && page.contains(" omp localhost"), "{page}");
    let asking = site.oauth.find("me", page.split(' ').next().unwrap()).unwrap();
    assert!(asking.local && asking.client.host.is_none());
    assert_eq!(send(&json!({ "redirect_uris": ["http://evil.example/"] })).0, 400);
    assert_eq!(send(&json!("x")).0, 400);
}

#[test]
fn only_a_whole_address() {
    for public in [
        "notes.example.com",
        "http://notes.example.com",
        "https://notes.example.com/app",
        "ftp://x",
        "https://a@b.example",
        "",
    ] {
        let options = Options {
            public: public.into(),
            path: "/mcp".into(),
            name: String::new(),
            proxies: 0,
            register: false,
            spare: Vec::new(),
            page,
        };
        assert!(OAuth::new(options, Arc::<Store>::default()).is_err(), "{public}");
    }
}
