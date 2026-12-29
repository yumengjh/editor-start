//! What is kept for all documents: instructions, memories and skills. Who may
//! hear of it and write it, and what of it nobody but the user decides.

mod common;

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use common::{list, text, Fixture, ME};
use rmcp::model::{CallToolRequestParams, ClientConfig, GetSkillRequestParams, ReadResourceRequestParams};
use rmcp::service::RunningService;
use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
use rmcp::transport::StreamableHttpClientTransport;
use rmcp::{RoleClient, ServiceExt};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use yueditor_mcp::context::LIBRARY;
use yueditor_mcp::host::{Agent, Call, Host, Info, Kind};
use yueditor_mcp::library::{Item, Library};
use yueditor_mcp::policy::{Grant, Preset};
use yueditor_mcp::script::Script;
use yueditor_mcp::tools::{endpoint, Names};
use yueditor_mcp::vault::ContentKeys;
use yueditor_mcp::view::Source;
use yueditor_mcp::write::{Keep, NewItem, Writer};
use yueditor_server::storage::SqliteStore;
use yueditor_server::{Action, Error, ErrorCode, Policy, Result, ServerCore};

const NAMES: Names =
    Names { document: "note", documents: "notes", folder: None, todos: None, stickers: false };
/// 2027-01-15T08:00:00Z
const NOW: i64 = 1_800_000_000_000;
/// 2026-09-21
const BEFORE: i64 = 1_790_000_000_000;
const TOOLS: [&str; 8] = [
    "get_context",
    "search_memory",
    "use_skill",
    "read_skill_file",
    "remember",
    "forget",
    "edit_instructions",
    "save_skill",
];

struct Anyone;

impl yueditor_server::Host for Anyone {
    type Ctx = ();

    fn authorize(&self, (): &(), _: &str, _: Action) -> bool {
        true
    }

    fn policy(&self, _: &str) -> Policy {
        let mut policy = Policy::default();
        policy.limits.max_block_bytes = 32 << 20;
        policy
    }
}

type Files = Arc<Mutex<BTreeMap<String, Vec<u8>>>>;
/// Runs once, right before the next push of an agent.
type First = Mutex<Option<Box<dyn FnOnce() + Send>>>;

struct Disk {
    core: ServerCore<SqliteStore, Anyone>,
    files: Files,
    first: First,
}

impl Keep for Disk {
    fn push(&self, place: &str, doc: &str, body: &str) -> Result<String> {
        let first = self.first.lock().unwrap().take();
        if let Some(first) = first {
            first();
        }
        self.core.push(&(), &format!("{place}{doc}"), body)
    }

    fn put(&self, _: &str, name: &str, bytes: &[u8]) -> Result<()> {
        self.files.lock().unwrap().insert(name.into(), bytes.into());
        Ok(())
    }
}

struct App {
    grant: Mutex<String>,
    /// What was recorded: the tool, how it ended, and what was wrong.
    calls: Mutex<Vec<(String, String, String)>>,
    agent: Mutex<&'static str>,
    wrapped: Vec<u8>,
}

impl Host for App {
    fn agent(&self, _: &[u8; 32]) -> Result<Option<Agent>> {
        let id = *self.agent.lock().unwrap();
        Ok(Some(Agent {
            id: id.into(),
            name: format!("Agent {id}"),
            place: ME.into(),
            wrapped: self.wrapped.clone(),
            grant: Grant::parse(&self.grant.lock().unwrap()).unwrap(),
        }))
    }

    fn kind(&self, item: &Item) -> Kind {
        match item.kind.as_str() {
            "note" => Kind::Document(Info::default()),
            _ => Kind::Other,
        }
    }

    fn called(&self, call: Call<'_>) {
        assert!(call.ms < 60_000);
        let said = (call.tool.to_owned(), call.outcome.to_owned(), call.wrong.to_owned());
        self.calls.lock().unwrap().push(said);
    }

    fn now(&self) -> i64 {
        NOW
    }
}

struct Server {
    app: Arc<App>,
    disk: Arc<Disk>,
    keys: Arc<ContentKeys>,
    path: PathBuf,
    client: RunningService<RoleClient, ClientConfig>,
    config: StreamableHttpClientTransportConfig,
}

async fn connect(config: &StreamableHttpClientTransportConfig) -> RunningService<RoleClient, ClientConfig> {
    ClientConfig::default().serve(StreamableHttpClientTransport::from_config(config.clone())).await.unwrap()
}

impl Drop for Server {
    fn drop(&mut self) {
        for more in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{more}", self.path.display()));
        }
    }
}

static COUNT: AtomicU32 = AtomicU32::new(0);

