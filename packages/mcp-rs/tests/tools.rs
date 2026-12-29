//! The tools as an agent uses them: the client of `rmcp`, HTTP, the keys and
//! permissions, and documents that the editor itself sealed.

mod common;

use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use common::{list, text, Fixture, ME};
use rmcp::model::{CallToolRequestParams, CallToolResult, ClientConfig};
use rmcp::service::RunningService;
use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
use rmcp::transport::StreamableHttpClientTransport;
use rmcp::{RoleClient, ServiceExt};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use yueditor_mcp::host::{Agent, Call, Host, Info, Kind};
use yueditor_mcp::library::Item;
use yueditor_mcp::policy::Grant;
use yueditor_mcp::script::Script;
use yueditor_mcp::tools::{endpoint, Names};
use yueditor_mcp::view::Source;
use yueditor_server::storage::{DocStore, MemoryStore};
use yueditor_server::{Error, ErrorCode};

const NAMES: Names = Names {
    document: "note",
    documents: "notes",
    folder: Some(("notebook", "notebooks")),
    todos: None,
    stickers: false,
};
/// The same for what is hidden and for what never was.
const NONE: &str = "There is nothing with this id, or this key may not see it.";

struct App {
    fixture: Mutex<Fixture>,
    /// JSON of the grant; what it says counts from the next call on.
    grant: Mutex<String>,
    trashed: Mutex<Vec<String>>,
    calls: Mutex<Vec<String>>,
}

impl Host for App {
    fn agent(&self, key_hash: &[u8; 32]) -> yueditor_server::Result<Option<Agent>> {
        let fixture = self.fixture.lock().unwrap();
        if Sha256::digest(text(&fixture.json["agent"])).as_slice() != key_hash {
            return Ok(None);
        }
        Ok(Some(Agent {
            id: "a1".into(),
            name: "Claude".into(),
            place: ME.into(),
            wrapped: common::bytes(&fixture.json["wrapped"]),
            grant: Grant::parse(&self.grant.lock().unwrap()).unwrap_or_default(),
        }))
    }

    fn kind(&self, item: &Item) -> Kind {
        let word = |name: &str| item.props.get(name).and_then(Value::as_str).unwrap_or_default().to_owned();
        let info = Info {
            title: word(if item.kind == "note" { "title" } else { "name" }),
            folder: item.props.get("notebookId").and_then(Value::as_str).map(Into::into),
            updated: item.props.get("updatedAt").and_then(Value::as_i64).unwrap_or_default(),
            trashed: self.trashed.lock().unwrap().contains(&item.id),
            ..Info::default()
        };
        match item.kind.as_str() {
            "note" => Kind::Document(info),
            "notebook" => Kind::Folder(info),
            _ => Kind::Other,
        }
    }

    fn called(&self, call: Call<'_>) {
        self.calls.lock().unwrap().push(format!("{} {} {}", call.tool, call.outcome, call.items.join(",")));
    }
}

struct Server {
    app: Arc<App>,
    client: RunningService<RoleClient, ClientConfig>,
}

