//! The MCP endpoint, for an axum application to mount where it likes:
//!
//! ```ignore
//! let endpoint = Endpoint::new(host, |agent, key| Library::open(agent, key))
//!     .options(Options { proxies: 1, ..Options::default() })
//!     .tool(list_notes())?;
//! let app = app.nest("/mcp", endpoint.router());
//! // For the address of the client:
//! axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
//! ```
//!
//! Streamable HTTP of MCP 2026-07-28, by `rmcp`: every request stands alone,
//! brings its key and gets one JSON answer. Clients of earlier versions, that
//! begin with `initialize`, are served in the same way: they get no session.
//!
//! `rmcp` writes arguments and results to `tracing` at the level `trace`, and
//! names of clients at `info`. An application that collects logs keeps `rmcp`
//! above `trace`. The key is taken out before `rmcp` sees a request.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet, VecDeque};
use std::future::Future;
use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use axum::body::{to_bytes, Body};
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, request::Parts, uri::Authority, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use rmcp::model as mcp;
use rmcp::service::RequestContext;
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{ErrorData, RoleServer, ServerHandler};
use serde_json::{json, Map};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;
use tokio::task::spawn_blocking;
use tokio::time::{sleep_until, timeout, Instant};
use yueditor_server::{Error, Result};
use zeroize::Zeroizing;

use crate::host::{Agent, Call, Host};
use crate::policy::format_date;
use crate::Json;

/// What every key begins with.
pub(crate) const KEY_START: &str = "ym_";
/// Longer ones are not ours: no need to hash them.
const MAX_KEY: usize = 256;
/// For what an agent is told as it connects: it waits, and can do without.
const BEGIN_TIME: Duration = Duration::from_secs(10);
/// To send a request. A client that stops halfway would hold it for ever.
const BODY_TIME: Duration = Duration::from_secs(30);
/// Of a request that is refused, so much is read and so long.
const REST: usize = 64 << 10;
const REST_TIME: Duration = Duration::from_secs(1);
const MINUTE: i64 = 60_000;
/// So many mistakes in the arguments are told at once.
const MAX_WRONG: usize = 5;

type Hash = [u8; 32];

/// Nothing here is left half done by a panic, so what a poisoned lock holds is good.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

// ---------------------------------------------------------------- the gate

/// Why a request of a known agent goes no further.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// The key is not good any more. Answered like a key that nobody knows.
    Expired,
    /// Not from this address. Answered the same.
    Elsewhere,
    /// Too many requests; the next one is possible after so many seconds.
    TooMany { seconds: u32 },
}

/// What the permissions of an agent mean for a request as a whole. What a tool
/// may do and see is decided behind it.
pub trait Gate: Send + Sync + 'static {
    /// Asked once for every request, and counts it. `from` is `None` when the
    /// address is not known: a key that is bound to addresses is refused then.
    fn allowed(&self, agent: &Agent, from: Option<IpAddr>, now: i64) -> std::result::Result<(), Refusal>;

    /// How many requests are left in this minute, without counting one.
    fn left(&self, _agent: &Agent, _now: i64) -> Option<u32> {
        None
    }

    /// Whether the agent may use this tool, and see that it exists.
    fn tool(&self, agent: &Agent, tool: &str, now: i64) -> bool;
}

/// So many requests in any 60 seconds for every agent, from anywhere, and all
/// tools. For applications without permissions, and until there are any.
pub struct PerMinute {
    most: usize,
    /// When the last ones came. Only agents with a good key get here, so there
    /// are no more entries than agents.
    came: Mutex<HashMap<String, VecDeque<i64>>>,
}

impl PerMinute {
    pub fn new(most: u32) -> Self {
        Self { most: most as usize, came: Mutex::default() }
    }

    /// A clock that was set back must not lock anybody out: times to come are forgotten.
    fn clean(came: &mut VecDeque<i64>, now: i64) {
        came.retain(|&at| at <= now && now.saturating_sub(at) < MINUTE);
    }
}

impl Gate for PerMinute {
    fn allowed(&self, agent: &Agent, _from: Option<IpAddr>, now: i64) -> std::result::Result<(), Refusal> {
        let mut agents = lock(&self.came);
        let came = agents.entry(agent.id.clone()).or_default();
        Self::clean(came, now);
        if came.len() >= self.most {
            let wait = came.front().map_or(MINUTE, |first| first.saturating_add(MINUTE).saturating_sub(now));
            // Rounded up: at the time we name, it has to work.
            let seconds = u32::try_from(wait.max(1).saturating_add(999) / 1000).unwrap_or(60);
            return Err(Refusal::TooMany { seconds });
        }
        came.push_back(now);
        Ok(())
    }

    fn left(&self, agent: &Agent, now: i64) -> Option<u32> {
        let mut agents = lock(&self.came);
        let used = agents.get_mut(&agent.id).map_or(0, |came| {
            Self::clean(came, now);
            came.len()
        });
        u32::try_from(self.most.saturating_sub(used)).ok()
    }

    fn tool(&self, _agent: &Agent, _tool: &str, _now: i64) -> bool {
        true
    }
}

// ---------------------------------------------------------------- opened keys

/// What was opened with the keys of agents, for as long as they keep coming.
///
/// `T` has the opened keys and whatever was decrypted with them, and must wipe
/// its keys when it is dropped. That happens after `idle` without a request,
/// by a timer, or with [`forget`](Self::forget). A call that is still running
/// keeps what it works with until it ends.
pub struct Sessions<T> {
    inner: Arc<Inner<T>>,
}

struct Inner<T> {
    idle: Duration,
    most: usize,
    table: Mutex<Table<T>>,
}

struct Table<T> {
    entries: HashMap<Hash, Entry<T>>,
    /// Whether the timer runs. It ends when there is nothing left to erase.
    timed: bool,
}

struct Entry<T> {
    slot: Arc<Slot<T>>,
    /// Of what the application had wrapped for this key: when it changes, what
    /// was opened from the old one is worth nothing.
    wrapped: Hash,
    last: Instant,
}

type Slot<T> = Mutex<Option<Arc<T>>>;

impl<T> Clone for Sessions<T> {
    fn clone(&self) -> Self {
        Self { inner: self.inner.clone() }
    }
}

impl<T: Send + Sync + 'static> Sessions<T> {
    /// At most `most` keys are open at a time; one more pushes out the one that
    /// was not used for longest.
    pub fn new(idle: Duration, most: usize) -> Self {
        let table = Table { entries: HashMap::new(), timed: false };
        // A day at most, so that no time here can overflow.
        let idle = idle.min(Duration::from_secs(24 * 60 * 60));
        Self { inner: Arc::new(Inner { idle, most: most.max(1), table: Mutex::new(table) }) }
    }

    /// A request came with this key. Nothing is opened before the first
    /// [`Session::open`].
    ///
    /// Within a tokio runtime: without one there is no timer, and then nothing
    /// is kept longer than for this request.
    pub fn enter(&self, key: &Hash, wrapped: &[u8]) -> Session<T> {
        let wrapped = Sha256::digest(wrapped).into();
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return Session { slot: Arc::default() };
        };
        let now = Instant::now();
        // Dropped after the lock is free: wiping a large library takes a while.
        let mut gone = Vec::new();
        let mut table = lock(&self.inner.table);
        if let Some(entry) = table.entries.get_mut(key).filter(|entry| entry.wrapped == wrapped) {
            entry.last = now;
            return Session { slot: entry.slot.clone() };
        }
        gone.extend(table.entries.remove(key));
        if table.entries.len() >= self.inner.most {
            let oldest = table.entries.iter().min_by_key(|(_, entry)| entry.last).map(|(key, _)| *key);
            gone.extend(oldest.and_then(|key| table.entries.remove(&key)));
        }
        let slot = Arc::<Slot<T>>::default();
        table.entries.insert(*key, Entry { slot: slot.clone(), wrapped, last: now });
        if !std::mem::replace(&mut table.timed, true) {
            runtime.spawn(erase(Arc::downgrade(&self.inner), now + self.inner.idle));
        }
        drop(table);
        Session { slot }
    }

    /// Erases what this key opened, now. For an application that deletes a key:
    /// the endpoint notices only when the key is used again.
    pub fn forget(&self, key: &Hash) {
        let gone = lock(&self.inner.table).entries.remove(key);
        drop(gone);
    }

    pub fn len(&self) -> usize {
        lock(&self.inner.table).entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Does not keep the sessions alive: with the endpoint, everything is gone.
async fn erase<T: Send + Sync + 'static>(sessions: Weak<Inner<T>>, mut next: Instant) {
    loop {
        sleep_until(next).await;
        let Some(inner) = sessions.upgrade() else { return };
        let mut table = lock(&inner.table);
        let now = Instant::now();
        let gone: Vec<_> = table.entries.extract_if(|_, entry| now >= entry.last + inner.idle).collect();
        let last = table.entries.values().map(|entry| entry.last).min();
        table.timed = last.is_some();
        drop(table);
        drop(gone);
        match last {
            Some(last) => next = last + inner.idle,
            None => return,
        }
    }
}