impl Server {
    async fn new(grant: Value) -> Self {
        let fixture = Fixture::new();
        let number = COUNT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("yueditor-mcp-context-{}-{number}.db", std::process::id()));
        let store = fixture.fill(SqliteStore::open(&path).unwrap());
        let files: Files = Arc::new(Mutex::new(fixture.files.clone()));
        let disk =
            Arc::new(Disk { core: ServerCore::new(store, Anyone), files: files.clone(), first: Mutex::default() });
        let app = Arc::new(App {
            grant: Mutex::new(grant.to_string()),
            calls: Mutex::default(),
            agent: Mutex::new("a1"),
            wrapped: common::bytes(&fixture.json["wrapped"]),
        });
        let source = Source {
            store: Arc::new(SqliteStore::open(&path).unwrap()),
            fetch: Arc::new(move |_, name| {
                let found = files.lock().unwrap().get(name).cloned();
                found.ok_or_else(|| Error::new(ErrorCode::NotFound, "No such file"))
            }),
            script: Arc::new(Script::with_threads(1, None).unwrap()),
            keep: Some(disk.clone()),
            ledger: Arc::default(),
        };
        let (endpoint, _) = endpoint(app.clone(), source, NAMES).unwrap();
        let router = axum::Router::new().nest("/mcp", endpoint.router());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
        });
        let key = text(&fixture.json["agent"]);
        let config = StreamableHttpClientTransportConfig::with_uri(format!("http://{at}/mcp")).auth_header(key);
        let client = connect(&config).await;
        Self { app, disk, keys: Arc::new(fixture.keys()), path, client, config }
    }

    /// What one hears that connects now.
    async fn begins(&self) -> String {
        let client = connect(&self.config).await;
        let info = client.peer_info().unwrap().instructions.clone();
        client.cancel().await.unwrap();
        info.unwrap_or_default()
    }

    /// The records since this was last asked.
    fn calls(&self) -> Vec<(String, String, String)> {
        std::mem::take(&mut *self.app.calls.lock().unwrap())
    }

    async fn call(&self, tool: &'static str, args: Value) -> (bool, Value) {
        let args = args.as_object().cloned().unwrap();
        let result = self.client.call_tool(CallToolRequestParams::new(tool).with_arguments(args)).await.unwrap();
        let whole = serde_json::to_value(&result).unwrap();
        (result.is_error == Some(false), result.structured_content.unwrap_or(whole["content"][0]["text"].clone()))
    }

    async fn ok(&self, tool: &'static str, args: Value) -> Value {
        let (ok, said) = self.call(tool, args).await;
        assert!(ok, "{tool}: {said}");
        said
    }

    /// It has to say this.
    async fn refuses(&self, tool: &'static str, args: Value, why: &str) {
        let (ok, said) = self.call(tool, args).await;
        assert!(!ok && text(&said).contains(why), "{tool}: {said}");
    }

    /// Those of the tools here that are in the list.
    async fn tools(&self) -> Vec<&'static str> {
        let tools = self.client.list_all_tools().await.unwrap();
        TOOLS.into_iter().filter(|name| tools.iter().any(|tool| tool.name == *name)).collect()
    }

    fn grant(&self, grant: Value) {
        *self.app.grant.lock().unwrap() = grant.to_string();
    }

    fn agent(&self, id: &'static str) {
        *self.app.agent.lock().unwrap() = id;
    }

    /* As a device sees and writes it. */

    fn put(&self, records: &[(&str, &str, Value)]) {
        put(&self.disk, &self.keys, records);
    }

    fn items(&self) -> Vec<Item> {
        device(&self.disk, &self.keys, |library| library.index().unwrap().items)
    }

    fn item(&self, id: &str) -> Item {
        self.items().into_iter().find(|item| item.id == id).unwrap()
    }

    /// The ids and values of a kind.
    fn all(&self, kind: &str) -> Vec<(String, Value)> {
        let of = self.items().into_iter().filter(|item| item.kind == kind);
        of.map(|item| (item.id, item.props["value"].clone())).collect()
    }
}