impl Server {
    async fn new(grant: Value) -> Self {
        let fixture = Fixture::new();
        let store: Arc<dyn DocStore> = Arc::new(fixture.fill(MemoryStore::default()));
        let files = fixture.files.clone();
        let key = text(&fixture.json["agent"]).to_owned();
        let app = Arc::new(App {
            fixture: Mutex::new(fixture),
            grant: Mutex::new(grant.to_string()),
            trashed: Mutex::default(),
            calls: Mutex::default(),
        });
        let source = Source {
            store,
            fetch: Arc::new(move |place, name| {
                assert_eq!(place, ME);
                files.get(name).cloned().ok_or_else(|| Error::new(ErrorCode::NotFound, "SECRET"))
            }),
            script: Arc::new(Script::with_threads(2, None).unwrap()),
            keep: None,
            ledger: Arc::default(),
        };
        let (endpoint, _) = endpoint(app.clone(), source, NAMES).unwrap();
        let router = axum::Router::new().nest("/mcp", endpoint.router());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
        });
        let config = StreamableHttpClientTransportConfig::with_uri(format!("http://{at}/mcp")).auth_header(key);
        let client =
            ClientConfig::default().serve(StreamableHttpClientTransport::from_config(config)).await.unwrap();
        Self { app, client }
    }

    fn grant(&self, grant: Value) {
        *self.app.grant.lock().unwrap() = grant.to_string();
    }

    async fn call(&self, tool: &'static str, args: Value) -> CallToolResult {
        let args = args.as_object().cloned().unwrap();
        self.client.call_tool(CallToolRequestParams::new(tool).with_arguments(args)).await.unwrap()
    }

    async fn ok(&self, tool: &'static str, args: Value) -> Value {
        let result = self.call(tool, args).await;
        assert_eq!(result.is_error, Some(false), "{tool}: {result:?}");
        result.structured_content.unwrap()
    }

    async fn error(&self, tool: &'static str, args: Value) -> String {
        let result = self.call(tool, args).await;
        assert_eq!(result.is_error, Some(true), "{tool}: {result:?}");
        assert_eq!(result.structured_content, None);
        let result = serde_json::to_value(&result).unwrap();
        text(&result["content"][0]["text"]).to_owned()
    }
}

fn ids(answer: &Value, of: &str) -> Vec<String> {
    list(&answer[of]).iter().map(|one| text(&one["id"]).to_owned()).collect()
}

fn read() -> Value {
    json!({ "preset": "read" })
}