/// One request's hold on what its key opens.
pub struct Session<T> {
    slot: Arc<Slot<T>>,
}

impl<T> Session<T> {
    /// What the key opens. The first to ask does the `work`; whoever asks
    /// meanwhile waits for it, so this is for blocking threads. After a
    /// failure the next one tries again.
    pub fn open<E>(&self, work: impl FnOnce() -> std::result::Result<T, E>) -> std::result::Result<Arc<T>, E> {
        let mut slot = lock(&self.slot);
        if let Some(opened) = &*slot {
            return Ok(opened.clone());
        }
        let opened = Arc::new(work()?);
        *slot = Some(opened.clone());
        Ok(opened)
    }
}

// ---------------------------------------------------------------- tools

/// What clients are told about a tool. Hints for them; nothing here relies on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Annotations {
    pub read_only: bool,
    /// May take something away, not only add.
    pub destructive: bool,
    /// Doing it twice is the same as doing it once.
    pub idempotent: bool,
    /// Reaches beyond this server.
    pub open_world: bool,
}

impl Annotations {
    /// Only looks.
    pub const READ: Self = Self { read_only: true, destructive: false, idempotent: true, open_world: false };
    /// It adds something, or asks for it.
    pub const ADD: Self = Self { read_only: false, destructive: false, idempotent: false, open_world: false };
    pub const CHANGE: Self = Self { read_only: false, destructive: true, idempotent: false, open_world: false };
}

/// What a tool found: text, and the same as data for clients that can use it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Answer {
    /// There may be more to say soon: the tool runs again every second, for as
    /// long as [`Options::patience`] says, and nothing is held meanwhile.
    pub again: bool,
    pub text: String,
    pub data: Option<Json>,
    /// To be looked at, after the text.
    pub pictures: Vec<Picture>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Picture {
    /// `image/png`
    pub mime: String,
    pub base64: String,
}

impl Answer {
    pub fn text(text: impl Into<String>) -> Self {
        Self { text: text.into(), ..Self::default() }
    }

    /// The text is the JSON, for clients that only know text.
    pub fn data(data: Json) -> Self {
        Self { again: false, text: data.to_string(), data: Some(data), pictures: Vec::new() }
    }
}

/// The work of a [`Tool`].
pub type Run<T> = dyn Fn(&Context<T>, &Map<String, Json>) -> std::result::Result<Answer, String> + Send + Sync;

/// A tool, for an [`Endpoint`].
pub struct Tool<T> {
    /// Letters, digits, `_`, `-` and `.`, at most 128.
    pub name: Cow<'static, str>,
    pub title: String,
    /// For the model: when to use it, and how.
    pub description: String,
    /// JSON Schema of an object. [`Endpoint::tool`] refuses keywords that are
    /// not checked here, so that none is only decoration.
    pub input_schema: Json,
    pub annotations: Annotations,
    /// The work itself, on a thread that may block, with arguments that fit the
    /// schema. An `Err` is for the model: what went wrong and what to do about
    /// it, never a key or something the agent may not see.
    pub run: Arc<Run<T>>,
}

/// What a tool gets to work with.
pub struct Context<T> {
    caller: Arc<Caller<T>>,
    shared: Arc<Shared<T>>,
    stopped: AtomicBool,
    items: Mutex<Vec<String>>,
    /// Of a call, for all times its tool runs.
    kept: Arc<Mutex<Option<Json>>>,
}

impl<T: Send + Sync + 'static> Context<T> {
    pub fn agent(&self) -> &Agent {
        &self.caller.agent
    }

    pub fn host(&self) -> &dyn Host {
        &*self.shared.host
    }

    /// What the key of the agent opens; opened by the first who asks.
    pub fn opened(&self) -> std::result::Result<Arc<T>, String> {
        self.caller.session.open(|| (self.shared.open)(&self.caller.agent, &self.caller.key))
    }

    /// Requests that are left in this minute, if they are counted.
    pub fn left(&self) -> Option<u32> {
        self.shared.gate.left(&self.caller.agent, self.shared.host.now())
    }

    /// The names of those that this agent may use now, in the order of the list.
    fn tools(&self) -> Vec<&str> {
        let now = self.shared.host.now();
        let names = self.shared.tools.iter().map(|(tool, _)| &*tool.name);
        names.filter(|name| self.shared.gate.tool(&self.caller.agent, name, now)).collect()
    }

    /// Names an item the call has to do with, for the records of the application.
    pub fn touched(&self, item: impl Into<String>) {
        lock(&self.items).push(item.into());
    }

    /// What was kept when the tool of this call first ran, which is `now` for
    /// the first time. For [`Answer::again`].
    pub fn kept(&self, now: Json) -> Json {
        lock(&self.kept).get_or_insert(now).clone()
    }

    /// Nobody waits any more: it took too long, or the client is gone. Work in
    /// many steps looks here between them.
    pub fn stopped(&self) -> bool {
        self.stopped.load(Ordering::Relaxed)
    }
}

/// Who the agent is and how much it may still ask. It works also when the key
/// opens nothing, so it is good for trying a connection.
fn get_status<T: Send + Sync + 'static>() -> Tool<T> {
    Tool {
        name: "get_status".into(),
        title: "Status".into(),
        description:
            "The name this key has, how many requests are left in this minute, and the tools it may use now. If some of them are not in your list, yours is an old one, from before the user changed what this key may do: they have to connect you again."
                .into(),
        input_schema: json!({ "type": "object", "additionalProperties": false }),
        annotations: Annotations::READ,
        run: Arc::new(|context, _| {
            let options = &context.shared.options;
            let mut said = json!({
                "agent": context.agent().name,
                "may": context.agent().grant.preset().map(|preset| preset.as_str()),
                "expires": context.agent().grant.expires().map(format_date),
                "server": { "name": options.name, "version": options.version },
                "requestsLeft": context.left(),
                "tools": context.tools(),
            });
            if let Some(may) = context.agent().grant.context(context.shared.host.now()) {
                said["context"] = may;
            }
            Ok(Answer::data(said))
        }),
    }
}

// ---------------------------------------------------------------- skills

/// A skill, as the extension `io.modelcontextprotocol/skills` has it: a folder
/// with a SKILL.md, that clients read as resources.
pub struct Package {
    /// Of small letters, digits and single hyphens: it is part of an address.
    pub name: String,
    pub description: String,
    /// What the head of SKILL.md says besides these two.
    pub more: Map<String, Json>,
    /// Paths and texts, SKILL.md among them. No path twice, and none that leads
    /// out of the folder.
    pub files: Vec<(String, String)>,
}

/// The skills of an [`Endpoint`].
pub struct Skills<T> {
    /// Whether this agent may read skills now. If not, it hears nothing of them.
    pub may: Arc<MayRead>,
    /// All of them, on a thread that may block.
    pub all: Arc<Packages<T>>,
}

/// What an agent is told as it connects, after [`Options::instructions`], on a
/// thread that may block. `None`: nothing more. An error is not told: it
/// connects all the same.
pub type Begins<T> = dyn Fn(&Context<T>) -> std::result::Result<Option<String>, String> + Send + Sync;

/// Whether an agent may, at this time in milliseconds since 1970.
pub type MayRead = dyn Fn(&Agent, i64) -> bool + Send + Sync;

/// The work of [`Skills`].
pub type Packages<T> = dyn Fn(&Context<T>) -> std::result::Result<Vec<Package>, String> + Send + Sync;