/// With the library of these records.
fn device<T>(disk: &Disk, keys: &ContentKeys, work: impl FnOnce(Library<'_>) -> T) -> T {
    let fetch = |name: &str| {
        let found = disk.files.lock().unwrap().get(name).cloned();
        found.ok_or_else(|| Error::new(ErrorCode::NotFound, "No such file"))
    };
    work(Library::new(disk.core.storage(), ME, keys, &fetch).named(LIBRARY))
}

fn put(disk: &Disk, keys: &ContentKeys, records: &[(&str, &str, Value)]) {
    let item = |(kind, id, value): &(&str, &str, Value)| {
        let props = json!({ "value": value, "updatedAt": BEFORE }).as_object().cloned().unwrap();
        Item { id: format!("{kind}:{id}"), kind: (*kind).into(), props, doc: None }
    };
    let items: Vec<Item> = records.iter().map(item).collect();
    device(disk, keys, |library| {
        let index = library.index().unwrap();
        let new: Vec<_> = items.iter().map(|item| NewItem { item, cursor: None, marks: &[] }).collect();
        Writer { library, keep: disk }.items(&index, &new).unwrap().unwrap();
    });
}

/// A key with these rules.
fn key(preset: Preset, rules: Value) -> Value {
    json!({ "preset": preset.as_str(), "rules": rules, "limits": { "perMinute": 600 } })
}

/// A new one, with what the library says it should get.
fn new_key(preset: Preset) -> Value {
    key(preset, preset.context_rule().into_iter().collect())
}

fn texts(memories: &Value) -> Vec<&str> {
    list(memories).iter().map(|it| text(&it["text"])).collect()
}

fn user(words: &str) -> Value {
    json!({ "text": words, "kind": "user" })
}

#[tokio::test]
async fn only_a_rule_that_names_it() {
    let server = Server::new(key(Preset::Free, json!([]))).await;
    let can = serde_json::to_value(&server.client.peer_info().unwrap().capabilities).unwrap();
    assert_eq!(can, json!({ "tools": {} }), "nothing new for a key that was there");
    server.put(&[("guide", "agents", json!("短一点")), ("memory", "m1", json!({ "text": "住在上海" }))]);

    // A key from before, whatever it may do.
    for preset in [Preset::Read, Preset::Ask, Preset::Free] {
        for rules in [
            json!([]),
            json!([{ "set": { "*": "auto" } }]),
            json!([{ "set": { "memory.write": "auto", "context.write": "auto" } }]),
            json!([{ "set": { "context.read": "review", "memory.write": "auto" } }]),
            json!([{ "in": { "items": ["n1"] }, "set": { "context.read": "auto" } }]),
            json!([{ "set": { "context.read": "auto" }, "until": "2027-01-01" }]),
        ] {
            server.grant(key(preset, rules.clone()));
            assert!(server.tools().await.is_empty(), "{rules}");
        }
        assert_eq!(server.ok("get_status", json!({})).await.get("context"), None);
        assert!(server.client.list_all_resources().await.is_err());
        for name in TOOLS {
            assert!(server.client.call_tool(CallToolRequestParams::new(name)).await.is_err(), "{name}");
        }
    }

    assert_eq!(Preset::Read.context_rule(), None);
    for (preset, memory) in [(Preset::Ask, "ask"), (Preset::Free, "auto")] {
        // Which documents it sees has no say.
        for shown in [None, Some(json!({}))] {
            let mut grant = new_key(preset);
            if let Some(shown) = shown {
                grant["where"] = shown;
            }
            server.grant(grant);
            assert_eq!(server.tools().await, TOOLS);
            let may = json!({ "context.read": "auto", "memory.write": memory, "context.write": "review" });
            assert_eq!(server.ok("get_status", json!({})).await["context"], may);
            let told = server.ok("get_context", json!({})).await;
            assert_eq!((&told["may"], &told["instructions"]), (&may, &json!("短一点")));
        }
    }
    server.grant(key(Preset::Read, json!([{ "set": { "context.read": "auto" } }])));
    assert_eq!(server.tools().await, TOOLS[..4]);
    server.grant(key(Preset::Read, json!([{ "set": { "context.read": "auto", "context.write": "auto" } }])));
    let status = server.ok("get_status", json!({})).await;
    assert_eq!(status["context"]["context.write"], "review", "a person always sees it first");
}

#[tokio::test]
async fn what_is_told() {
    let server = Server::new(new_key(Preset::Free)).await;
    let nothing = server.ok("get_context", json!({})).await;
    assert_eq!((&nothing["instructions"], &nothing["memories"]), (&json!(""), &json!([])));
    assert_eq!(nothing["skills"], json!([]));

    let skill = |name: &str, auto: bool| json!({ "name": name, "description": "周报", "body": "写。", "files": [], "auto": auto });
    server.put(&[
        ("guide", "agents", json!("用中文。")),
        ("summary", "memory", json!("在上海做设计。")),
        ("memory", "old", json!({ "text": "住在上海", "since": BEFORE, "by": "me", "words": "我住浦东" })),
        ("memory", "used", json!({ "text": "喜欢短句", "since": 5, "used": NOW, "kind": "preference" })),
        ("memory", "over", json!({ "text": "过去了", "since": 1, "until": "2027-01-13" })),
        ("memory", "last", json!({ "text": "还有一天", "since": 4, "until": "2027-01-14" })),
        ("memory", "waits", json!({ "text": "别人的", "waits": true, "by": { "id": "a2", "name": "x" } })),
        (
            "memory",
            "here",
            json!({ "text": "只在这篇", "since": 3, "doc": "n1", "by": { "id": "a2", "name": "x" } }),
        ),
        ("memory", "there", json!({ "text": "在那篇", "since": 2, "doc": "n2" })),
        ("memory", "odd", json!({ "text": "没见过的", "since": "x", "kind": "what", "more": 1 })),
        // None of these is one.
        ("memory", "a", json!({ "text": 5 })),
        ("memory", "b", json!("text")),
        ("memory", "c", json!({ "text": "哪篇的", "doc": 5 })),
        ("memory", "d", json!(null)),
        ("skill", "report", skill("report", true)),
        ("skill", "by-hand", skill("by-hand", false)),
        ("skill", "other", skill("report", true)),
        ("skill", "Bad", skill("Bad", true)),
        ("skill", "half", json!({ "name": "half", "auto": true })),
        (
            "suggestion",
            "s1",
            json!({ "why": "别人提的", "what": "instructions", "new": "x", "by": { "id": "a2" } }),
        ),
        ("suggestion", "s2", json!([])),
        ("options", "options", json!({ "remembers": "x" })),
        ("later", "x", json!({ "y": 1 })),
    ]);
    let mut grant = new_key(Preset::Free);
    grant["where"] = json!({ "items": ["n1"] });
    server.grant(grant);
    let told = server.ok("get_context", json!({})).await;
    assert_eq!(texts(&told["memories"]), ["喜欢短句", "住在上海", "还有一天", "只在这篇", "没见过的"]);
    assert_eq!(
        told["memories"][1],
        json!({ "id": "old", "text": "住在上海", "kind": "user", "since": "2026-09-21", "by": "the user" })
    );
    assert_eq!(told["memories"][3]["document"], "n1");
    assert_eq!(told["skills"], json!([{ "name": "report", "description": "周报" }]));
    assert_eq!((told.get("waiting"), told.get("more"), told.get("summary")), (None, None, None));

    let search = |args: Value| server.ok("search_memory", args);
    assert_eq!(texts(&search(json!({ "query": "浦东 上海" })).await["memories"]), ["住在上海"]);
    assert_eq!(texts(&search(json!({ "kind": "preference" })).await["memories"]), ["喜欢短句"]);
    assert_eq!(texts(&search(json!({ "document": "n1" })).await["memories"]), ["只在这篇"]);
    let first = search(json!({ "limit": 1 })).await;
    assert_eq!((list(&first["memories"]).len(), &first["total"]), (1, &json!(5)));
    server.refuses("search_memory", json!({ "document": "n2" }), "nothing with this id").await;

    // What it may not know of is as if it were not there.
    for id in ["there", "waits", "over", "a", "nobody"] {
        server.refuses("forget", json!({ "ids": [id] }), "There is no such memory").await;
        let new = json!({ "text": "x", "kind": "user", "replaces": id });
        server.refuses("remember", new, "There is no such memory").await;
    }
    server.refuses("forget", json!({ "ids": ["used", "nobody"] }), "Nothing was removed").await;
    assert_eq!(server.all("memory").len(), 12);
}

#[tokio::test]
async fn too_many_to_tell() {
    let server = Server::new(new_key(Preset::Free)).await;
    let ids: Vec<String> = (0..20).map(|n| format!("m{n:02}")).collect();
    let long = |(n, id): (usize, &String)| json!({ "text": format!("{id}{}", "长".repeat(497)), "since": n });
    let mut records: Vec<_> =
        ids.iter().enumerate().map(|(n, id)| ("memory", id.as_str(), long((n, id)))).collect();
    records.push(("summary", "memory", json!("概括")));
    server.put(&records);
    let told = server.ok("get_context", json!({})).await;
    assert_eq!((list(&told["memories"]).len(), &told["more"], &told["summary"]), (16, &json!(4), &json!("概括")));
    assert_eq!(told["memories"][0]["id"], "m19");
}

#[tokio::test]
async fn remembers_at_once() {
    let server = Server::new(new_key(Preset::Free)).await;
    let new = json!({ "text": " 对花生过敏 ", "kind": "user", "words": "我不能吃花生", "document": "n1" });
    let done = server.ok("remember", new.clone()).await;
    assert_eq!(done["status"], "applied");
    let id = text(&done["id"]);
    let item = server.item(&format!("memory:{id}"));
    let expected = json!({
        "text": "对花生过敏", "kind": "user", "words": "我不能吃花生", "doc": "n1", "since": NOW,
        "by": { "id": "a1", "name": "Agent a1" },
    });
    assert_eq!((&item.props["value"], &item.props["updatedAt"]), (&expected, &json!(NOW)));
    assert_eq!((item.kind.as_str(), item.doc.as_ref()), ("memory", None));

    let again = server.ok("remember", new).await;
    assert!(again["id"] == done["id"] && text(&again["note"]).contains("already"), "{again}");
    assert_eq!(server.all("memory").len(), 1);

    // In its place, for the same document, and later than a clock that is ahead.
    let mut ahead = item.clone();
    ahead.props.insert("updatedAt".into(), json!(NOW + 5000));
    ahead.props["value"]["later"] = json!([1]);
    device(&server.disk, &server.keys, |library| {
        let index = library.index().unwrap();
        let new = [NewItem { item: &ahead, cursor: None, marks: &[] }];
        Writer { library, keep: &*server.disk }.items(&index, &new).unwrap().unwrap();
    });
    let changed = json!({ "text": "对坚果过敏", "kind": "user", "replaces": id });
    assert_eq!(server.ok("remember", changed).await, json!({ "status": "applied", "id": id }));
    let item = server.item(&format!("memory:{id}"));
    let expected = json!({
        "text": "对坚果过敏", "kind": "user", "doc": "n1", "since": NOW, "later": [1],
        "by": { "id": "a1", "name": "Agent a1" },
    });
    assert_eq!((&item.props["value"], &item.props["updatedAt"]), (&expected, &json!(NOW + 5001)));

    assert_eq!(server.ok("forget", json!({ "ids": [id, id] })).await["status"], "applied");
    assert!(server.all("memory").is_empty());
}

#[tokio::test]
async fn what_is_not_remembered() {
    let server = Server::new(new_key(Preset::Free)).await;
    let refuses = |new: Value, why: &'static str| server.refuses("remember", new, why);
    refuses(user("  "), "empty").await;
    refuses(user(&"😀".repeat(300)), "500 characters").await;
    refuses(user("密码：hunter2"), "password").await;
    refuses(json!({ "text": "x", "kind": "user", "words": "my token is abcd1234" }), "password").await;
    refuses(json!({ "text": "x", "kind": "user", "until": "tomorrow" }), "2027-01-04").await;
    refuses(json!({ "text": "x", "kind": "user", "until": "2027-02-30" }), "2027-01-04").await;
    refuses(json!({ "text": "x", "kind": "user", "until": "2027-01-13" }), "over already").await;
    refuses(json!({ "text": "x", "kind": "user", "document": "nobody" }), "nothing with this id").await;
    refuses(json!({ "text": "x", "kind": "what" }), "Wrong arguments").await;
    assert!(server.all("memory").is_empty());

    let ids: Vec<String> = (0..200).map(|n| format!("m{n}")).collect();
    let records: Vec<_> = ids.iter().map(|id| ("memory", id.as_str(), json!({ "text": id }))).collect();
    server.put(&records);
    refuses(user("再多一条"), "memory is full").await;
    // One that takes the place of another still fits.
    server.ok("remember", json!({ "text": "换一条", "kind": "user", "replaces": "m7" })).await;
    assert_eq!(server.all("memory").len(), 200);

    server.put(&[("options", "options", json!({ "remembers": false }))]);
    let told = server.ok("get_context", json!({})).await;
    assert!(told.get("memories").is_none() && text(&told["memory"]).starts_with("off"), "{told}");
    refuses(user("x"), "turned memory off").await;
    server.refuses("search_memory", json!({}), "turned memory off").await;
    server.refuses("forget", json!({ "ids": ["m1"] }), "turned memory off").await;
}

#[tokio::test]
async fn what_the_user_wrote_stays() {
    let server = Server::new(new_key(Preset::Free)).await;
    let mine = json!({ "text": "住在上海", "by": "me" });
    server.put(&[("memory", "mine", mine.clone()), ("memory", "odd", json!({ "text": "x", "by": 5 }))]);
    server.refuses("forget", json!({ "ids": ["mine"] }), "only they can remove it").await;
    server.refuses("forget", json!({ "ids": ["odd"] }), "only they can remove it").await;
    let new = json!({ "text": "住在北京", "kind": "user", "replaces": "mine" });
    let done = server.ok("remember", new).await;
    assert_eq!(done["status"], "pending", "{done}");
    assert_eq!(server.item("memory:mine").props["value"], mine);
    let new = &server.item(&format!("memory:{}", text(&done["id"]))).props["value"];
    assert_eq!((&new["waits"], &new["replaces"]), (&json!(true), &json!("mine")));
}

#[tokio::test]
async fn what_waits_is_between_the_agent_and_the_user() {
    let server = Server::new(new_key(Preset::Ask)).await;
    server.put(&[("memory", "there", json!({ "text": "住在上海" }))]);
    let done = server.ok("remember", user("养了一只猫")).await;
    assert!(done["status"] == "pending" && text(&done["note"]).contains("agrees"), "{done}");
    let id = text(&done["id"]);
    assert!(
        device(&server.disk, &server.keys, |library| library.named("requests").index().unwrap().items).is_empty()
    );
    let told = server.ok("get_context", json!({})).await;
    assert_eq!((texts(&told["memories"]), texts(&told["waiting"])), (vec!["住在上海"], vec!["养了一只猫"]));
    assert_eq!(told["waiting"][0]["what"], "memory");
    assert!(text(&server.ok("remember", user("养了一只猫")).await["note"]).contains("not agreed"));

    // Another agent hears nothing of it, also not by trying.
    server.agent("a2");
    assert_eq!(server.ok("search_memory", json!({})).await["total"], 1);
    assert_eq!(server.ok("get_context", json!({})).await.get("waiting"), None);
    server.refuses("forget", json!({ "ids": [id] }), "There is no such memory").await;
    server.refuses("remember", json!({ "text": "x", "kind": "user", "replaces": id }), "no such memory").await;

    // Its own it may change and take back. All else is asked for, or told.
    server.agent("a1");
    let two = server.ok("remember", json!({ "text": "养了两只猫", "kind": "user", "replaces": id })).await;
    assert_eq!((&two["status"], &two["id"]), (&json!("pending"), &json!(id)));
    server.refuses("forget", json!({ "ids": [id, "there"] }), "Tell the user which one").await;
    assert_eq!(server.all("memory").len(), 2);
    let other = json!({ "text": "住在北京", "kind": "user", "replaces": "there" });
    let other = server.ok("remember", other).await;
    let value = &server.item(&format!("memory:{}", text(&other["id"]))).props["value"];
    assert_eq!((&value["waits"], &value["replaces"]), (&json!(true), &json!("there")));
    server.ok("forget", json!({ "ids": [id, other["id"]] })).await;
    assert_eq!(server.all("memory"), [("memory:there".to_owned(), json!({ "text": "住在上海" }))]);
}

#[tokio::test]
async fn how_much_waits_and_is_written() {
    let mut grant = new_key(Preset::Ask);
    grant["limits"]["pending"] = json!(3);
    let server = Server::new(grant.clone()).await;
    server.ok("remember", user("一")).await;
    server.ok("edit_instructions", json!({ "new": "二", "why": "x" })).await;
    server.ok("ask_user", json!({ "question": "三？" })).await;
    server.refuses("remember", user("四"), "wait for the user").await;
    server.refuses("edit_instructions", json!({ "new": "四", "why": "x" }), "wait for the user").await;
    server.refuses("ask_user", json!({ "question": "四？" }), "wait for the user").await;
    // Those of another agent are not counted.
    server.agent("a2");
    server.ok("remember", user("四")).await;

    server.agent("a3");
    grant["limits"]["writesPerDay"] = json!(1);
    server.grant(grant);
    server.ok("remember", user("五")).await;
    server.refuses("remember", user("六"), "times a day").await;
}

#[tokio::test]
async fn a_device_was_first() {
    let server = Server::new(new_key(Preset::Free)).await;
    server.put(&[("memory", "m1", json!({ "text": "旧的" }))]);
    let (disk, keys) = (server.disk.clone(), server.keys.clone());
    let write = move || put(&disk, &keys, &[("memory", "m2", json!({ "text": "设备写的" }))]);
    *server.disk.first.lock().unwrap() = Some(Box::new(write));
    server.ok("remember", user("新的")).await;
    assert_eq!(server.all("memory").len(), 3);

    let (disk, keys) = (server.disk.clone(), server.keys.clone());
    let write = move || put(&disk, &keys, &[("memory", "m1", json!({ "text": "旧的", "by": "me" }))]);
    *server.disk.first.lock().unwrap() = Some(Box::new(write));
    server.refuses("forget", json!({ "ids": ["m1"] }), "only they can remove it").await;
    assert_eq!(server.all("memory").len(), 3);
}

#[tokio::test]
async fn instructions_are_only_suggested() {
    let server = Server::new(new_key(Preset::Free)).await;
    let guide = "用中文。\n要短。\n要短一点。";
    server.put(&[("guide", "agents", json!(guide))]);
    let refuses = |args: Value, why: &'static str| server.refuses("edit_instructions", args, why);
    refuses(json!({ "old": "英文", "new": "x", "why": "x" }), "copy them exactly").await;
    refuses(json!({ "old": "要短", "new": "x", "why": "x" }), "more than once").await;
    refuses(json!({ "old": "用中文。", "new": "用中文。", "why": "x" }), "changes nothing").await;
    refuses(json!({ "new": "长".repeat(20_000), "why": "x" }), "longer than 20000").await;
    assert!(server.all("suggestion").is_empty());

    let edit = json!({ "old": "用中文。", "new": "用英文。", "why": "读者换了" });
    let done = server.ok("edit_instructions", edit.clone()).await;
    assert_eq!(done["status"], "pending");
    assert_eq!(server.ok("edit_instructions", edit).await["suggestion"], done["suggestion"]);
    let value = json!({
        "what": "instructions", "old": "用中文。", "new": "用英文。", "why": "读者换了", "at": NOW,
        "by": { "id": "a1", "name": "Agent a1" },
    });
    assert_eq!(server.all("suggestion"), [(format!("suggestion:{}", text(&done["suggestion"])), value)]);
    let told = server.ok("get_context", json!({})).await;
    assert_eq!(told["instructions"], guide, "nothing is changed");
    assert_eq!(told["waiting"][0]["new"], "用英文。");
    // An empty one takes it away.
    server.ok("edit_instructions", json!({ "old": "\n要短一点。", "new": "", "why": "重复" })).await;
    assert_eq!(server.all("suggestion").len(), 2);
}

#[tokio::test]
async fn skills_are_used_and_suggested() {
    let server = Server::new(new_key(Preset::Free)).await;
    server.refuses("use_skill", json!({ "name": "report" }), "no other one").await;
    let long = "长".repeat(50_000);
    let files =
        json!([{ "path": "refs/a.md", "text": "例子" }, { "path": "big.txt", "text": "x".repeat(320_000) }]);
    let skill =
        json!({ "name": "report", "description": "周报", "body": long, "files": files, "auto": true, "more": 1 });
    let hidden = json!({ "name": "by-hand", "description": "x", "body": "手动", "files": [], "auto": false });
    server.put(&[("skill", "report", skill.clone()), ("skill", "by-hand", hidden)]);

    let used = server.ok("use_skill", json!({ "name": "report" })).await;
    assert_eq!(text(&used["instructions"]).chars().count(), 40_000);
    assert_eq!(used["files"], json!(["refs/a.md", "big.txt"]));
    let read = |path: &str, offset: usize| {
        server.ok("read_skill_file", json!({ "skill": "report", "path": path, "offset": offset }))
    };
    let rest = read("SKILL.md", 40_000).await;
    assert_eq!((text(&rest["text"]).chars().count(), rest.get("next")), (10_000, None));
    assert_eq!(read("./refs/a.md", 0).await["text"], "例子");
    assert_eq!(read("refs/a.md", 99).await["text"], "");
    assert_eq!(read("big.txt", 0).await["next"], 40_000);
    server.refuses("read_skill_file", json!({ "skill": "report", "path": "b" }), "refs/a.md").await;
    server.refuses("use_skill", json!({ "name": "nobody" }), "There are: report.").await;
    assert_eq!(server.ok("use_skill", json!({ "name": "by-hand" })).await["instructions"], "手动");

    let save =
        |name: &str, body: &str| json!({ "name": name, "description": "周报", "instructions": body, "why": "x" });
    for name in ["Report", "a--b", "-a", "a-", "a b", "周报"] {
        server.refuses("save_skill", save(name, "x"), "small letters").await;
    }
    // With the files it has.
    server.refuses("save_skill", save("report", &"长".repeat(30_000)), "too large").await;
    server.refuses("save_skill", save("by-hand", " "), "cannot be empty").await;
    let done = server.ok("save_skill", save("report", "先列要点。")).await;
    assert_eq!(done["status"], "pending");
    let value = json!({
        "what": "skill", "name": "report", "description": "周报", "instructions": "先列要点。", "why": "x", "at": NOW,
        "by": { "id": "a1", "name": "Agent a1" },
    });
    assert_eq!(server.all("suggestion")[0].1, value);
    assert_eq!(server.item("skill:report").props["value"], skill, "nothing is changed");
}

#[tokio::test]
async fn skills_as_resources() {
    let server = Server::new(new_key(Preset::Ask)).await;
    let can = serde_json::to_value(&server.client.peer_info().unwrap().capabilities).unwrap();
    assert_eq!(
        can,
        json!({ "tools": {}, "resources": {}, "extensions": { "io.modelcontextprotocol/skills": {} } })
    );
    assert!(server.client.list_all_skills().await.unwrap().is_empty());
    server.put(&[
        (
            "skill",
            "report",
            json!({
                "name": "report", "description": "Says \"hi\": 周报\n---", "license": "MIT", "metadata": { "by": "me", "n": 5 },
                "body": "# 写\n", "auto": true, "files": [
                    { "path": "refs/例 1.md", "text": "例子" },
                    { "path": "../out.md", "text": "x" },
                    { "path": "SKILL.md", "text": "x" },
                ],
            }),
        ),
        ("skill", "by-hand", json!({ "name": "by-hand", "description": "x", "body": "x", "files": [], "auto": false })),
    ]);
    let (main, file) = ("skill://report/SKILL.md", "skill://report/refs/%E4%BE%8B%201.md");
    let resources = server.client.list_all_resources().await.unwrap();
    assert_eq!(resources.iter().map(|it| it.uri.as_str()).collect::<Vec<_>>(), [main, file]);
    assert_eq!((resources[0].name.as_str(), resources[0].mime_type.as_deref()), ("report", Some("text/markdown")));

    let mut whole = Vec::new();
    for uri in [main, file] {
        let read = server.client.read_resource(ReadResourceRequestParams::new(uri)).await.unwrap();
        let read = serde_json::to_value(&read).unwrap();
        assert_eq!(read["contents"][0]["uri"], uri);
        whole.push(text(&read["contents"][0]["text"]).to_owned());
    }
    let head = "---\nname: \"report\"\ndescription: \"Says \\\"hi\\\": 周报\\n---\"\nlicense: \"MIT\"\nmetadata:\n  \"by\": \"me\"\n---\n";
    assert_eq!(whole, [format!("{head}\n# 写\n\n"), "例子".to_owned()]);

    let entry = |uri: &str, words: &str| {
        let digest: String = Sha256::digest(words).iter().map(|byte| format!("{byte:02x}")).collect();
        json!({ "uri": uri, "digest": format!("sha256:{digest}"), "size": words.len() })
    };
    let expected = json!({
        "uri": main,
        "frontmatter": { "name": "report", "description": "Says \"hi\": 周报\n---", "license": "MIT", "metadata": { "by": "me" } },
        "resources": [entry(main, &whole[0]), entry(file, &whole[1])],
    });
    let skills = server.client.list_all_skills().await.unwrap();
    assert_eq!(serde_json::to_value(&skills).unwrap(), json!([expected]));
    let one = server.client.get_skill(GetSkillRequestParams::new(main)).await.unwrap();
    assert_eq!(serde_json::to_value(&one).unwrap()["skill"], expected);

    for uri in ["skill://by-hand/SKILL.md", "skill://nobody/SKILL.md", "skill://report/../out.md"] {
        assert!(server.client.read_resource(ReadResourceRequestParams::new(uri)).await.is_err(), "{uri}");
        assert!(server.client.get_skill(GetSkillRequestParams::new(uri)).await.is_err(), "{uri}");
    }
    server.grant(key(Preset::Free, json!([])));
    assert!(server.client.list_all_resources().await.is_err());
    assert!(server.client.read_resource(ReadResourceRequestParams::new(main)).await.is_err());
    assert!(server.client.get_skill(GetSkillRequestParams::new(main)).await.is_err());
}

/* ------------------------------- the beginning ---------------------------- */

#[tokio::test]
async fn the_instructions_are_told_as_one_connects() {
    let server = Server::new(new_key(Preset::Ask)).await;
    assert_eq!(server.begins().await, "", "there are none");
    assert_eq!(server.calls(), [], "and that is no use of them");
    server
        .put(&[("guide", "agents", json!("用中文，短一点。\n")), ("memory", "m1", json!({ "text": "住在上海" }))]);

    let told = server.begins().await;
    assert!(told.ends_with("\n<instructions>\n用中文，短一点。\n</instructions>"), "{told}");
    assert!(!told.contains("上海"), "what is remembered is asked for");
    assert_eq!(server.calls().last().map(|it| (it.1.clone(), it.2.clone())), Some(("ok".into(), String::new())));

    // Turned off for this key, which may still ask for them.
    let mut off = new_key(Preset::Ask);
    off["rules"].as_array_mut().unwrap().push(json!({ "set": { "context.start": "no" } }));
    server.grant(off);
    assert_eq!(server.begins().await, "");
    assert_eq!(server.ok("get_context", json!({})).await["instructions"], "用中文，短一点。\n");
    // Whoever may not read them is not told either, whatever else a rule says.
    for rules in [json!([]), json!([{ "set": { "context.start": "auto" } }]), json!([{ "set": { "*": "auto" } }])]
    {
        server.grant(key(Preset::Free, rules));
        assert_eq!(server.begins().await, "");
    }

    // Too long for every beginning: where all of it is stands before it.
    server.grant(new_key(Preset::Free));
    server.put(&[("guide", "agents", json!("长".repeat(9000)))]);
    let told = server.begins().await;
    assert_eq!(told.matches('长').count(), 8000);
    assert!(told.find("get_context").unwrap() < told.find('长').unwrap());
}

/* ----------------------------------- time --------------------------------- */

#[tokio::test]
async fn the_time_where_the_user_is() {
    // Every key, also one that may not know anything else.
    let server = Server::new(key(Preset::Read, json!([]))).await;
    let told = server.ok("get_time", json!({})).await;
    assert_eq!((&told["now"], &told["zone"]), (&json!("2027-01-15T08:00:00Z"), &Value::Null));
    assert!(text(&told["note"]).contains("UTC"));

    let place = json!({ "zone": "Pacific/Kiritimati", "offset": 840, "next": { "at": NOW + 1, "offset": 0 } });
    server.put(&[("clock", "clock", place)]);
    let there = json!({ "now": "2027-01-15T22:00:00+14:00", "weekday": "Friday", "zone": "Pacific/Kiritimati" });
    assert_eq!(server.ok("get_time", json!({})).await, there);
    server.grant(new_key(Preset::Read));
    assert_eq!(server.ok("get_time", json!({})).await, there);
    server.grant(new_key(Preset::Free));
    assert_eq!(server.ok("get_context", json!({})).await["time"], there);
}

/* --------------------------------- feedback ------------------------------- */

#[tokio::test]
async fn how_the_tools_work_is_kept_apart_from_what_the_user_wrote() {
    // It changes nothing of the user's: one that only reads may say it as well.
    let server = Server::new(key(Preset::Read, json!([]))).await;
    let said =
        json!({ "kind": "unclear", "tool": "read_note", "text": " 不知道 rev 是什么。 ", "better": "说一句。" });
    server.ok("give_feedback", said.clone()).await;
    server.ok("give_feedback", said).await;
    let all = server.all("feedback");
    assert_eq!(all.len(), 1, "the same once is enough");
    let by = json!({ "id": "a1", "name": "Agent a1" });
    let kept = json!({ "kind": "unclear", "tool": "read_note", "text": "不知道 rev 是什么。", "better": "说一句。", "by": by, "at": NOW });
    assert_eq!(all[0].1, kept);

    server.refuses("give_feedback", json!({ "kind": "failed", "text": "密码：hunter2" }), "password").await;
    server.refuses("give_feedback", json!({ "kind": "failed", "text": "  " }), "empty").await;
    server.refuses("give_feedback", json!({ "kind": "angry", "text": "x" }), "`kind` has to be one of").await;

    // The oldest make room.
    let old = |n: usize| (format!("f{n:03}"), json!({ "kind": "good", "text": format!("第 {n} 条"), "at": n }));
    let many: Vec<_> = (0..200).map(old).collect();
    let records: Vec<_> = many.iter().map(|(id, value)| ("feedback", id.as_str(), value.clone())).collect();
    server.put(&records);
    server.ok("give_feedback", json!({ "kind": "missing", "text": "没有办法撤销。" })).await;
    let all = server.all("feedback");
    assert_eq!(all.len(), 200);
    assert!(!all.iter().any(|(id, _)| id == "feedback:f000" || id == "feedback:f001"));

    server.put(&[("options", "options", json!({ "feedback": false }))]);
    server.refuses("give_feedback", json!({ "kind": "good", "text": "很好。" }), "Do not try again").await;
    assert_eq!(server.all("feedback").len(), 200);
}

#[tokio::test]
async fn what_went_wrong_is_recorded_without_what_it_was_about() {
    let server = Server::new(new_key(Preset::Free)).await;
    server.put(&[(
        "skill",
        "secret-plan",
        json!({ "name": "secret-plan", "description": "x", "body": "y", "files": [], "auto": true }),
    )]);
    server.calls();
    server.refuses("use_skill", json!({ "name": "weekly" }), "secret-plan").await;
    server.refuses("read_note", json!({ "id": "nowhere" }), "").await;
    server.refuses("remember", json!({ "kind": "user" }), "`text` is missing").await;
    server.ok("get_time", json!({})).await;
    let calls = server.calls();
    let of = |at: usize| (calls[at].0.as_str(), calls[at].1.as_str(), calls[at].2.as_str());
    assert_eq!(of(0), ("use_skill", "error", "There is no such skill"));
    assert_eq!((of(1).0, of(1).1), ("read_note", "error"));
    assert!(!of(1).2.is_empty() && !of(1).2.contains("nowhere"), "{}", of(1).2);
    assert_eq!(of(2), ("remember", "arguments", "Wrong arguments: `text` is missing."));
    assert_eq!(of(3), ("get_time", "ok", ""));
}