#[tokio::test(flavor = "multi_thread")]
async fn lists_what_there_is() {
    let server = Server::new(read()).await;
    let tools = server.client.list_all_tools().await.unwrap();
    let names: Vec<_> = tools.iter().map(|tool| tool.name.to_string()).collect();
    assert_eq!(
        names,
        [
            "get_status",
            "list_notebooks",
            "list_notes",
            "search_notes",
            "count_notes",
            "read_note",
            "read_notes",
            "get_outline",
            "export_note",
            "list_versions",
            "compare_versions",
            "list_files",
            "get_file",
            "get_time"
        ]
    );
    let all = serde_json::to_string(&tools).unwrap();
    assert!(!all.contains("{document") && !all.contains("{folder"), "{all}");
    assert_eq!(server.ok("get_status", json!({})).await["may"], "read");

    let notebooks = server.ok("list_notebooks", json!({})).await;
    assert_eq!(notebooks, json!({ "notebooks": [{ "id": "b1", "title": "旅行 ✈️", "notes": 2 }] }));

    let notes = server.ok("list_notes", json!({})).await;
    assert_eq!(ids(&notes, "notes"), ["n1", "n4", "n3", "n2"]);
    let first = &notes["notes"][0];
    assert_eq!((&first["title"], &first["notebook"]["id"]), (&json!("旅行计划 🧳"), &json!("b1")));
    assert_eq!(first["updated"], "2025-12-25T00:01:40Z");
    assert_eq!((notes["notes"][3]["title"].clone(), notes["total"].clone()), (json!("长"), json!(4)));

    // How it begins, without its title once more.
    assert!(text(&first["preview"]).starts_with("很长的一段"), "{first}");
    assert!(!text(&first["preview"]).contains("旅行计划"), "{first}");
    let short = server.ok("list_notes", json!({ "preview": false })).await;
    assert_eq!(short["notes"][0]["preview"], Value::Null);
    // Names of fields are this application's everywhere, and only those.
    assert!(!all.contains("\"folder"), "{all}");

    let some = server.ok("list_notes", json!({ "limit": 1, "offset": 1 })).await;
    assert_eq!((ids(&some, "notes"), &some["next"]), (vec!["n4".into()], &json!(2)));
    let inside = server.ok("list_notes", json!({ "notebook": "b1", "updated_after": "2025-01-01" })).await;
    assert_eq!(ids(&inside, "notes"), ["n1"]);
    assert!(server.error("list_notes", json!({ "updated_after": "yesterday" })).await.contains("2026-12-25"));

    server.app.trashed.lock().unwrap().push("n1".into());
    assert_eq!(ids(&server.ok("list_notes", json!({})).await, "notes"), ["n4", "n3", "n2"]);
    assert_eq!(ids(&server.ok("list_notes", json!({ "trashed": true })).await, "notes"), ["n1"]);
    assert_eq!(server.ok("list_notebooks", json!({})).await["notebooks"][0]["notes"], 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn reads_block_by_block() {
    let server = Server::new(read()).await;
    let note = server.ok("read_note", json!({ "id": "n1", "limit": 5000 })).await;
    assert_eq!(ids(&note, "blocks"), ["h", "p2", "half", "p1", "sham", "pic", "t"]);
    // The code does not fit any more, and not even alone.
    assert_eq!(note["next"], "code");
    assert_eq!(note["blocks"][0], json!({ "id": "h", "kind": "heading", "markdown": "# 旅行计划 🧳" }));
    assert_eq!(note["blocks"][5]["markdown"], "![照片](yueditor:file/pic)");
    // It says nothing about its columns, and is a table all the same.
    let table = text(&note["blocks"][6]["markdown"]);
    assert!(table.starts_with("| 一 | 二 |\n| --- | --- |\n|"), "{table}");
    let rest = server.ok("read_note", json!({ "id": "n1", "from": "file" })).await;
    assert_eq!((ids(&rest, "blocks"), &rest["next"]), (vec!["file".into()], &Value::Null));

    let some = server.ok("read_note", json!({ "id": "n1", "from": "code", "limit": 500 })).await;
    let code = &some["blocks"][0];
    assert_eq!(text(&code["markdown"]).chars().count(), 500);
    // How long it really is; the rest is in the export.
    assert!(code["cut"].as_u64().unwrap() > 30_000 && text(&code["markdown"]).contains("床前明月光"));
    assert!(server.error("read_note", json!({ "id": "n1", "from": "zz" })).await.contains("no block"));
    assert!(server.error("read_note", json!({ "id": "n1", "section": "p1" })).await.contains("no heading"));
    let section = server.ok("read_note", json!({ "id": "n1", "section": "h", "limit": 500 })).await;
    assert_eq!(ids(&section, "blocks")[0], "h");

    let outline = server.ok("get_outline", json!({ "id": "n1" })).await;
    assert_eq!(outline["headings"], json!([{ "id": "h", "level": 1, "text": "旅行计划 🧳", "blocks": 9 }]));
    assert_eq!(outline["blocks"], 9);
    assert_eq!(outline["next"], Value::Null);
    let under = server.ok("get_outline", json!({ "id": "n1", "section": "h" })).await;
    assert_eq!(under["headings"], json!([]));
    assert!(server.error("get_outline", json!({ "id": "n1", "section": "p1" })).await.contains("no heading"));

    // Nothing was ever written in it.
    let empty = server.ok("read_note", json!({ "id": "n3" })).await;
    assert_eq!((&empty["blocks"], &empty["title"]), (&json!([]), &json!("")));

    for (format, start) in [("markdown", "# 旅行计划 🧳"), ("html", "<"), ("text", "旅行计划 🧳")] {
        let mut whole = String::new();
        let mut offset = json!(0);
        while !offset.is_null() {
            let part = server.ok("export_note", json!({ "id": "n1", "format": format, "offset": offset })).await;
            whole.push_str(text(&part["content"]));
            offset = part["next"].clone();
        }
        assert!(whole.starts_with(start) && whole.contains("京都") && whole.contains("疑是地上霜"), "{format}");
        assert!(!whole.contains("base64,"), "{format}");
    }
    // The board is in Markdown, but not in HTML.
    let html = server.ok("export_note", json!({ "id": "n2", "format": "html" })).await;
    assert_eq!(html["omitted"], json!([{ "id": "board", "kind": "board" }]));
    assert!(server.app.calls.lock().unwrap().contains(&"read_note ok n1".into()));
}

#[tokio::test(flavor = "multi_thread")]
async fn reads_several_at_once() {
    let server = Server::new(read()).await;
    let several = server.ok("read_notes", json!({ "ids": ["n1", "nobody", "n3", "n2"], "limit": 2000 })).await;
    let notes = list(&several["notes"]);
    assert!(text(&notes[0]["markdown"]).starts_with("# 旅行计划 🧳"), "{notes:?}");
    // One that is not there does not take the others with it.
    assert!(text(&notes[1]["error"]).contains("nothing with this id"));
    assert_eq!(notes[2]["markdown"], "");
    assert!(notes[3]["cut"].as_u64().unwrap() > 2000);
    let length = notes.iter().map(|note| note["markdown"].as_str().unwrap_or_default().chars().count());
    assert!(length.sum::<usize>() <= 2000);
}

#[tokio::test(flavor = "multi_thread")]
async fn counts_what_there_is() {
    let server = Server::new(read()).await;
    let count = |args: Value| async { server.ok("count_notes", args).await };
    let all = count(json!({ "phrases": ["京都", "没有这个"] })).await;
    assert_eq!(all["notes"], 4);
    let mut words = 0;
    for id in ["n1", "n2", "n3", "n4"] {
        let one = count(json!({ "ids": [id] })).await;
        // The same as the editor says.
        let outline = server.ok("get_outline", json!({ "id": id })).await;
        assert_eq!((&one["words"], &one["characters"]), (&outline["words"], &outline["characters"]), "{id}");
        words += one["words"].as_u64().unwrap();
    }
    assert_eq!(all["words"], words);
    assert!(all["found"][0]["times"].as_u64().unwrap() >= 1);
    assert_eq!(all["found"][1], json!({ "phrase": "没有这个", "times": 0, "notes": 0 }));
    assert_eq!(all["groups"], Value::Null);

    let each = count(json!({ "by": "note", "limit": 1 })).await;
    assert_eq!((ids(&each, "groups"), &each["total"], &each["next"]), (vec!["n1".into()], &json!(4), &json!(1)));
    let most = count(json!({ "by": "note", "phrases": ["京都"] })).await;
    assert_eq!(most["groups"][0]["id"], "n1");
    let notebooks = count(json!({ "by": "notebook" })).await;
    let sum = list(&notebooks["groups"]).iter().map(|it| it["notes"].as_u64().unwrap()).sum::<u64>();
    assert_eq!(sum, 4);
    let there = list(&notebooks["groups"]).iter().find(|it| it["notebook"]["id"] == "b1").unwrap();
    assert_eq!(there["notes"], count(json!({ "notebook": "b1" })).await["notes"]);

    // n1 was changed at 2025-12-25T00:01:40Z: the day before, west of there.
    let day = |offset: &'static str| {
        let args = json!({ "ids": ["n1"], "by": "updated_day", "utc_offset": offset });
        async { count(args).await["groups"][0]["date"].clone() }
    };
    assert_eq!((day("+08:00").await, day("-01:00").await), (json!("2025-12-25"), json!("2025-12-24")));
    assert!(server.error("count_notes", json!({ "utc_offset": "Berlin" })).await.contains("+08:00"));

    server.app.trashed.lock().unwrap().push("n1".into());
    assert_eq!(count(json!({})).await["notes"], 3);
    assert_eq!(count(json!({ "trashed": true })).await["notes"], 1);
    assert_eq!(count(json!({ "ids": ["n1"] })).await["notes"], 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn searches_block_by_block() {
    let server = Server::new(read()).await;
    let search = |args: Value| async { server.ok("search_notes", args).await };
    let found = search(json!({ "query": "NAÏVE 京都" })).await;
    assert_eq!(ids(&found, "notes"), ["n1"]);
    let place = &found["notes"][0]["blocks"][0];
    assert_eq!((&place["id"], &place["kind"]), (&json!("p1"), &json!("paragraph")));
    assert!(text(&place["text"]).starts_with("先到京都，再到 naïve café"));
    assert!(text(&place["before"]).starts_with("切开的"));
    // Words may be in several blocks; a phrase may not.
    assert_eq!(search(json!({ "query": "旅行计划 京都" })).await["total"], 1);
    assert_eq!(search(json!({ "query": "旅行计划 京都", "exact": true })).await["total"], 0);
    assert_eq!(search(json!({ "query": "先到京都", "exact": true })).await["total"], 1);
    assert_eq!(ids(&search(json!({ "has": ["board"] })).await, "notes"), ["n2"]);
    assert_eq!(search(json!({ "query": "长" })).await["notes"][0]["id"], "n2");
    assert_eq!(search(json!({ "query": "京都", "notebook": "b1", "id": "n2" })).await["total"], 0);
    assert_eq!(search(json!({ "query": "base64" })).await["total"], 0);
    assert!(server.error("search_notes", json!({ "query": " " })).await.contains("query"));
    // Found far inside of a long block: shown around the place.
    let far = search(json!({ "query": "切开" })).await;
    assert_eq!(far["notes"][0]["blocks"][0]["id"], "half");
}

#[tokio::test(flavor = "multi_thread")]
async fn shows_earlier_versions() {
    let server = Server::new(read()).await;
    let versions = server.ok("list_versions", json!({ "id": "n1" })).await;
    assert_eq!(ids(&versions, "versions"), ["v3", "v2", "v1"]);
    assert_eq!(versions["versions"][2]["name"], "出发前 🌅");
    assert_eq!(text(&versions["versions"][0]["note"]).chars().count(), 500);

    let before = server.ok("read_note", json!({ "id": "n1", "version": "v1", "limit": 500 })).await;
    assert_eq!((ids(&before, "blocks")[1].as_str(), &before["version"]), ("p1", &json!("v1")));
    assert!(server.error("read_note", json!({ "id": "n1", "version": "v9" })).await.contains("no such version"));

    let changes = server.ok("compare_versions", json!({ "id": "n1", "before": "v1" })).await;
    let mut said: Vec<_> =
        list(&changes["changes"]).iter().map(|one| (text(&one["id"]), text(&one["kind"]))).collect();
    said.sort_unstable();
    assert_eq!(said, [("empty", "removed"), ("half", "added"), ("p2", "moved")]);
    let same = server.ok("compare_versions", json!({ "id": "n1", "before": "v2", "after": "v2" })).await;
    assert_eq!(same["changes"], json!([]));
}

#[tokio::test(flavor = "multi_thread")]
async fn gives_files_that_are_in_a_document() {
    let server = Server::new(read()).await;
    let files = server.ok("list_files", json!({ "id": "n1" })).await;
    assert_eq!(
        files["files"],
        json!([
            { "block": "pic", "index": 0, "kind": "image", "alt": "照片" },
            { "block": "file", "index": 0, "kind": "attachment", "name": "票.webp", "size": 25001 },
        ])
    );
    let picture = server.call("get_file", json!({ "id": "n1", "block": "pic" })).await;
    let picture = serde_json::to_value(&picture).unwrap();
    assert_eq!(
        (&picture["content"][1]["type"], &picture["content"][1]["mimeType"]),
        (&json!("image"), &json!("image/png"))
    );
    let fixture = Fixture::new();
    let whole = text(&fixture.json["long"]["@picture"]["value"]);
    assert_eq!(text(&picture["content"][1]["data"]), whole.split_once(',').unwrap().1);

    let board = server.ok("list_files", json!({ "id": "n2" })).await;
    assert_eq!(list(&board["files"]).len(), 4);
    server.ok("get_file", json!({ "id": "n2", "block": "board", "index": 3 })).await;
    // One that is small enough stays in its block, on the device and here.
    let small = server.ok("get_file", json!({ "id": "n2", "block": "board", "index": 2 })).await;
    assert_eq!(small, json!({ "block": "board", "type": "image/png", "size": 600 }));
    for (id, block, index) in
        [("n1", "p1", 0), ("n1", "sham", 0), ("n1", "pic", 1), ("n2", "pic", 0), ("n1", "../x", 0)]
    {
        let said = server.error("get_file", json!({ "id": id, "block": block, "index": index })).await;
        assert_eq!(said, "There is no such file here.");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn hides_what_is_not_for_this_key() {
    let server = Server::new(json!({ "preset": "free", "where": { "items": ["n4", "n1"] } })).await;
    assert_eq!(ids(&server.ok("list_notes", json!({})).await, "notes"), ["n1", "n4"]);
    // The notebook is not shown, so its name is not told either.
    assert_eq!(server.ok("list_notebooks", json!({})).await["notebooks"], json!([]));
    let note = server.ok("list_notes", json!({})).await["notes"][0].clone();
    assert_eq!(note["notebook"], Value::Null);
    assert!(server.error("list_notes", json!({ "notebook": "b1" })).await.contains("no `notebook` with this id"));
    assert_eq!(server.ok("search_notes", json!({ "query": "画" })).await["total"], 0);
    assert_eq!(server.ok("search_notes", json!({ "has": ["board"] })).await["total"], 0);

    let tools: [(&'static str, Value); 8] = [
        ("read_note", json!({})),
        ("get_outline", json!({})),
        ("export_note", json!({})),
        ("list_versions", json!({})),
        ("compare_versions", json!({ "before": "v1" })),
        ("list_files", json!({})),
        ("get_file", json!({ "block": "board" })),
        ("search_notes", json!({ "query": "x" })),
    ];
    for (tool, args) in tools {
        // Hidden, not there, a notebook, and what is no document at all.
        for id in ["n2", "nothing", "b1", "index", "versions.n1"] {
            let mut args = args.clone();
            args["id"] = id.into();
            assert_eq!(server.error(tool, args).await, NONE, "{tool} {id}");
        }
    }

    // What the user takes away is gone with the next call, also what was already opened.
    server.grant(json!({ "preset": "read", "rules": [{ "in": { "folders": ["b1"] }, "set": { "read": "no" } }] }));
    assert_eq!(server.error("read_note", json!({ "id": "n1" })).await, NONE);
    assert_eq!(server.ok("search_notes", json!({ "query": "京都" })).await["total"], 0);
    // Whoever is in no folder gets the strictest that any folder has.
    assert_eq!(server.ok("list_notes", json!({})).await["total"], 0);
    server.grant(json!({ "preset": "read", "rules": [{ "in": { "items": ["n1"] }, "set": { "read": "no" } }] }));
    assert_eq!(ids(&server.ok("list_notes", json!({})).await, "notes"), ["n4", "n3", "n2"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn files_and_history_have_permissions_of_their_own() {
    let rules = |set: Value| json!({ "preset": "read", "rules": [{ "in": { "items": ["n1"] }, "set": set }] });
    let server = Server::new(rules(json!({ "history.read": "no", "files.read": "no" }))).await;
    server.ok("read_note", json!({ "id": "n1" })).await;
    for (tool, args) in [
        ("list_versions", json!({ "id": "n1" })),
        ("compare_versions", json!({ "id": "n1", "before": "v1" })),
        ("read_note", json!({ "id": "n1", "version": "v1" })),
        ("get_outline", json!({ "id": "n1", "version": "v1" })),
        ("export_note", json!({ "id": "n1", "version": "v1" })),
    ] {
        assert!(server.error(tool, args).await.contains("history.read"), "{tool}");
    }
    for (tool, args) in
        [("list_files", json!({ "id": "n1" })), ("get_file", json!({ "id": "n1", "block": "pic" }))]
    {
        assert!(server.error(tool, args).await.contains("files.read"), "{tool}");
    }
    server.ok("list_files", json!({ "id": "n2" })).await;
    // Files of an earlier version need both.
    server.grant(rules(json!({ "history.read": "no" })));
    assert!(server.error("list_files", json!({ "id": "n1", "version": "v1" })).await.contains("history.read"));

    // For everything: then the tools are not even listed.
    server.grant(json!({ "preset": "read", "rules": [{ "set": { "history.read": "no" } }] }));
    let tools = server.client.list_all_tools().await.unwrap();
    assert!(tools.iter().all(|tool| !tool.name.contains("version")));
}