impl Package {
    fn uri(&self, path: &str) -> String {
        let mut uri = format!("skill://{}/", self.name);
        for byte in path.bytes() {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'/' | b'-' | b'.' | b'_' | b'~') {
                uri.push(char::from(byte));
            } else {
                uri += &format!("%{byte:02X}");
            }
        }
        uri
    }

    /// With the digest of every file: clients compare it with what they read.
    fn entry(&self) -> mcp::Skill {
        let mut head = mcp::SkillFrontmatter::new(&self.name, &self.description);
        head.extra = self.more.clone();
        let file = |(path, text): &(String, String)| {
            let digest: String = Sha256::digest(text).iter().map(|byte| format!("{byte:02x}")).collect();
            mcp::SkillResource::new(self.uri(path), format!("sha256:{digest}"), text.len() as u64)
        };
        let files = self.files.iter().map(file).collect();
        mcp::Skill::new(self.uri(mcp::SKILL_MD), head, mcp::SkillResources::Files(files))
    }

    fn resource(&self, (path, text): &(String, String)) -> mcp::Resource {
        let (name, about) = if path == mcp::SKILL_MD {
            (self.name.clone(), self.description.clone())
        } else {
            (path.clone(), format!("Belongs to the skill {}.", self.name))
        };
        mcp::Resource::new(self.uri(path), name)
            .with_description(about)
            .with_mime_type(mime(path))
            .with_size(text.len() as u64)
    }
}

/// Of a file of a skill; all of them are text.
fn mime(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|(_, end)| end) {
        Some("md") => "text/markdown",
        Some("json") => "application/json",
        _ => "text/plain",
    }
}

// ---------------------------------------------------------------- arguments

/// The keywords that [`check`] knows. The second half only describes.
const KEYWORDS: [&str; 18] = [
    "type",
    "properties",
    "required",
    "additionalProperties",
    "items",
    "enum",
    "minimum",
    "maximum",
    "minLength",
    "maxLength",
    "minItems",
    "maxItems",
    "$schema",
    "$comment",
    "title",
    "description",
    "default",
    "examples",
];
/// Between two times the same tool is asked.
const AGAIN: Duration = Duration::from_secs(1);
const TYPES: [&str; 7] = ["object", "array", "string", "integer", "number", "boolean", "null"];

/// Whether [`check`] can hold arguments to all of this schema.
fn declared(schema: &Json) -> std::result::Result<(), String> {
    let Some(schema) = schema.as_object() else { return Err("a schema has to be an object".into()) };
    for (word, value) in schema {
        let good = match word.as_str() {
            "type" => match value {
                Json::String(one) => TYPES.contains(&one.as_str()),
                Json::Array(many) => {
                    !many.is_empty() && many.iter().all(|one| one.as_str().is_some_and(|one| TYPES.contains(&one)))
                }
                _ => false,
            },
            "properties" => {
                let Some(properties) = value.as_object() else {
                    return Err("`properties` has to be an object".into());
                };
                properties.values().try_for_each(declared)?;
                true
            }
            "items" => {
                declared(value)?;
                true
            }
            "required" => value.as_array().is_some_and(|names| names.iter().all(Json::is_string)),
            "additionalProperties" => value.is_boolean(),
            "enum" => value.as_array().is_some_and(|values| !values.is_empty()),
            "minimum" | "maximum" => value.is_number(),
            "minLength" | "maxLength" | "minItems" | "maxItems" => value.is_u64(),
            known => KEYWORDS.contains(&known),
        };
        if !good {
            return Err(format!("`{word}` with this value is not supported in a schema"));
        }
    }
    Ok(())
}

fn is_type(value: &Json, name: &str) -> bool {
    match name {
        "object" => value.is_object(),
        "array" => value.is_array(),
        "string" => value.is_string(),
        "integer" => value.is_i64() || value.is_u64(),
        "number" => value.is_number(),
        "boolean" => value.is_boolean(),
        "null" => value.is_null(),
        _ => false,
    }
}

/// Notes in `wrong` what does not fit the schema, in words for a model. Only
/// names that the schema has are repeated, never what was sent.
fn check(schema: &Json, value: &mut Json, at: &str, wrong: &mut Vec<String>) {
    if wrong.len() >= MAX_WRONG {
        return;
    }
    let types: Vec<&str> = match &schema["type"] {
        Json::String(one) => vec![one],
        Json::Array(many) => many.iter().filter_map(Json::as_str).collect(),
        _ => Vec::new(),
    };
    // `5.0` is an integer in JSON Schema, but not for `as_i64`.
    if types.contains(&"integer") {
        if let Some(whole) = value.as_f64().filter(|n| value.is_f64() && n.fract() == 0.0 && n.abs() < 9e15) {
            *value = Json::from(whole as i64);
        }
    }
    if !types.is_empty() && !types.iter().any(|name| is_type(value, name)) {
        wrong.push(format!("{at} has to be of type {}", types.join(" or ")));
        return;
    }
    if let Some(values) = schema["enum"].as_array() {
        if !values.contains(value) {
            let values: Vec<String> = values.iter().map(Json::to_string).collect();
            wrong.push(format!("{at} has to be one of {}", values.join(", ")));
            return;
        }
    }
    let size = match value {
        Json::Number(number) => number.as_f64().map(|n| (n, "minimum", "maximum", "")),
        Json::String(text) => Some((text.chars().count() as f64, "minLength", "maxLength", " characters")),
        Json::Array(items) => Some((items.len() as f64, "minItems", "maxItems", " items")),
        _ => None,
    };
    if let Some((size, least, most, unit)) = size {
        if schema[least].as_f64().is_some_and(|least| size < least) {
            wrong.push(format!("{at} has to be at least {}{unit}", schema[least]));
        }
        if schema[most].as_f64().is_some_and(|most| size > most) {
            wrong.push(format!("{at} has to be at most {}{unit}", schema[most]));
        }
    }
    match value {
        Json::Array(items) if schema["items"].is_object() => {
            for (index, item) in items.iter_mut().enumerate() {
                check(&schema["items"], item, &format!("item {index} of {at}"), wrong);
            }
        }
        Json::Object(fields) => {
            let none = Map::new();
            let known = schema["properties"].as_object().unwrap_or(&none);
            for name in schema["required"].as_array().into_iter().flatten().filter_map(Json::as_str) {
                if !fields.contains_key(name) {
                    wrong.push(format!("`{name}` is missing"));
                }
            }
            if schema["additionalProperties"] == false && fields.keys().any(|name| !known.contains_key(name)) {
                let names: Vec<String> = known.keys().map(|name| format!("`{name}`")).collect();
                wrong.push(match names.is_empty() {
                    true => format!("{at} must be empty"),
                    false => format!("{at} can only have {}", names.join(", ")),
                });
            }
            for (name, value) in fields {
                if let Some(schema) = known.get(name) {
                    check(schema, value, &format!("`{name}`"), wrong);
                }
            }
        }
        _ => {}
    }
    wrong.truncate(MAX_WRONG);
}

// ---------------------------------------------------------------- the endpoint

/// How the endpoint behaves; the defaults are good for a small server.
#[derive(Debug, Clone)]
pub struct Options {
    /// How the server calls itself.
    pub name: String,
    pub version: String,
    /// For the model: what all this is, before it sees any tool.
    pub instructions: Option<String>,
    /// Web pages that may ask: `https://example.com`, with the port unless it is
    /// the usual one. Whoever sends no `Origin` is not a browser and may.
    ///
    /// No CORS headers are sent. An application that wants pages of another
    /// origin to read the answers adds them around the router.
    pub origins: Vec<String>,
    /// Names under which this server may be asked, against DNS rebinding:
    /// `example.com` with any port, `example.com:8443` with this one. Empty: any.
    pub hosts: Vec<String>,
    /// Bytes of a request.
    pub max_body: usize,
    /// How many proxies of your own stand in front, each adding the address it
    /// was asked from to `X-Forwarded-For`. With 0 that header is not believed.
    pub proxies: usize,
    /// How long a tool may take.
    pub tool_time: Duration,
    /// How long one is waited for that has nothing new to say yet. Less than
    /// the proxies in front wait for an answer, most of them a minute.
    pub patience: Duration,
    /// How many tools run at a time, for all agents. Those that took too long
    /// count until they really end.
    pub max_running: usize,
    /// What a key opened is erased after so long without a request.
    pub idle: Duration,
    /// How many keys may be open at a time.
    pub max_open: usize,
    /// Where the OAuth metadata of this resource is (RFC 9728), if there is any.
    pub resource_metadata: Option<String>,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            name: env!("CARGO_PKG_NAME").into(),
            version: env!("CARGO_PKG_VERSION").into(),
            instructions: None,
            origins: Vec::new(),
            hosts: Vec::new(),
            max_body: 1 << 20,
            proxies: 0,
            tool_time: Duration::from_secs(30),
            patience: Duration::from_secs(50),
            max_running: 16,
            idle: Duration::from_secs(10 * 60),
            max_open: 64,
            resource_metadata: None,
        }
    }
}

type Open<T> = dyn Fn(&Agent, &str) -> std::result::Result<T, String> + Send + Sync;

/// The endpoint before it is mounted.
pub struct Endpoint<T> {
    host: Arc<dyn Host>,
    gate: Arc<dyn Gate>,
    open: Arc<Open<T>>,
    tools: Vec<(Tool<T>, mcp::Tool)>,
    skills: Option<Skills<T>>,
    begins: Option<Arc<Begins<T>>>,
    options: Options,
}

struct Shared<T> {
    host: Arc<dyn Host>,
    gate: Arc<dyn Gate>,
    open: Arc<Open<T>>,
    /// In the order they were added, which is the order of `tools/list`.
    tools: Vec<(Tool<T>, mcp::Tool)>,
    skills: Option<Skills<T>>,
    begins: Option<Arc<Begins<T>>>,
    options: Options,
    /// Normalized, see [`origin`].
    origins: HashSet<String>,
    sessions: Sessions<T>,
    running: Arc<Semaphore>,
}

impl<T: Send + Sync + 'static> Endpoint<T> {
    /// `open` gets an agent and its key, and opens what the tools work with. It
    /// runs once, when a tool first asks for it, on a thread that may block;
    /// its error is told to the agent.
    ///
    /// There is one tool, `get_status`, and 60 requests a minute for everybody.
    pub fn new(
        host: Arc<dyn Host>,
        open: impl Fn(&Agent, &str) -> std::result::Result<T, String> + Send + Sync + 'static,
    ) -> Self {
        let status = get_status();
        let shown = shown(&status);
        Self {
            host,
            gate: Arc::new(PerMinute::new(60)),
            open: Arc::new(open),
            tools: vec![(status, shown)],
            skills: None,
            begins: None,
            options: Options::default(),
        }
    }

    pub fn gate(mut self, gate: Arc<dyn Gate>) -> Self {
        self.gate = gate;
        self
    }

    pub fn options(mut self, options: Options) -> Self {
        self.options = options;
        self
    }

    /// Offers skills as resources, to those agents that may read them.
    pub fn skills(mut self, skills: Skills<T>) -> Self {
        self.skills = Some(skills);
        self
    }

    /// Tells each agent something of its own as it connects.
    pub fn begins(mut self, begins: Arc<Begins<T>>) -> Self {
        self.begins = Some(begins);
        self
    }

    /// Adds a tool. Tools are listed in the order they were added.
    ///
    /// Fails for a name that is taken or not allowed, and for a schema that
    /// could not be checked: a mistake in the application, to be seen at its start.
    pub fn tool(mut self, tool: Tool<T>) -> Result<Self> {
        let name = &tool.name;
        let good = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.');
        if name.is_empty() || name.len() > 128 || !name.chars().all(good) {
            return Err(Error::bad_request("A tool has a name that is not allowed"));
        }
        if self.tools.iter().any(|(other, _)| other.name == *name) {
            return Err(Error::bad_request(format!("There are two tools `{name}`")));
        }
        if tool.input_schema["type"] != "object" {
            return Err(Error::bad_request(format!("The schema of `{name}` has to be of an object")));
        }
        declared(&tool.input_schema)
            .map_err(|cause| Error::bad_request(format!("The schema of `{name}`: {cause}")))?;
        let shown = shown(&tool);
        self.tools.push((tool, shown));
        Ok(self)
    }

    /// Answers at `/` of where it is mounted.
    pub fn router(self) -> Router {
        self.build().0
    }

    /// The router, and what the keys opened: for an application that wants to
    /// [`forget`](Sessions::forget) a key at the moment it is deleted.
    pub fn build(self) -> (Router, Sessions<T>) {
        let sessions = Sessions::new(self.options.idle, self.options.max_open);
        let running = self.options.max_running.clamp(1, Semaphore::MAX_PERMITS);
        let shared = Shared {
            host: self.host,
            gate: self.gate,
            open: self.open,
            tools: self.tools,
            skills: self.skills,
            begins: self.begins,
            origins: self.options.origins.iter().filter_map(|listed| origin(listed)).collect(),
            options: self.options,
            sessions: sessions.clone(),
            running: Arc::new(Semaphore::new(running)),
        };
        (Router::new().fallback(handle::<T>).with_state(Arc::new(shared)), sessions)
    }
}

/// A tool as clients see it.
fn shown<T>(tool: &Tool<T>) -> mcp::Tool {
    let Annotations { read_only, destructive, idempotent, open_world } = tool.annotations;
    let schema = tool.input_schema.as_object().cloned().unwrap_or_default();
    mcp::Tool::new(tool.name.clone(), tool.description.clone(), schema)
        .with_title(tool.title.clone())
        .with_annotations(
            mcp::ToolAnnotations::new()
                .read_only(read_only)
                .destructive(destructive)
                .idempotent(idempotent)
                .open_world(open_world),
        )
}

/// Who asks, for the time of one request.
struct Caller<T> {
    agent: Agent,
    /// Needed when something is opened, and wiped with the request.
    key: Zeroizing<String>,
    session: Session<T>,
}

// ---------------------------------------------------------------- one request

async fn handle<T: Send + Sync + 'static>(State(shared): State<Arc<Shared<T>>>, request: Request) -> Response {
    let mut response = match answer(&shared, request).await {
        Ok(response) => response,
        Err(no) => no.into_response(&shared.options),
    };
    response.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// Everything that is refused before `rmcp` sees it.
enum No {
    Path,
    Origin,
    Host,
    /// No key, or something that is not a bearer key.
    Missing,
    /// Unknown, removed, expired, for another address: nobody learns which.
    BadKey,
    TooMany(u32),
    TooSlow,
    TooLarge,
    Internal,
}

impl No {
    fn into_response(self, options: &Options) -> Response {
        let (status, message) = match self {
            Self::Path => (StatusCode::NOT_FOUND, "Nothing is here"),
            Self::Origin => (StatusCode::FORBIDDEN, "This origin is not allowed"),
            Self::Host => (StatusCode::FORBIDDEN, "This host is not allowed"),
            Self::Missing => (StatusCode::UNAUTHORIZED, "A key is needed: Authorization: Bearer"),
            Self::BadKey => (StatusCode::UNAUTHORIZED, "The key is not valid"),
            Self::TooMany(_) => (StatusCode::TOO_MANY_REQUESTS, "Too many requests, try again later"),
            Self::TooSlow => (StatusCode::REQUEST_TIMEOUT, "The request took too long"),
            // It is a file, as nothing else gets this long. Agents see this text.
            Self::TooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "This is too large, and nothing was changed. Large files are not supported yet, this is being worked on: the user can add them in the application"),
            Self::Internal => (StatusCode::INTERNAL_SERVER_ERROR, "Internal error"),
        };
        // An error of JSON-RPC without an id, as the specification suggests. The
        // codes below -32000 all have a meaning there, so it is the status.
        let body = json!({ "jsonrpc": "2.0", "error": { "code": status.as_u16(), "message": message } });
        let mut response =
            (status, [(header::CONTENT_TYPE, "application/json")], body.to_string()).into_response();
        match self {
            // RFC 6750: a reason only for those who sent a key.
            Self::Missing => {
                response.headers_mut().insert(header::WWW_AUTHENTICATE, challenge(options, ""));
            }
            Self::BadKey => {
                response
                    .headers_mut()
                    .insert(header::WWW_AUTHENTICATE, challenge(options, ", error=\"invalid_token\""));
            }
            Self::TooMany(seconds) => {
                response.headers_mut().insert(header::RETRY_AFTER, seconds.into());
            }
            _ => {}
        }
        response
    }
}

fn challenge(options: &Options, error: &str) -> HeaderValue {
    let quoted = |text: &str| text.replace('\\', "\\\\").replace('"', "\\\"");
    let mut text = format!("Bearer realm=\"{}\"{error}", quoted(&options.name));
    if let Some(place) = &options.resource_metadata {
        text += &format!(", resource_metadata=\"{}\"", quoted(place));
    }
    // A name in Chinese, for example, cannot be sent.
    HeaderValue::from_str(&text)
        .ok()
        .filter(|value| value.to_str().is_ok())
        .unwrap_or_else(|| HeaderValue::from_static("Bearer realm=\"mcp\""))
}

async fn answer<T: Send + Sync + 'static>(
    shared: &Arc<Shared<T>>,
    request: Request,
) -> std::result::Result<Response, No> {
    let options = &shared.options;
    let (parts, body) = request.into_parts();
    let caller = match admit(shared, &parts).await {
        Ok(caller) => caller,
        Err(no) => {
            drain(&parts.headers, body).await;
            return Err(no);
        }
    };
    let request = Request::from_parts(parts, body);

    let service = Service { shared: shared.clone(), caller: Arc::new(caller) };
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .with_max_request_body_bytes(options.max_body)
        // Both were checked above, and without a list `Host` may be anything.
        .disable_allowed_hosts();
    // One for every request: it knows the agent, and there are no sessions.
    let service =
        StreamableHttpService::new(move || Ok(service.clone()), Arc::<NeverSessionManager>::default(), config);
    // Tools have their own limit, so what is too slow here is the client.
    let longest = BODY_TIME.saturating_add(options.tool_time);
    let response = timeout(longest, service.handle(without_key(request))).await.map_err(|_| No::TooSlow)?;
    if response.status() == StatusCode::PAYLOAD_TOO_LARGE {
        return Err(No::TooLarge);
    }
    Ok(response.map(Body::new))
}

/// Who asks, if they may.
async fn admit<T: Send + Sync + 'static>(
    shared: &Arc<Shared<T>>,
    parts: &Parts,
) -> std::result::Result<Caller<T>, No> {
    let options = &shared.options;
    if !matches!(parts.uri.path(), "" | "/") {
        return Err(No::Path);
    }
    // Before the key: a page that is not allowed learns nothing about keys.
    let host = parts.uri.authority().map(Authority::as_str);
    if !options.hosts.is_empty() && !host_listed(&parts.headers, host, &options.hosts) {
        return Err(No::Host);
    }
    let mut origins = parts.headers.get_all(header::ORIGIN).iter();
    if !origins.all(|sent| sent.to_str().ok().and_then(origin).is_some_and(|sent| shared.origins.contains(&sent)))
    {
        return Err(No::Origin);
    }
    let key = key(&parts.headers)?;
    let peer = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|peer| peer.0.ip());
    let from = address(&parts.headers, peer, options.proxies);

    let shared = shared.clone();
    // The application asks its database.
    spawn_blocking(move || recognize(&shared, key, from)).await.map_err(|_| No::Internal)?
}

/// Reads what is left of a small request. Closed before that, the connection
/// breaks while the client is still sending, and it may never see why.
async fn drain(headers: &HeaderMap, body: Body) {
    let length =
        headers.get(header::CONTENT_LENGTH).and_then(|length| length.to_str().ok()?.parse::<usize>().ok());
    if length.is_some_and(|length| length <= REST) {
        let _ = timeout(REST_TIME, to_bytes(body, REST)).await;
    }
}

fn recognize<T: Send + Sync + 'static>(
    shared: &Shared<T>,
    key: Zeroizing<String>,
    from: Option<IpAddr>,
) -> std::result::Result<Caller<T>, No> {
    let hash: Hash = Sha256::digest(key.as_bytes()).into();
    let Some(agent) = shared.host.agent(&hash).map_err(|_| No::Internal)? else {
        shared.sessions.forget(&hash);
        return Err(No::BadKey);
    };
    let now = shared.host.now();
    if now == i64::MAX {
        // The clock is wrong, see `Host::now`: a rule that forbids something for
        // a while would count as over.
        return Err(No::Internal);
    }
    match shared.gate.allowed(&agent, from, now) {
        Ok(()) => {}
        // From another address too: whoever stole a key does not learn that it is good.
        Err(Refusal::Expired) => {
            shared.sessions.forget(&hash);
            return Err(No::BadKey);
        }
        Err(Refusal::Elsewhere) => return Err(No::BadKey),
        Err(Refusal::TooMany { seconds }) => return Err(No::TooMany(seconds)),
    }
    let session = shared.sessions.enter(&hash, &agent.wrapped);
    Ok(Caller { agent, key, session })
}

/// The key of `Authorization: Bearer ym_…`, and from nowhere else.
fn key(headers: &HeaderMap) -> std::result::Result<Zeroizing<String>, No> {
    let mut sent = headers.get_all(header::AUTHORIZATION).iter();
    let Some(first) = sent.next() else { return Err(No::Missing) };
    if sent.next().is_some() {
        return Err(No::BadKey);
    }
    let text = first.to_str().map_err(|_| No::BadKey)?;
    let (scheme, key) = text.split_once(' ').unwrap_or((text, ""));
    if !scheme.eq_ignore_ascii_case("bearer") {
        return Err(No::Missing);
    }
    let key = key.trim_matches(' ');
    if !key.starts_with(KEY_START) || key.len() > MAX_KEY {
        return Err(No::BadKey);
    }
    Ok(Zeroizing::new(key.into()))
}

/// What `rmcp` needs of a request. It keeps the rest with every message, and
/// writes it to its log at the level `trace`: the key, cookies, the address.
fn without_key(request: Request) -> Request {
    let (parts, body) = request.into_parts();
    let mut clean = Request::new(body);
    *clean.method_mut() = parts.method;
    for (name, value) in &parts.headers {
        if matches!(*name, header::ACCEPT | header::CONTENT_TYPE) || name.as_str().starts_with("mcp-") {
            clean.headers_mut().append(name, value.clone());
        }
    }
    clean.headers_mut().insert(header::HOST, HeaderValue::from_static("localhost"));
    clean
}

/// `scheme://host:port` in small letters, with the port that is usual for the
/// scheme when there is none: two of the same origin are the same text.
fn origin(text: &str) -> Option<String> {
    let text = text.trim().trim_end_matches('/').to_ascii_lowercase();
    if text == "null" {
        return Some(text);
    }
    let (scheme, host) = text.split_once("://")?;
    if scheme.is_empty() || host.is_empty() || host.contains(['/', '?', '#', '@', ' ', ',']) {
        return None;
    }
    let after_address = host.rfind(']').map_or(host, |end| &host[end..]);
    let port = match scheme {
        _ if after_address.contains(':') => "",
        "https" => ":443",
        "http" => ":80",
        _ => "",
    };
    Some(format!("{text}{port}"))
}

/// HTTP/1 has the name in `Host`, HTTP/2 in the address.
fn host_listed(headers: &HeaderMap, authority: Option<&str>, listed: &[String]) -> bool {
    let mut sent = headers.get_all(header::HOST).iter();
    let asked = match (sent.next(), sent.next()) {
        (Some(host), None) => host.to_str().ok(),
        (None, _) => authority,
        _ => None,
    };
    let parse = |text: &str| {
        let authority = text.parse::<Authority>().ok().filter(|_| !text.contains('@'))?;
        Some((authority.host().to_ascii_lowercase(), authority.port_u16()))
    };
    let Some((host, port)) = asked.and_then(parse) else { return false };
    listed
        .iter()
        .filter_map(|text| parse(text))
        .any(|(name, only)| name == host && (only.is_none() || only == port))
}

/// Where a request comes from. Every proxy adds, at the end, who asked it; so
/// with `proxies` of our own, the last that many entries are true and the first
/// of these is the client. What stands before them anybody could have written.
pub(crate) fn address(headers: &HeaderMap, peer: Option<IpAddr>, proxies: usize) -> Option<IpAddr> {
    if proxies == 0 {
        return peer.map(|peer| peer.to_canonical());
    }
    let mut entries = Vec::new();
    for value in headers.get_all("x-forwarded-for") {
        entries.extend(value.to_str().ok()?.split(','));
    }
    let entry = entries.get(entries.len().checked_sub(proxies)?)?.trim();
    let ip = entry
        .parse::<IpAddr>()
        .ok()
        .or_else(|| entry.parse::<SocketAddr>().ok().map(|address| address.ip()))
        .or_else(|| entry.strip_prefix('[')?.strip_suffix(']')?.parse().ok())?;
    Some(ip.to_canonical())
}

// ---------------------------------------------------------------- MCP

/// A call that is over, for the records.
struct Done {
    tool: String,
    items: Vec<String>,
    outcome: &'static str,
    began: Instant,
    wrong: String,
}

/// Longest text of that kind.
const MAX_CAUSE: usize = 120;

/// What kind of error this is: how it begins, as far as every one of its kind
/// says the same. What a document says, or how something is called, stands in
/// quotes, in brackets or after a colon, and so it is never in here.
fn cause(outcome: &str, text: &str) -> String {
    // These are made of the schema alone: which argument it was is what matters.
    if outcome == "arguments" {
        return text.chars().take(MAX_CAUSE).collect();
    }
    let mut said = String::new();
    let mut quoted = None;
    for c in text.chars() {
        match quoted {
            Some(end) if c == end => {
                quoted = None;
                said.push('…');
            }
            Some(_) => {}
            None => match c {
                '`' | '"' => quoted = Some(c),
                '“' => quoted = Some('”'),
                '.' | ':' | '(' | '\n' => break,
                _ => said.push(c),
            },
        }
    }
    // The ids of blocks: each would be a kind of its own.
    let words = said.split_whitespace().map(|word| {
        let id = word.len() >= 8 && word.contains(|c: char| c.is_ascii_digit());
        if id {
            "…"
        } else {
            word
        }
    });
    words.collect::<Vec<_>>().join(" ").chars().take(MAX_CAUSE).collect()
}

struct Service<T> {
    shared: Arc<Shared<T>>,
    caller: Arc<Caller<T>>,
}

impl<T> Clone for Service<T> {
    fn clone(&self) -> Self {
        Self { shared: self.shared.clone(), caller: self.caller.clone() }
    }
}

impl<T: Send + Sync + 'static> Service<T> {
    fn may(&self, tool: &str) -> bool {
        self.shared.gate.tool(&self.caller.agent, tool, self.shared.host.now())
    }

    fn server(&self) -> mcp::Implementation {
        mcp::Implementation::new(&self.shared.options.name, &self.shared.options.version)
    }

    /// Every answer says who gave it: there was no handshake that did.
    fn meta(&self) -> mcp::MetaObject {
        let Options { name, version, .. } = &self.shared.options;
        let mut meta = mcp::MetaObject::default();
        meta.0.insert("io.modelcontextprotocol/serverInfo".into(), json!({ "name": name, "version": version }));
        meta
    }

    /// Tells the application, before the client has the answer.
    async fn called(&self, done: Done) {
        let Self { shared, caller } = self.clone();
        let Done { tool, items, outcome, began, wrong } = done;
        let ms = u64::try_from(began.elapsed().as_millis()).unwrap_or(u64::MAX);
        let record = move || {
            let agent = &caller.agent;
            shared.host.called(Call { agent, tool: &tool, items: &items, outcome, ms, wrong: &wrong });
        };
        let _ = spawn_blocking(record).await;
    }

    /// What this agent is told as it connects: that of everybody, and its own.
    async fn beginning(&self, method: &'static str) -> Option<String> {
        let of_all = self.shared.options.instructions.clone();
        let Some(begins) = self.shared.begins.clone() else { return of_all };
        let began = Instant::now();
        let patience = self.shared.options.tool_time.min(BEGIN_TIME);
        let (result, outcome) = self.looked_up(patience, move |context| begins(context)).await;
        let own = match result {
            Ok(None) => return of_all,
            Ok(own) => own,
            Err(_) => None,
        };
        let wrong = if own.is_some() { "" } else { "The instructions could not be read." };
        self.called(Done { tool: method.into(), items: Vec::new(), outcome, began, wrong: wrong.into() }).await;
        let both: Vec<String> = of_all.into_iter().chain(own).collect();
        (!both.is_empty()).then(|| both.join("\n\n"))
    }

    /// Something that no tool was asked for, done as a tool would.
    async fn looked_up<R: Send + 'static>(
        &self,
        patience: Duration,
        work: impl FnOnce(&Context<T>) -> std::result::Result<R, String> + Send + 'static,
    ) -> (std::result::Result<R, String>, &'static str) {
        let context = Arc::new(Context {
            caller: self.caller.clone(),
            shared: self.shared.clone(),
            stopped: AtomicBool::new(false),
            items: Mutex::default(),
            kept: Arc::default(),
        });
        let (asks, running) = (context.clone(), self.shared.running.clone());
        let work = async move {
            let permit = running.acquire_owned().await;
            spawn_blocking(move || {
                let _permit = permit;
                if asks.stopped() {
                    return Err(String::new());
                }
                work(&asks)
            })
            .await
        };
        let done = match timeout(patience, work).await {
            Ok(Ok(Ok(found))) => (Ok(found), "ok"),
            Ok(Ok(Err(text))) => (Err(text), "error"),
            Ok(Err(_)) => (Err("This could not be read.".to_owned()), "failed"),
            Err(_) => (Err("This took too long. Try again later.".to_owned()), "slow"),
        };
        context.stopped.store(true, Ordering::Relaxed);
        done
    }

    /// The skills, if there are any and this agent may read them.
    fn skills(&self) -> Option<&Skills<T>> {
        let may = |skills: &&Skills<T>| (skills.may)(&self.caller.agent, self.shared.host.now());
        self.shared.skills.as_ref().filter(may)
    }

    /// All skills, for this method; to be looked at as a tool would. Without the
    /// permission there is no such method, as `get_info` says.
    async fn packages(&self, method: &'static str) -> std::result::Result<Vec<Package>, ErrorData> {
        let Some(all) = self.skills().map(|skills| skills.all.clone()) else {
            return Err(ErrorData::new(mcp::ErrorCode::METHOD_NOT_FOUND, method, None));
        };
        let began = Instant::now();
        let (result, outcome) = self.looked_up(self.shared.options.tool_time, move |context| all(context)).await;
        let wrong = result.as_ref().err().map_or_else(String::new, |text| cause(outcome, text));
        self.called(Done { tool: method.into(), items: Vec::new(), outcome, began, wrong }).await;
        result.map_err(|text| ErrorData::internal_error(text, None))
    }

    async fn run(
        &self,
        tool: &Tool<T>,
        arguments: Map<String, Json>,
        gone: impl Future<Output = ()>,
    ) -> (std::result::Result<Answer, String>, Vec<String>, &'static str) {
        let mut arguments = Json::Object(arguments);
        let mut wrong = Vec::new();
        check(&tool.input_schema, &mut arguments, "the arguments", &mut wrong);
        let Json::Object(arguments) = arguments else { return (Err(String::new()), Vec::new(), "arguments") };
        if !wrong.is_empty() {
            return (Err(format!("Wrong arguments: {}.", wrong.join("; "))), Vec::new(), "arguments");
        }
        let arguments = Arc::new(arguments);
        let kept = Arc::default();
        let end = Instant::now() + self.shared.options.patience;
        tokio::pin!(gone);
        loop {
            let (result, items, outcome) = self.once(tool, arguments.clone(), &kept, gone.as_mut()).await;
            if !result.as_ref().is_ok_and(|answer| answer.again) || Instant::now() + AGAIN >= end {
                return (result, items, outcome);
            }
            tokio::select! {
                () = tokio::time::sleep(AGAIN) => {}
                () = gone.as_mut() => return (Err("Cancelled.".into()), items, "cancelled"),
            }
        }
    }

    async fn once(
        &self,
        tool: &Tool<T>,
        arguments: Arc<Map<String, Json>>,
        kept: &Arc<Mutex<Option<Json>>>,
        gone: impl Future<Output = ()>,
    ) -> (std::result::Result<Answer, String>, Vec<String>, &'static str) {
        let context = Arc::new(Context {
            caller: self.caller.clone(),
            shared: self.shared.clone(),
            stopped: AtomicBool::new(false),
            items: Mutex::default(),
            kept: kept.clone(),
        });
        let work = async {
            let permit = self.shared.running.clone().acquire_owned().await;
            let (run, context) = (tool.run.clone(), context.clone());
            spawn_blocking(move || {
                let _permit = permit;
                // It may have waited for a thread until nobody waited for it.
                if context.stopped() {
                    return Err(String::new());
                }
                run(&context, &arguments)
            })
            .await
        };
        let limit = self.shared.options.tool_time;
        let (result, outcome) = tokio::select! {
            done = timeout(limit, work) => match done {
                Ok(Ok(Ok(answer))) => (Ok(answer), "ok"),
                Ok(Ok(Err(text))) => (Err(text), "error"),
                Ok(Err(_)) => (Err("The tool failed.".into()), "failed"),
                Err(_) => {
                    let text = format!("This took longer than {} seconds. Ask for less, or try again later.", limit.as_secs());
                    (Err(text), "slow")
                }
            },
            () = gone => (Err("Cancelled.".into()), "cancelled"),
        };
        context.stopped.store(true, Ordering::Relaxed);
        let items = std::mem::take(&mut *lock(&context.items));
        (result, items, outcome)
    }
}

impl<T: Send + Sync + 'static> ServerHandler for Service<T> {
    fn get_info(&self) -> mcp::ServerConfig {
        let can = mcp::ServerCapabilities::builder().enable_tools();
        let can = match self.skills() {
            Some(_) => can.enable_resources().enable_skills().build(),
            None => can.build(),
        };
        let info = mcp::ServerConfig::new(can).with_server_info(self.server());
        match &self.shared.options.instructions {
            Some(instructions) => info.with_instructions(instructions),
            None => info,
        }
    }

    async fn initialize(
        &self,
        request: mcp::InitializeRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::InitializeResult, ErrorData> {
        let mut info = self.negotiate_initialize(&request)?;
        info.instructions = self.beginning("initialize").await;
        Ok(info)
    }

    /// It is each agent's own, and `rmcp` says so: private, and not to be kept.
    async fn discover(
        &self,
        _context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::DiscoverResult, ErrorData> {
        let versions = self.supported_protocol_versions().into_owned();
        let mut found = mcp::DiscoverResult::from_server_info(versions, self.get_info());
        found.instructions = self.beginning("server/discover").await;
        Ok(found)
    }

    /// `rmcp` compares headers with the schema, before a call. For a tool that
    /// this agent may not use there is none, as for one that does not exist.
    fn get_tool(&self, name: &str) -> Option<mcp::Tool> {
        let (_, shown) = self.shared.tools.iter().find(|(tool, _)| tool.name == name)?;
        self.may(name).then(|| shown.clone())
    }

    async fn list_tools(
        &self,
        request: Option<mcp::PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::ListToolsResult, ErrorData> {
        one_page(request)?;
        let tools =
            self.shared.tools.iter().filter(|(tool, _)| self.may(&tool.name)).map(|(_, shown)| shown.clone());
        let mut result = mcp::ListToolsResult::with_all_items(tools.collect());
        // The list is this agent's, and what the user changes counts at once.
        result.ttl_ms = Some(0);
        result.cache_scope = Some(mcp::CacheScope::Private);
        result.meta = Some(self.meta());
        Ok(result)
    }

    async fn call_tool(
        &self,
        request: mcp::CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::CallToolResponse, ErrorData> {
        let found = self.shared.tools.iter().map(|(tool, _)| tool).find(|tool| tool.name == request.name);
        let Some(tool) = found.filter(|tool| self.may(&tool.name)) else {
            // The records tell the two apart, the answer does not. A name that
            // is not ours could be anything, so it is not recorded.
            let (name, outcome) =
                found.map_or((String::new(), "unknown"), |tool| (tool.name.to_string(), "forbidden"));
            let (items, wrong) = (Vec::new(), String::new());
            self.called(Done { tool: name, items, outcome, began: Instant::now(), wrong }).await;
            return Err(ErrorData::invalid_params("Unknown tool", None));
        };
        let (gone, began) = (context.ct.cancelled(), Instant::now());
        let (result, items, outcome) = self.run(tool, request.arguments.unwrap_or_default(), gone).await;
        let wrong = result.as_ref().err().map_or_else(String::new, |text| cause(outcome, text));
        self.called(Done { tool: tool.name.to_string(), items, outcome, began, wrong }).await;
        let mut result = match result {
            Ok(answer) => {
                let pictures = answer.pictures.into_iter().map(|it| mcp::ContentBlock::image(it.base64, it.mime));
                let content = std::iter::once(mcp::ContentBlock::text(answer.text)).chain(pictures);
                let mut result = mcp::CallToolResult::success(content.collect());
                result.structured_content = answer.data;
                result
            }
            Err(text) => mcp::CallToolResult::error(vec![mcp::ContentBlock::text(text)]),
        };
        result.meta = Some(self.meta());
        Ok(result.into())
    }

    async fn list_resources(
        &self,
        request: Option<mcp::PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::ListResourcesResult, ErrorData> {
        let packages = self.packages("resources/list").await?;
        one_page(request)?;
        let files = packages.iter().flat_map(|it| it.files.iter().map(move |file| it.resource(file)));
        let mut result = mcp::ListResourcesResult::with_all_items(files.collect());
        result.ttl_ms = Some(0);
        result.cache_scope = Some(mcp::CacheScope::Private);
        result.meta = Some(self.meta());
        Ok(result)
    }

    async fn read_resource(
        &self,
        request: mcp::ReadResourceRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::ReadResourceResponse, ErrorData> {
        let packages = self.packages("resources/read").await?;
        let mut files = packages.iter().flat_map(|it| it.files.iter().map(move |file| (it, file)));
        let found = files.find(|(it, (path, _))| it.uri(path) == request.uri);
        let Some((_, (path, text))) = found else {
            return Err(ErrorData::resource_not_found("Unknown resource", None));
        };
        let contents = mcp::ResourceContents::text(text, &request.uri).with_mime_type(mime(path));
        let mut result =
            mcp::ReadResourceResult::new(vec![contents]).with_ttl_ms(0).with_cache_scope(mcp::CacheScope::Private);
        result.meta = Some(self.meta());
        Ok(result.into())
    }

    async fn list_skills(
        &self,
        request: Option<mcp::PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::ListSkillsResult, ErrorData> {
        let packages = self.packages("skills/list").await?;
        one_page(request)?;
        let mut result = mcp::ListSkillsResult::with_all_items(packages.iter().map(Package::entry).collect());
        result.ttl_ms = Some(0);
        result.cache_scope = Some(mcp::CacheScope::Private);
        result.meta = Some(self.meta());
        Ok(result)
    }

    async fn get_skill(
        &self,
        request: mcp::GetSkillRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::GetSkillResult, ErrorData> {
        let packages = self.packages("skills/get").await?;
        let found = packages.iter().find(|it| it.uri(mcp::SKILL_MD) == request.uri);
        let skill = found.ok_or_else(|| ErrorData::invalid_params("Unknown skill", None))?.entry();
        Ok(mcp::GetSkillResult::new(skill)
            .with_ttl_ms(0)
            .with_cache_scope(mcp::CacheScope::Private)
            .with_meta(self.meta()))
    }

    /// Everything `rmcp` could not read as a request it knows, so also those
    /// that it knows with parameters of another shape.
    async fn on_custom_request(
        &self,
        request: mcp::CustomRequest,
        _context: RequestContext<RoleServer>,
    ) -> std::result::Result<mcp::CustomResult, ErrorData> {
        Err(match request.method.as_str() {
            "initialize" | "ping" | "server/discover" | "tools/call" | "tools/list" => {
                ErrorData::invalid_params("The parameters do not have the right shape", None)
            }
            "resources/list" | "resources/read" | "skills/list" | "skills/get" if self.skills().is_some() => {
                ErrorData::invalid_params("The parameters do not have the right shape", None)
            }
            _ => ErrorData::new(mcp::ErrorCode::METHOD_NOT_FOUND, "Method not found", None),
        })
    }
}

/// Every list is on its first page, so nobody got a cursor from us.
fn one_page(request: Option<mcp::PaginatedRequestParams>) -> std::result::Result<(), ErrorData> {
    match request.and_then(|request| request.cursor) {
        Some(_) => Err(ErrorData::invalid_params("Unknown cursor", None)),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(list: &[(&'static str, &str)]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for (name, value) in list {
            headers.append(*name, HeaderValue::from_str(value).unwrap());
        }
        headers
    }

    #[test]
    fn origins_are_compared_whole() {
        assert_eq!(origin("https://Example.com"), origin("https://example.com:443"));
        assert_eq!(origin("https://example.com/"), origin("https://example.com"));
        assert_ne!(origin("http://example.com"), origin("https://example.com"));
        assert_ne!(origin("https://example.com:8443"), origin("https://example.com"));
        assert_eq!(origin("http://[::1]").as_deref(), Some("http://[::1]:80"));
        assert_eq!(origin("http://[::1]:5173").as_deref(), Some("http://[::1]:5173"));
        for bad in ["", "example.com", "https://", "https://a.example/x", "https://a@b.example", "://x", "a, b"] {
            assert_eq!(origin(bad), None, "{bad}");
        }
    }

    #[test]
    fn hosts_are_compared_by_name_and_port() {
        let listed = ["example.com".to_string(), "other.example:8443".to_string()];
        let ask = |host: &str| host_listed(&headers(&[("host", host)]), None, &listed);
        assert!(ask("example.com") && ask("EXAMPLE.com:1234") && ask("other.example:8443"));
        for bad in
            ["other.example", "other.example:443", "evil.example", "example.com.evil.example", "", "x@example.com"]
        {
            assert!(!ask(bad), "{bad}");
        }
        assert!(!host_listed(&headers(&[("host", "example.com"), ("host", "example.com")]), None, &listed));
        assert!(!host_listed(&HeaderMap::new(), None, &listed));
        assert!(host_listed(&HeaderMap::new(), Some("example.com"), &listed), "HTTP/2");
    }

    #[test]
    fn the_address_behind_proxies() {
        let peer = Some("10.0.0.1".parse().unwrap());
        let at = |sent: &[(&'static str, &str)], proxies| {
            address(&headers(sent), peer, proxies).map(|ip| ip.to_string())
        };
        let sent = [("x-forwarded-for", "1.1.1.1, 2.2.2.2"), ("x-forwarded-for", "3.3.3.3")];
        assert_eq!(at(&sent, 0).as_deref(), Some("10.0.0.1"), "not believed");
        assert_eq!(at(&sent, 1).as_deref(), Some("3.3.3.3"));
        assert_eq!(at(&sent, 2).as_deref(), Some("2.2.2.2"));
        assert_eq!(at(&sent, 4), None, "fewer than there should be");
        assert_eq!(at(&[], 1), None, "not through the proxy: not the address of whoever that is");
        assert_eq!(at(&[("x-forwarded-for", "1.1.1.1, unknown")], 1), None);
        assert_eq!(at(&[("x-forwarded-for", "[2001:db8::1]:443")], 1).as_deref(), Some("2001:db8::1"));
        assert_eq!(at(&[("x-forwarded-for", "::ffff:4.4.4.4")], 1).as_deref(), Some("4.4.4.4"));
        assert_eq!(address(&HeaderMap::new(), None, 0), None);
    }

    fn mistakes(schema: &Json, mut value: Json) -> Vec<String> {
        let mut wrong = Vec::new();
        check(schema, &mut value, "the arguments", &mut wrong);
        wrong
    }

    #[test]
    fn arguments_are_held_to_the_schema() {
        let schema = json!({
            "type": "object",
            "properties": {
                "id": { "type": "string", "minLength": 1, "maxLength": 3 },
                "limit": { "type": "integer", "minimum": 1, "maximum": 50 },
                "sort": { "enum": ["new", "old"] },
                "tags": { "type": "array", "items": { "type": "string" }, "maxItems": 2 },
                "either": { "type": ["string", "null"] },
            },
            "required": ["id"],
            "additionalProperties": false,
        });
        assert_eq!(declared(&schema), Ok(()));
        let good = json!({ "id": "笔记本", "limit": 50, "sort": "new", "tags": ["a", "b"], "either": null });
        assert!(mistakes(&schema, good).is_empty());
        for (value, text) in [
            (json!({}), "`id` is missing"),
            (json!({ "id": 1 }), "`id` has to be of type string"),
            (json!({ "id": "" }), "`id` has to be at least 1 characters"),
            (json!({ "id": "a", "limit": 51 }), "`limit` has to be at most 50"),
            (json!({ "id": "a", "limit": 1.5 }), "`limit` has to be of type integer"),
            (json!({ "id": "a", "limit": 1e300 }), "`limit` has to be of type integer"),
            (json!({ "id": "a", "sort": "SECRET" }), "`sort` has to be one of \"new\", \"old\""),
            (json!({ "id": "a", "tags": ["a", 2] }), "item 1 of `tags` has to be of type string"),
            (json!({ "id": "a", "tags": ["a", "b", "c"] }), "`tags` has to be at most 2 items"),
            (json!({ "id": "a", "either": 1 }), "`either` has to be of type string or null"),
            (
                json!({ "id": "a", "SECRET": 1 }),
                "the arguments can only have `either`, `id`, `limit`, `sort`, `tags`",
            ),
        ] {
            assert_eq!(mistakes(&schema, value), [text]);
        }
        assert_eq!(mistakes(&json!({ "items": { "type": "null" } }), json!(vec![1; 1000])).len(), MAX_WRONG);
    }

    #[test]
    fn whole_numbers_arrive_as_integers() {
        let mut value = json!({ "limit": 5.0 });
        check(&json!({ "properties": { "limit": { "type": "integer" } } }), &mut value, "", &mut Vec::new());
        assert_eq!(value["limit"].as_i64(), Some(5));
    }

    #[test]
    fn schemas_that_cannot_be_checked_are_refused() {
        for schema in [
            json!(true),
            json!({ "pattern": "^a$" }),
            json!({ "type": "text" }),
            json!({ "type": [] }),
            json!({ "properties": { "a": { "$ref": "https://example.com/a" } } }),
            json!({ "items": { "oneOf": [] } }),
            json!({ "additionalProperties": { "type": "string" } }),
            json!({ "maxLength": -1 }),
        ] {
            assert!(declared(&schema).is_err(), "{schema}");
        }
    }

    #[test]
    fn what_went_wrong_without_what_it_was_about() {
        let kind = |text: &str| cause("error", text);
        assert_eq!(kind("There is no `SECRET` here."), "There is no … here");
        assert_eq!(
            kind("The version “SECRET” says the same as is there already."),
            "The version … says the same as is there already"
        );
        assert_eq!(kind("There is no such skill. There are: SECRET."), "There is no such skill");
        assert_eq!(kind("It has a name already: SECRET"), "It has a name already");
        assert_eq!(
            kind("Files from the web cannot be added (https://SECRET.example/x). Add it."),
            "Files from the web cannot be added"
        );
        assert_eq!(kind("There is no block a1b2c3d4e5 here."), "There is no block … here");
        assert_eq!(kind("Never closed: `SECRET"), "Never closed");
        assert_eq!(kind("Never closed `SECRET"), "Never closed");
        assert_eq!(kind(&"long ".repeat(100)).chars().count(), MAX_CAUSE);
        assert_eq!(cause("arguments", "Wrong arguments: `id` is missing."), "Wrong arguments: `id` is missing.");
    }

    #[test]
    fn a_minute_moves_on() {
        let gate = PerMinute::new(2);
        let agent = |id: &str| Agent {
            id: id.into(),
            name: String::new(),
            place: String::new(),
            wrapped: Vec::new(),
            grant: Default::default(),
        };
        let (a, b) = (agent("a"), agent("b"));
        assert_eq!(gate.left(&a, 0), Some(2));
        assert_eq!(gate.allowed(&a, None, 0), Ok(()));
        assert_eq!(gate.allowed(&a, None, 30_000), Ok(()));
        assert_eq!(gate.allowed(&a, None, 30_001), Err(Refusal::TooMany { seconds: 30 }));
        assert_eq!(gate.allowed(&b, None, 30_001), Ok(()), "agents do not share");
        assert_eq!(gate.allowed(&a, None, 60_000), Ok(()), "the first one is a minute ago");
        assert_eq!(gate.allowed(&a, None, 60_001), Err(Refusal::TooMany { seconds: 30 }));
        assert_eq!(gate.allowed(&a, None, 5), Ok(()), "the clock was set back");
        assert_eq!(PerMinute::new(0).allowed(&a, None, 0), Err(Refusal::TooMany { seconds: 60 }));
    }

    #[test]
    fn a_challenge_is_always_a_header() {
        let options = |name: &str, place: Option<&str>| Options {
            name: name.into(),
            resource_metadata: place.map(Into::into),
            ..Options::default()
        };
        assert_eq!(challenge(&options("a\"b", None), ""), "Bearer realm=\"a\\\"b\"");
        assert_eq!(challenge(&options("鱼", None), ""), "Bearer realm=\"mcp\"");
        assert_eq!(
            challenge(&options("a", Some("https://a.example/x")), ", error=\"invalid_token\""),
            "Bearer realm=\"a\", error=\"invalid_token\", resource_metadata=\"https://a.example/x\""
        );
    }
}
