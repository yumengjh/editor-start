//! The real router over a real socket: refusals and odd input as raw HTTP, the
//! rest with the client of `rmcp`.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Barrier, Mutex};
use std::time::Duration;

use rmcp::model::{CallToolRequestParams, ClientConfig, ProtocolVersion};
use rmcp::service::RunningService;
use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
use rmcp::transport::StreamableHttpClientTransport;
use rmcp::{ClientLifecycleMode, ClientServiceExt, RoleClient, ServiceError};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use yueditor_mcp::host::{Agent, Call, Host, Kind};
use yueditor_mcp::http::{Annotations, Answer, Endpoint, Gate, Options, Refusal, Run, Sessions, Tool};
use yueditor_mcp::library::Item;

const KEY: &str = "ym_first0000000000000000000000000000";
const OTHER: &str = "ym_second000000000000000000000000000";
const NEW: &str = "2026-07-28";

fn hash(key: &str) -> [u8; 32] {
    Sha256::digest(key.as_bytes()).into()
}

/// Counts what was opened and what was erased.
#[derive(Default)]
struct Count {
    opened: AtomicUsize,
    erased: AtomicUsize,
}

impl Count {
    fn both(&self) -> (usize, usize) {
        (self.opened.load(SeqCst), self.erased.load(SeqCst))
    }
}

struct Opened {
    count: Arc<Count>,
    secret: String,
}

impl Drop for Opened {
    fn drop(&mut self) {
        self.count.erased.fetch_add(1, SeqCst);
    }
}

type Named = (String, Vec<u8>);

#[derive(Default)]
struct App {
    /// By the hash of the key: name and wrapped.
    agents: Mutex<HashMap<[u8; 32], Named>>,
    broken: AtomicBool,
    /// `agent tool outcome items`
    calls: Mutex<Vec<String>>,
}

impl App {
    fn set(&self, key: &str, name: &str, wrapped: &[u8]) {
        self.agents.lock().unwrap().insert(hash(key), (name.into(), wrapped.into()));
    }

    fn calls(&self) -> Vec<String> {
        std::mem::take(&mut self.calls.lock().unwrap())
    }
}

impl Host for App {
    fn agent(&self, key_hash: &[u8; 32]) -> yueditor_server::Result<Option<Agent>> {
        if self.broken.load(SeqCst) {
            return Err(yueditor_server::Error::internal("SECRET cause"));
        }
        Ok(self.agents.lock().unwrap().get(key_hash).map(|(name, wrapped)| Agent {
            id: name.to_lowercase(),
            name: name.clone(),
            place: String::new(),
            wrapped: wrapped.clone(),
            grant: Default::default(),
        }))
    }

    fn kind(&self, _item: &Item) -> Kind {
        Kind::Other
    }

    fn called(&self, call: Call<'_>) {
        let line = format!("{} {} {} {}", call.agent.id, call.tool, call.outcome, call.items.join(","));
        self.calls.lock().unwrap().push(line.trim_end().into());
    }
}

/// `second` may not use `read_note`; its key is only good on 127.0.0.1 and until it is told otherwise.
#[derive(Default)]
struct Rules {
    expired: AtomicBool,
    came_from: Mutex<Option<IpAddr>>,
}

impl Gate for Rules {
    fn allowed(&self, agent: &Agent, from: Option<IpAddr>, _now: i64) -> Result<(), Refusal> {
        *self.came_from.lock().unwrap() = from;
        if agent.id != "second" {
            return Ok(());
        }
        if self.expired.load(SeqCst) {
            return Err(Refusal::Expired);
        }
        if from != Some(IpAddr::from([127, 0, 0, 1])) {
            return Err(Refusal::Elsewhere);
        }
        Ok(())
    }

    fn tool(&self, agent: &Agent, tool: &str, _now: i64) -> bool {
        agent.id != "second" || tool != "read_note"
    }
}

fn tool(name: &'static str, schema: Value, run: Arc<Run<Opened>>) -> Tool<Opened> {
    Tool {
        name: name.into(),
        title: format!("Title of {name}"),
        description: format!("What {name} does"),
        input_schema: schema,
        annotations: Annotations::READ,
        run,
    }
}

struct Server {
    at: SocketAddr,
    app: Arc<App>,
    rules: Arc<Rules>,
    count: Arc<Count>,
    sessions: Sessions<Opened>,
    /// Set by the tool `wait` when it saw that nobody waits for it.
    stopped: Arc<AtomicBool>,
}

async fn serve(options: Options) -> Server {
    let rules = Arc::new(Rules::default());
    serve_with(options, |endpoint| endpoint.gate(rules.clone()), rules.clone()).await
}

async fn serve_with(
    options: Options,
    change: impl FnOnce(Endpoint<Opened>) -> Endpoint<Opened>,
    rules: Arc<Rules>,
) -> Server {
    let app = Arc::new(App::default());
    app.set(KEY, "First", b"one");
    app.set(OTHER, "Second", b"two");
    let count = Arc::new(Count::default());
    let stopped = Arc::new(AtomicBool::new(false));
    let (opened, saw) = (count.clone(), stopped.clone());
    let endpoint = Endpoint::new(app.clone(), move |agent, key| {
        opened.opened.fetch_add(1, SeqCst);
        if agent.wrapped == b"damaged" {
            return Err("The key does not open the library.".into());
        }
        let secret = format!("{}:{}", agent.id, key.len());
        Ok(Opened { count: opened.clone(), secret })
    });
    let add = json!({
        "type": "object",
        "properties": { "a": { "type": "integer" }, "b": { "type": "integer", "maximum": 100 } },
        "required": ["a", "b"],
        "additionalProperties": false,
    });
    let any = json!({ "type": "object" });
    let endpoint = change(endpoint)
        .options(options)
        .tool(tool(
            "add",
            add,
            Arc::new(|_, args| {
                let sum = args["a"].as_i64().unwrap_or(0).saturating_add(args["b"].as_i64().unwrap_or(0));
                Ok(Answer::data(json!({ "sum": sum })))
            }),
        ))
        .and_then(|endpoint| {
            endpoint.tool(tool(
                "read_note",
                any.clone(),
                Arc::new(|context, _| {
                    context.touched("k3x9");
                    Ok(Answer::text(context.opened()?.secret.clone()))
                }),
            ))
        })
        .and_then(|endpoint| {
            endpoint.tool(tool(
                "wait",
                any.clone(),
                Arc::new(move |context, _| {
                    for _ in 0..500 {
                        if context.stopped() {
                            saw.store(true, SeqCst);
                            return Err("stopped".into());
                        }
                        std::thread::sleep(Duration::from_millis(10));
                    }
                    Ok(Answer::text("done"))
                }),
            ))
        })
        .and_then(|endpoint| {
            endpoint.tool(tool("refuse", any, Arc::new(|_, _| Err("There is no such note.".into()))))
        });
    let (router, sessions) = endpoint.unwrap_or_else(|cause| panic!("{cause}")).build();
    let router = axum::Router::new().nest("/mcp", router);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
    });
    Server { at, app, rules, count, sessions, stopped }
}

#[derive(Debug, Clone, PartialEq)]
struct Reply {
    status: u16,
    headers: HashMap<String, String>,
    body: String,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or_else(|_| panic!("not JSON: {self:?}"))
    }

    fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).map(String::as_str)
    }

    /// Of the error of JSON-RPC.
    fn code(&self) -> (u16, i64) {
        (self.status, self.json()["error"]["code"].as_i64().unwrap_or(0))
    }
}

fn exchange(at: SocketAddr, request: Vec<u8>) -> Reply {
    let mut stream = TcpStream::connect(at).unwrap();
    stream.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    // Refused before everything was sent, writing may fail: what counts is the answer.
    let _ = stream.write_all(&request);
    let mut bytes = Vec::new();
    let _ = stream.read_to_end(&mut bytes);
    let text = String::from_utf8(bytes).unwrap();
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or_else(|| panic!("no answer: {text:?}"));
    let mut lines = head.lines();
    let status = lines.next().unwrap().split(' ').nth(1).unwrap().parse().unwrap();
    let headers = lines
        .filter_map(|line| line.split_once(": "))
        .map(|(name, value)| (name.to_lowercase(), value.to_string()))
        .collect();
    Reply { status, headers, body: body.into() }
}

impl Server {
    /// `headers` replace those that are there anyway; an empty value takes one away.
    async fn send(&self, method: &str, path: &str, headers: &[(&str, &str)], body: &[u8]) -> Reply {
        let mut all: Vec<(String, String)> = [
            ("Host", "localhost"),
            ("Connection", "close"),
            ("Accept", "application/json, text/event-stream"),
            ("Content-Type", "application/json"),
            ("Authorization", &format!("Bearer {KEY}")),
        ]
        .iter()
        .filter(|(name, _)| !headers.iter().any(|(other, _)| other.eq_ignore_ascii_case(name)))
        .chain(headers.iter().filter(|(_, value)| !value.is_empty()))
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect();
        all.push(("Content-Length".into(), body.len().to_string()));
        let mut request = format!("{method} {path} HTTP/1.1\r\n").into_bytes();
        for (name, value) in all {
            request.extend(format!("{name}: {value}\r\n").bytes());
        }
        request.extend(b"\r\n");
        request.extend(body);
        let at = self.at;
        tokio::task::spawn_blocking(move || exchange(at, request)).await.unwrap()
    }

    /// A request of 2026-07-28, complete.
    async fn modern(&self, headers: &[(&str, &str)], method: &str, mut params: Value) -> Reply {
        params["_meta"] = json!({
            "io.modelcontextprotocol/protocolVersion": NEW,
            "io.modelcontextprotocol/clientInfo": { "name": "test", "version": "1" },
            "io.modelcontextprotocol/clientCapabilities": {},
        });
        let name = params["name"].as_str().unwrap_or_default().to_string();
        let mut all = vec![("MCP-Protocol-Version", NEW), ("Mcp-Method", method), ("Mcp-Name", &name)];
        all.retain(|(name, value)| !value.is_empty() && !headers.iter().any(|(other, _)| other == name));
        all.extend(headers);
        let body = json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params });
        self.send("POST", "/mcp", &all, body.to_string().as_bytes()).await
    }

    async fn call(&self, key: &str, tool: &str, arguments: Value) -> Reply {
        let bearer = format!("Bearer {key}");
        self.modern(&[("Authorization", &bearer)], "tools/call", json!({ "name": tool, "arguments": arguments }))
            .await
    }

    async fn client(
        &self,
        key: &str,
        mode: ClientLifecycleMode,
        version: &str,
    ) -> RunningService<RoleClient, ClientConfig> {
        let config =
            StreamableHttpClientTransportConfig::with_uri(format!("http://{}/mcp", self.at)).auth_header(key);
        let mut info = ClientConfig::default();
        info.protocol_version = serde_json::from_value(json!(version)).unwrap();
        info.serve_with_lifecycle(StreamableHttpClientTransport::from_config(config), mode).await.unwrap()
    }
}

/// Text of a tool's answer, and whether it is an error of the tool.
fn told(reply: &Reply) -> (String, bool) {
    let result = &reply.json()["result"];
    assert_eq!(reply.status, 200, "{reply:?}");
    (
        result["content"][0]["text"].as_str().unwrap_or_else(|| panic!("{reply:?}")).into(),
        result["isError"] == true,
    )
}

// ---------------------------------------------------------------- the key

#[tokio::test]
async fn without_a_key_there_is_a_challenge() {
    let server = serve(Options { name: "test".into(), ..Options::default() }).await;
    let nothing = server.modern(&[("Authorization", "")], "tools/list", json!({})).await;
    assert_eq!(nothing.status, 401);
    assert_eq!(nothing.header("www-authenticate"), Some("Bearer realm=\"test\""));
    assert_eq!(nothing.header("content-type"), Some("application/json"));
    assert_eq!(nothing.header("cache-control"), Some("no-store"));
    assert_eq!(
        nothing.json(),
        json!({ "jsonrpc": "2.0", "error": { "code": 401, "message": "A key is needed: Authorization: Bearer" } })
    );
    let basic = server.modern(&[("Authorization", "Basic eW06eW0=")], "tools/list", json!({})).await;
    assert_eq!((basic.status, basic.header("www-authenticate")), (401, Some("Bearer realm=\"test\"")));

    // In the address, a body or another header it is no key.
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "access_token": KEY }).to_string();
    for path in [
        format!("/mcp?access_token={KEY}"),
        format!("/mcp?key={KEY}"),
        format!("/mcp?authorization=Bearer%20{KEY}"),
    ] {
        let reply =
            server.send("POST", &path, &[("Authorization", ""), ("X-Api-Key", KEY)], body.as_bytes()).await;
        assert_eq!((reply.status, reply.header("www-authenticate")), (401, Some("Bearer realm=\"test\"")));
    }
    // Every method needs one.
    for method in ["GET", "DELETE", "PUT", "OPTIONS"] {
        assert_eq!(server.send(method, "/mcp", &[("Authorization", "")], b"").await.status, 401, "{method}");
    }
    assert!(server.app.calls().is_empty());
}

#[tokio::test]
async fn a_wrong_key_is_answered_like_a_removed_one() {
    let server = serve(Options::default()).await;
    let ask = async |authorization: &str| {
        let mut reply = server.modern(&[("Authorization", authorization)], "tools/list", json!({})).await;
        reply.headers.remove("date");
        reply
    };
    let bearer = format!("Bearer {OTHER}");
    assert_eq!(ask(&bearer).await.status, 200);
    assert_eq!(ask(&format!("bEaReR   {OTHER}")).await.status, 200);

    let wrong = ask("Bearer ym_wrong").await;
    assert_eq!(wrong.status, 401);
    assert_eq!(wrong.header("www-authenticate"), Some("Bearer realm=\"yueditor-mcp\", error=\"invalid_token\""));
    server.rules.expired.store(true, SeqCst);
    assert_eq!(ask(&bearer).await, wrong, "expired");
    server.app.agents.lock().unwrap().remove(&hash(OTHER));
    assert_eq!(ask(&bearer).await, wrong, "removed");
    for odd in [
        "Bearer",
        "Bearer ",
        "Bearer sk_1234",
        &format!("Bearer {KEY} x"),
        &format!("Bearer {}", KEY.to_uppercase()),
    ] {
        assert_eq!(ask(odd).await, wrong, "{odd}");
    }
    assert_eq!(ask(&format!("Bearer ym_{}", "a".repeat(5000))).await, wrong);
    let two = [("Authorization", &*format!("Bearer {KEY}")), ("Authorization", "Bearer ym_wrong")];
    assert_eq!(server.modern(&two, "tools/list", json!({})).await.status, 401, "two keys");
}

#[tokio::test]
async fn a_failure_of_the_application_is_not_a_wrong_key() {
    let server = serve(Options::default()).await;
    server.app.broken.store(true, SeqCst);
    let reply = server.modern(&[], "tools/list", json!({})).await;
    assert_eq!((reply.status, reply.header("www-authenticate")), (500, None));
    assert!(!reply.body.contains("SECRET"));
}

#[tokio::test]
async fn the_challenge_names_the_metadata_when_there_is_some() {
    let place = "https://notes.example/.well-known/oauth-protected-resource";
    let server = serve(Options { resource_metadata: Some(place.into()), ..Options::default() }).await;
    let reply = server.modern(&[("Authorization", "")], "tools/list", json!({})).await;
    let expected = format!("Bearer realm=\"yueditor-mcp\", resource_metadata=\"{place}\"");
    assert_eq!(reply.header("www-authenticate"), Some(&*expected));
}

// ---------------------------------------------------------------- where from

#[tokio::test]
async fn only_listed_origins() {
    let server = serve(Options { origins: vec!["https://notes.example".into()], ..Options::default() }).await;
    let ask = async |origin: &str| server.modern(&[("Origin", origin)], "tools/list", json!({})).await;
    for good in ["https://notes.example", "https://notes.example:443", ""] {
        let reply = ask(good).await;
        assert_eq!(reply.status, 200, "{good}");
        assert!(!reply.headers.keys().any(|name| name.starts_with("access-control")));
    }
    let bad = [
        "https://evil.example",
        "http://notes.example",
        "https://notes.example:8443",
        "https://notes.example.evil.example",
        "null",
        "x",
    ];
    for bad in bad {
        let reply = ask(bad).await;
        assert_eq!(reply.code(), (403, 403), "{bad}");
        assert_eq!(reply.json()["error"]["message"], "This origin is not allowed");
        assert!(!reply.headers.keys().any(|name| name.starts_with("access-control")));
    }
    let both = [("Origin", "https://notes.example"), ("Origin", "https://evil.example")];
    assert_eq!(server.modern(&both, "tools/list", json!({})).await.status, 403);
    // Also without a key, and for every method.
    let headers = [("Origin", "https://evil.example"), ("Authorization", "")];
    for method in ["POST", "GET", "DELETE", "OPTIONS"] {
        assert_eq!(server.send(method, "/mcp", &headers, b"").await.status, 403, "{method}");
    }
    // Nothing listed: no pages at all.
    let server = serve(Options::default()).await;
    assert_eq!(server.modern(&[("Origin", "http://localhost")], "tools/list", json!({})).await.status, 403);
}

#[tokio::test]
async fn only_listed_hosts() {
    let server = serve(Options { hosts: vec!["notes.example".into()], ..Options::default() }).await;
    for (host, status) in
        [("notes.example", 200), ("Notes.example:8443", 200), ("evil.example", 403), ("127.0.0.1", 403)]
    {
        assert_eq!(server.modern(&[("Host", host)], "tools/list", json!({})).await.status, status, "{host}");
    }
}

#[tokio::test]
async fn the_address_comes_from_the_connection() {
    let direct = serve(Options::default()).await;
    let bearer = format!("Bearer {OTHER}");
    let headers = [("Authorization", &*bearer), ("X-Forwarded-For", "9.9.9.9")];
    assert_eq!(direct.modern(&headers, "tools/list", json!({})).await.status, 200, "a header is not believed");
    assert_eq!(*direct.rules.came_from.lock().unwrap(), Some(IpAddr::from([127, 0, 0, 1])));

    let behind = serve(Options { proxies: 1, ..Options::default() }).await;
    let ask = async |sent: &str| {
        behind.modern(&[("Authorization", &bearer), ("X-Forwarded-For", sent)], "tools/list", json!({})).await
    };
    assert_eq!(ask("9.9.9.9, 127.0.0.1").await.status, 200);
    // The client wrote the first one itself.
    let elsewhere = ask("127.0.0.1, 9.9.9.9").await;
    // Like a key that nobody knows: a thief does not learn that it is good.
    assert_eq!(elsewhere.code(), (401, 401));
    assert_eq!(*behind.rules.came_from.lock().unwrap(), Some(IpAddr::from([9, 9, 9, 9])));
    assert_eq!(ask("").await.status, 401, "not through the proxy");
}

// ---------------------------------------------------------------- limits

#[tokio::test]
async fn sixty_a_minute_for_every_agent() {
    let server = serve_with(Options::default(), |endpoint| endpoint, Arc::default()).await;
    let status = server.call(KEY, "get_status", json!({})).await.json();
    let expected = json!({ "agent": "First", "may": null, "expires": null, "server": { "name": "yueditor-mcp", "version": "0.1.0" }, "requestsLeft": 59, "tools": ["get_status", "add", "read_note", "wait", "refuse"] });
    assert_eq!(status["result"]["structuredContent"], expected);
    assert_eq!(
        serde_json::from_str::<Value>(status["result"]["content"][0]["text"].as_str().unwrap()).unwrap(),
        expected
    );
    for _ in 0..59 {
        assert_eq!(server.modern(&[], "tools/list", json!({})).await.status, 200);
    }
    let refused = server.call(KEY, "get_status", json!({})).await;
    assert_eq!(refused.code(), (429, 429));
    let wait: u32 = refused.header("retry-after").unwrap().parse().unwrap();
    assert!((1..=60).contains(&wait), "{wait}");
    assert_eq!(server.call(OTHER, "get_status", json!({})).await.status, 200, "the other one is not affected");
}

#[tokio::test]
async fn a_huge_body_is_refused() {
    let server = serve(Options::default()).await;
    let body = |size: usize| {
        let start = br#"{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":""#;
        let mut body = start.to_vec();
        body.resize(size - 3, b'a');
        body.extend(b"\"}}");
        body
    };
    assert_eq!(server.send("POST", "/mcp", &[], &body(1 << 20)).await.status, 200);
    let refused = server.send("POST", "/mcp", &[], &body((1 << 20) + 1)).await;
    assert_eq!(refused.code(), (413, 413));
    assert!(refused.json()["error"]["message"].as_str().unwrap().contains("not supported yet"));
    // Without a length it is counted while it comes.
    let small = serve(Options { max_body: 100, ..Options::default() }).await;
    let chunk = "a".repeat(60);
    let request = format!(
        "POST /mcp HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nAccept: application/json, text/event-stream\r\n\
         Content-Type: application/json\r\nAuthorization: Bearer {KEY}\r\nTransfer-Encoding: chunked\r\n\r\n\
         3c\r\n{chunk}\r\n3c\r\n{chunk}\r\n0\r\n\r\n"
    );
    let at = small.at;
    assert_eq!(tokio::task::spawn_blocking(move || exchange(at, request.into())).await.unwrap().status, 413);
}

/// With a paused clock the wait is over as soon as nothing else happens.
#[tokio::test(start_paused = true)]
async fn a_body_that_never_comes_is_not_waited_for() {
    let server = serve(Options::default()).await;
    let request = format!(
        "POST /mcp HTTP/1.1\r\nHost: localhost\r\nAccept: application/json, text/event-stream\r\n\
         Content-Type: application/json\r\nAuthorization: Bearer {KEY}\r\nContent-Length: 100\r\n\r\n{{"
    );
    let (done, reply) = tokio::sync::oneshot::channel();
    let at = server.at;
    std::thread::spawn(move || done.send(exchange(at, request.into())));
    assert_eq!(reply.await.unwrap().code(), (408, 408));
}

// ---------------------------------------------------------------- the protocol

#[tokio::test]
async fn odd_requests() {
    let server = serve(Options::default()).await;
    let raw = async |body: &[u8]| server.send("POST", "/mcp", &[], body).await;
    assert_eq!(raw(b"{\"jsonrpc\":").await.code(), (400, -32700));
    assert_eq!(raw(b"").await.code(), (400, -32700));
    assert_eq!(raw(&[0xff, 0xfe]).await.code(), (400, -32700));
    assert_eq!(raw("[".repeat(100_000).as_bytes()).await.code(), (400, -32700), "deep");
    assert_eq!(raw(b"null").await.code(), (400, -32600));
    assert_eq!(raw(b"{}").await.code(), (400, -32600));
    let ping = json!({ "jsonrpc": "2.0", "id": 1, "method": "ping" });
    assert_eq!(raw(json!([ping, ping]).to_string().as_bytes()).await.code(), (400, -32600), "a batch");
    assert_eq!(raw(br#"{"jsonrpc":"2.0","id":1,"result":{}}"#).await.code(), (400, -32600), "an answer");
    for params in [json!({ "name": "add", "arguments": [1] }), json!({ "name": 1 }), json!({})] {
        let call = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params });
        assert_eq!(raw(call.to_string().as_bytes()).await.code(), (200, -32602), "{call}");
    }

    let note = raw(br#"{"jsonrpc":"2.0","method":"notifications/whatever"}"#).await;
    assert_eq!((note.status, &*note.body), (202, ""));

    for method in ["GET", "DELETE", "PUT", "OPTIONS"] {
        let reply = server.send(method, "/mcp", &[], b"").await;
        assert_eq!((reply.status, reply.header("allow")), (405, Some("POST")), "{method}");
    }
    assert_eq!(server.send("POST", "/mcp", &[("Accept", "application/json")], b"{}").await.status, 406);
    assert_eq!(server.send("POST", "/mcp", &[("Content-Type", "text/plain")], b"{}").await.status, 415);
    // Not ours: `nest` of axum only passes on `/mcp` and what is below it.
    assert_eq!(server.send("POST", "/mcp/", &[], ping.to_string().as_bytes()).await.status, 404);
    assert_eq!(server.send("POST", "/mcp/other", &[], ping.to_string().as_bytes()).await.status, 404);
}

#[tokio::test]
async fn requests_of_2026_07_28_stand_alone() {
    let server = serve(Options { instructions: Some("Notes.".into()), ..Options::default() }).await;
    let found = server.modern(&[], "server/discover", json!({})).await;
    let result = &found.json()["result"];
    assert_eq!(result["supportedVersions"].as_array().unwrap().last(), Some(&json!(NEW)), "{result}");
    assert_eq!(result["capabilities"], json!({ "tools": {} }));
    assert_eq!(result["instructions"], "Notes.");
    assert_eq!(result["_meta"]["io.modelcontextprotocol/serverInfo"]["name"], "yueditor-mcp");
    assert_eq!((&result["resultType"], &result["cacheScope"]), (&json!("complete"), &json!("private")));

    let list =
        server.modern(&[("Mcp-Session-Id", "made-up"), ("Last-Event-ID", "3")], "tools/list", json!({})).await;
    assert_eq!((list.status, list.header("content-type")), (200, Some("application/json")));
    assert_eq!(list.header("mcp-session-id"), None);
    let result = &list.json()["result"];
    assert_eq!(
        (&result["resultType"], &result["ttlMs"], &result["cacheScope"]),
        (&json!("complete"), &json!(0), &json!("private"))
    );
    assert_eq!(result["_meta"]["io.modelcontextprotocol/serverInfo"]["version"], "0.1.0");
    let names: Vec<_> =
        result["tools"].as_array().unwrap().iter().map(|tool| tool["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["get_status", "add", "read_note", "wait", "refuse"]);
    let add = &result["tools"][1];
    assert_eq!((&add["title"], &add["description"]), (&json!("Title of add"), &json!("What add does")));
    assert_eq!(add["inputSchema"]["required"], json!(["a", "b"]));
    assert_eq!(
        add["annotations"],
        json!({ "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false })
    );

    // What the specification asks to be refused, with its codes.
    assert_eq!(server.modern(&[], "no/such", json!({})).await.code(), (404, -32601));
    assert_eq!(server.modern(&[], "prompts/list", json!({})).await.code(), (404, -32601));
    assert_eq!(
        server.modern(&[], "subscriptions/listen", json!({ "notifications": {} })).await.code(),
        (404, -32601)
    );
    assert_eq!(server.modern(&[], "tools/list", json!({ "cursor": "x" })).await.code().1, -32602);
    assert_eq!(server.modern(&[("Mcp-Method", "")], "tools/list", json!({})).await.code(), (400, -32020));
    assert_eq!(
        server.modern(&[("Mcp-Method", "tools/call")], "tools/list", json!({})).await.code(),
        (400, -32020)
    );
    let wrong_name = [("Mcp-Name", "refuse")];
    assert_eq!(server.modern(&wrong_name, "tools/call", json!({ "name": "add" })).await.code(), (400, -32020));
    assert_eq!(
        server.modern(&[("MCP-Protocol-Version", "2025-11-25")], "tools/list", json!({})).await.code(),
        (400, -32020)
    );
    let bare = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }).to_string();
    let version = [("MCP-Protocol-Version", NEW), ("Mcp-Method", "tools/list")];
    assert_eq!(
        server.send("POST", "/mcp", &version, bare.as_bytes()).await.code(),
        (400, -32602),
        "without _meta"
    );
    let future = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": { "_meta": {
        "io.modelcontextprotocol/protocolVersion": "2099-01-01", "io.modelcontextprotocol/clientCapabilities": {} } } });
    let version = [("MCP-Protocol-Version", "2099-01-01"), ("Mcp-Method", "tools/list")];
    let reply = server.send("POST", "/mcp", &version, future.to_string().as_bytes()).await;
    assert_eq!(reply.code(), (400, -32022));
    assert_eq!(reply.json()["error"]["data"]["requested"], "2099-01-01");
}

#[tokio::test]
async fn earlier_versions_begin_with_initialize() {
    let server = serve(Options::default()).await;
    for version in ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"] {
        let hello = json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {
            "protocolVersion": version, "capabilities": {}, "clientInfo": { "name": "old", "version": "1" } } });
        let reply = server.send("POST", "/mcp", &[], hello.to_string().as_bytes()).await;
        assert_eq!((reply.status, reply.header("content-type")), (200, Some("application/json")));
        assert_eq!(reply.header("mcp-session-id"), None, "there are no sessions");
        let result = &reply.json()["result"];
        assert_eq!(result["protocolVersion"], version);
        assert_eq!(result["serverInfo"]["name"], "yueditor-mcp");

        let headers = [("MCP-Protocol-Version", version)];
        let ready = br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
        assert_eq!(server.send("POST", "/mcp", &headers, ready).await.status, 202);
        let list = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }).to_string();
        let list = server.send("POST", "/mcp", &headers, list.as_bytes()).await.json();
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 5);
        assert_eq!(list["result"].get("ttlMs"), None, "not known then");
        let call = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "add", "arguments": { "a": 1, "b": 2 } } });
        let call = server.send("POST", "/mcp", &headers, call.to_string().as_bytes()).await;
        assert_eq!(call.json()["result"]["structuredContent"], json!({ "sum": 3 }));
        let ping = br#"{"jsonrpc":"2.0","id":3,"method":"ping"}"#;
        assert_eq!(server.send("POST", "/mcp", &headers, ping).await.json()["result"], json!({}));
        // JSON-RPC errors came with 200 then.
        let unknown = br#"{"jsonrpc":"2.0","id":4,"method":"no/such"}"#;
        assert_eq!(server.send("POST", "/mcp", &headers, unknown).await.code(), (200, -32601));
    }
    // A version that has no such handshake, and one that never was.
    for version in [NEW, "1900-01-01"] {
        let hello = json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {
            "protocolVersion": version, "capabilities": {}, "clientInfo": { "name": "old", "version": "1" } } });
        let reply = server.send("POST", "/mcp", &[], hello.to_string().as_bytes()).await;
        assert_eq!(reply.json()["result"]["protocolVersion"], "2025-11-25", "{version}");
    }
    let list = br#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
    assert_eq!(server.send("POST", "/mcp", &[("MCP-Protocol-Version", "1900-01-01")], list).await.status, 400);
}

#[tokio::test]
async fn the_client_of_rmcp_in_both_ways() {
    let server = serve(Options::default()).await;
    let discover = || ClientLifecycleMode::Discover { preferred_versions: vec![ProtocolVersion::V_2026_07_28] };
    let auto = || ClientLifecycleMode::Auto {
        preferred_versions: vec![ProtocolVersion::V_2026_07_28],
        legacy_version: None,
    };
    for (mode, version) in [
        (discover(), NEW),
        (auto(), NEW),
        (ClientLifecycleMode::Initialize, "2025-06-18"),
        (ClientLifecycleMode::Initialize, "2025-11-25"),
    ] {
        let client = server.client(KEY, mode, version).await;
        let tools = client.list_all_tools().await.unwrap();
        assert_eq!(tools.len(), 5, "{version}");
        let arguments = json!({ "a": 40, "b": 2 }).as_object().cloned().unwrap();
        let result = client.call_tool(CallToolRequestParams::new("add").with_arguments(arguments)).await.unwrap();
        assert_eq!(result.structured_content, Some(json!({ "sum": 42 })));
        assert_eq!(result.is_error, Some(false));
        let wrong = client.call_tool(CallToolRequestParams::new("add")).await.unwrap();
        assert_eq!(wrong.is_error, Some(true));
        let unknown = client.call_tool(CallToolRequestParams::new("none")).await;
        assert!(matches!(&unknown, Err(ServiceError::McpError(error)) if error.code.0 == -32602), "{unknown:?}");
        client.cancel().await.unwrap();
    }
}

// ---------------------------------------------------------------- tools

#[tokio::test]
async fn a_tool_that_is_not_allowed_does_not_exist() {
    let server = serve(Options::default()).await;
    let bearer = format!("Bearer {OTHER}");
    let list = server.modern(&[("Authorization", &bearer)], "tools/list", json!({})).await.json();
    let names: Vec<_> =
        list["result"]["tools"].as_array().unwrap().iter().map(|tool| tool["name"].clone()).collect();
    assert_eq!(names, ["get_status", "add", "wait", "refuse"]);

    let without_date = |mut reply: Reply| {
        reply.headers.remove("date");
        reply
    };
    let hidden = without_date(server.call(OTHER, "read_note", json!({ "id": 1 })).await);
    let unknown = without_date(server.call(OTHER, "no_such", json!({ "id": 1 })).await);
    assert_eq!(hidden, unknown);
    assert_eq!(
        hidden.json(),
        json!({ "jsonrpc": "2.0", "id": 7, "error": { "code": -32602, "message": "Unknown tool" } })
    );
    assert_eq!(server.count.both(), (0, 0), "nothing was opened for it");
    // The records tell them apart, without the name that was made up.
    assert_eq!(server.app.calls(), ["second read_note forbidden", "second  unknown"]);
}

#[tokio::test]
async fn tools_answer_and_are_recorded() {
    let server = serve(Options::default()).await;
    assert_eq!(
        told(&server.call(KEY, "read_note", json!({ "q": "SECRET" })).await),
        (format!("first:{}", KEY.len()), false)
    );
    assert_eq!(told(&server.call(KEY, "refuse", json!({})).await), ("There is no such note.".into(), true));
    let (text, error) = told(&server.call(KEY, "add", json!({ "a": "SECRET", "b": 101, "c": 1 })).await);
    assert!(error);
    assert_eq!(
        text,
        "Wrong arguments: the arguments can only have `a`, `b`; `a` has to be of type integer; `b` has to be at most 100."
    );
    assert_eq!(
        told(&server.call(KEY, "add", json!({ "a": i64::MAX, "b": 1 })).await).0,
        format!("{{\"sum\":{}}}", i64::MAX)
    );
    assert_eq!(told(&server.call(KEY, "add", json!({ "a": 1.0, "b": -1e3 })).await).0, "{\"sum\":-999}");
    assert_eq!(
        server.app.calls(),
        ["first read_note ok k3x9", "first refuse error", "first add arguments", "first add ok", "first add ok"]
    );
    server.app.set(KEY, "First", b"damaged");
    assert_eq!(
        told(&server.call(KEY, "read_note", json!({})).await),
        ("The key does not open the library.".into(), true)
    );
    assert_eq!(server.app.calls(), ["first read_note error k3x9"]);
}

#[tokio::test]
async fn a_slow_tool_is_not_waited_for() {
    let server =
        serve(Options { tool_time: Duration::from_millis(200), max_running: 1, ..Options::default() }).await;
    // The second waits for the place of the first, and its time runs as well.
    let (first, second) = tokio::join!(server.call(KEY, "wait", json!({})), server.call(KEY, "wait", json!({})));
    for reply in [first, second] {
        assert_eq!(
            told(&reply),
            ("This took longer than 0 seconds. Ask for less, or try again later.".into(), true)
        );
    }
    assert_eq!(server.app.calls(), ["first wait slow", "first wait slow"]);
    // The tool noticed, so its place is free again.
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(server.stopped.load(SeqCst));
    assert_eq!(told(&server.call(KEY, "add", json!({ "a": 1, "b": 1 })).await).0, "{\"sum\":2}");
}

#[tokio::test]
async fn a_client_that_leaves_stops_the_tool() {
    let server = serve(Options::default()).await;
    let body =
        json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "wait" } }).to_string();
    let request = format!(
        "POST /mcp HTTP/1.1\r\nHost: localhost\r\nAccept: application/json, text/event-stream\r\n\
         Content-Type: application/json\r\nAuthorization: Bearer {KEY}\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let mut stream = TcpStream::connect(server.at).unwrap();
    stream.write_all(request.as_bytes()).unwrap();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(!server.stopped.load(SeqCst));
    drop(stream);
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(server.stopped.load(SeqCst));
    assert_eq!(server.app.calls(), ["first wait cancelled"]);
}

#[test]
fn tools_with_mistakes_are_refused_at_the_start() {
    let app = Arc::new(App::default());
    let run = || -> Arc<Run<Opened>> { Arc::new(|_, _| Ok(Answer::text(""))) };
    let object = json!({ "type": "object" });
    let add = |name, schema| Endpoint::new(app.clone(), |_, _| Err(String::new())).tool(tool(name, schema, run()));
    assert!(add("a.b-c_D9", object.clone()).is_ok());
    for name in ["", "a b", "名", "get_status"] {
        assert!(add(name, object.clone()).is_err(), "{name}");
    }
    for schema in [json!({}), json!({ "type": "array" }), json!({ "type": "object", "oneOf": [] })] {
        assert!(add("a", schema).is_err());
    }
}

// ---------------------------------------------------------------- opened keys

#[tokio::test]
async fn a_key_is_opened_once_and_erased_when_it_is_gone() {
    let server = serve(Options::default()).await;
    let read = async || told(&server.call(KEY, "read_note", json!({})).await);
    server.modern(&[], "tools/list", json!({})).await;
    assert_eq!(server.count.both(), (0, 0), "not before it is needed");
    let _ = tokio::join!(read(), read(), read(), read());
    assert_eq!(server.count.both(), (1, 0));

    server.app.set(KEY, "First", b"new");
    server.modern(&[], "tools/list", json!({})).await;
    assert_eq!(server.count.both(), (1, 1), "wrapped anew: the old one is erased at the next request of any kind");
    read().await;
    assert_eq!(server.count.both(), (2, 1));

    server.app.agents.lock().unwrap().remove(&hash(KEY));
    assert_eq!(server.modern(&[], "tools/list", json!({})).await.status, 401);
    assert_eq!(server.count.both(), (2, 2), "removed");
    assert!(server.sessions.is_empty());

    server.app.set(KEY, "First", b"new");
    read().await;
    server.sessions.forget(&hash(KEY));
    assert_eq!(server.count.both(), (3, 3), "the application said so");
}

#[tokio::test]
async fn the_endpoint_erases_without_another_request() {
    let server = serve(Options { idle: Duration::from_millis(300), ..Options::default() }).await;
    server.call(KEY, "read_note", json!({})).await;
    assert_eq!(server.count.both(), (1, 0));
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert_eq!(server.count.both(), (1, 1));
}

const MINUTES: Duration = Duration::from_secs(60);

fn open(sessions: &Sessions<Opened>, count: &Arc<Count>, key: u8, wrapped: &[u8]) {
    let session = sessions.enter(&[key; 32], wrapped);
    let opened = session.open(|| {
        count.opened.fetch_add(1, SeqCst);
        Ok::<_, ()>(Opened { count: count.clone(), secret: String::new() })
    });
    assert!(opened.is_ok());
}

#[tokio::test(start_paused = true)]
async fn ten_minutes_after_the_last_request() {
    let count = Arc::new(Count::default());
    let sessions = Sessions::new(MINUTES * 10, 8);
    open(&sessions, &count, 1, b"a");
    tokio::time::sleep(MINUTES * 9).await;
    open(&sessions, &count, 2, b"a");
    open(&sessions, &count, 1, b"a");
    tokio::time::sleep(MINUTES * 10 - Duration::from_millis(5)).await;
    assert_eq!(count.both(), (2, 0), "every request starts the time again");
    open(&sessions, &count, 2, b"a");
    tokio::time::sleep(Duration::from_millis(10)).await;
    assert_eq!(count.both(), (2, 1), "each has its own time");
    tokio::time::sleep(MINUTES * 10).await;
    assert_eq!((count.both(), sessions.len()), ((2, 2), 0));
    // The timer ended with the last one, and starts again.
    open(&sessions, &count, 1, b"a");
    tokio::time::sleep(MINUTES * 11).await;
    assert_eq!(count.both(), (3, 3));
}

#[tokio::test(start_paused = true)]
async fn erased_at_once() {
    let count = Arc::new(Count::default());
    let sessions = Sessions::new(MINUTES * 10, 2);
    open(&sessions, &count, 1, b"a");
    open(&sessions, &count, 1, b"b");
    assert_eq!(count.both(), (2, 1), "wrapped changed");
    sessions.forget(&[1; 32]);
    assert_eq!(count.both(), (2, 2), "forgotten");

    for key in 1..=3 {
        open(&sessions, &count, key, b"a");
        tokio::time::advance(Duration::from_secs(1)).await;
    }
    assert_eq!((count.both(), sessions.len()), ((5, 3), 2), "no more than two");
    open(&sessions, &count, 1, b"a");
    assert_eq!(count.opened.load(SeqCst), 6, "the oldest had to go");

    // Whoever works with it finishes; then it is gone, although the key was forgotten long ago.
    let session = sessions.enter(&[1; 32], b"a");
    let held = session.open(|| Err::<Opened, _>(())).ok();
    drop(session);
    let before = count.erased.load(SeqCst);
    sessions.forget(&[1; 32]);
    assert_eq!(count.erased.load(SeqCst), before);
    drop(held);
    assert_eq!(count.erased.load(SeqCst), before + 1);
    drop(sessions);
    assert_eq!(count.opened.load(SeqCst), count.erased.load(SeqCst), "nothing outlives the endpoint");
}

#[tokio::test]
async fn at_the_same_time_it_is_opened_once() {
    let count = Arc::new(Count::default());
    let sessions = Sessions::new(MINUTES, 8);
    let barrier = Arc::new(Barrier::new(8));
    let all: Vec<_> = (0..8)
        .map(|_| {
            let (sessions, count, barrier) = (sessions.clone(), count.clone(), barrier.clone());
            tokio::task::spawn_blocking(move || {
                let session = sessions.enter(&[1; 32], b"a");
                barrier.wait();
                let opened = session.open(|| {
                    std::thread::sleep(Duration::from_millis(50));
                    count.opened.fetch_add(1, SeqCst);
                    Ok::<_, ()>(Opened { count: count.clone(), secret: String::new() })
                });
                assert!(opened.is_ok());
            })
        })
        .collect();
    for one in all {
        one.await.unwrap();
    }
    assert_eq!(count.both(), (1, 0));
    // A failure is not kept.
    let session = sessions.enter(&[2; 32], b"a");
    assert!(session.open(|| Err::<Opened, _>("no")).is_err());
    assert!(session.open(|| Ok::<_, ()>(Opened { count: count.clone(), secret: String::new() })).is_ok());
}

// ---------------------------------------------------------------- logs

#[derive(Clone, Default)]
struct Log(Arc<Mutex<Vec<u8>>>);

impl Write for Log {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// On one thread, so that everything the server logs comes here.
async fn logged(level: tracing_subscriber::filter::LevelFilter) -> String {
    let log = Log::default();
    let writer = log.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(level)
        .with_ansi(false)
        .with_writer(move || writer.clone())
        .finish();
    let dispatch = tracing_subscriber::util::SubscriberInitExt::set_default(subscriber);
    let server = serve(Options::default()).await;
    server.app.set(KEY, "First", b"WRAPPED");
    server.call(KEY, "read_note", json!({ "q": "SECRET" })).await;
    server.call(KEY, "add", json!({ "a": "SECRET" })).await;
    server.call(KEY, "SECRET", json!({})).await;
    server.call("ym_wrong", "add", json!({})).await;
    let body = br#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
    server.send("POST", &format!("/mcp?key={KEY}"), &[("Cookie", KEY), ("X-Api-Key", KEY)], body).await;
    server.send("POST", "/mcp", &[], b"{\"SECRET\":").await;
    drop(dispatch);
    let bytes = log.0.lock().unwrap().clone();
    String::from_utf8(bytes).unwrap()
}

/// `tracing` decides for the whole process what is worth logging, so the other
/// tests would disturb this one.
#[test]
fn no_key_in_any_log() {
    let alone = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "no_key_in_any_log_alone", "--ignored"])
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&alone.stdout);
    assert!(alone.status.success() && said.contains("1 passed"), "{said}");
}

#[tokio::test]
#[ignore = "run by no_key_in_any_log"]
async fn no_key_in_any_log_alone() {
    use tracing_subscriber::filter::LevelFilter;
    let hex: String = hash(KEY).iter().map(|byte| format!("{byte:02x}")).collect();
    let all = logged(LevelFilter::TRACE).await;
    assert!(all.contains("received request payload"), "the test sees the log of rmcp");
    for secret in [&KEY[3..], "ym_", &hex, "WRAPPED", &format!("{:?}", &hash(KEY)[..4])[1..10]] {
        assert!(!all.contains(secret), "{secret}");
    }
    // Content is there at `trace`, as the documentation of the module says, and not above.
    assert!(all.contains("SECRET"));
    let debug = logged(LevelFilter::DEBUG).await;
    assert!(debug.contains("received request") && !debug.contains("SECRET"));
}

/// Whoever is still sending when it is refused gets to the end of that, and
/// then the answer, instead of a connection that breaks.
#[tokio::test(flavor = "multi_thread")]
async fn a_refusal_waits_for_the_rest() {
    let server = serve(Options::default()).await;
    let at = server.at;
    let refused = move |announced: usize| -> std::io::Result<String> {
        let head = "POST /mcp HTTP/1.1\r\nHost: x\r\nConnection: close\r\nAuthorization: Bearer ym_wrong\r\n";
        let mut stream = TcpStream::connect(at)?;
        write!(stream, "{head}Content-Length: {announced}\r\n\r\n")?;
        for _ in 0..4 {
            std::thread::sleep(Duration::from_millis(30));
            stream.write_all(&[b' '; 5_000])?;
        }
        let mut answer = Vec::new();
        // What comes after the answer does not matter.
        let _ = stream.read_to_end(&mut answer);
        Ok(String::from_utf8_lossy(&answer).lines().next().unwrap_or_default().to_owned())
    };
    let answers = tokio::task::spawn_blocking(move || (0..5).map(|_| refused(20_000)).collect::<Vec<_>>());
    for answer in answers.await.unwrap() {
        assert_eq!(answer.unwrap(), "HTTP/1.1 401 Unauthorized");
    }
    // But not for ever: one that never comes, and not for much.
    let start = std::time::Instant::now();
    let answer = tokio::task::spawn_blocking(move || refused(20_001)).await.unwrap().unwrap();
    assert!(answer.contains("401") && start.elapsed() < Duration::from_secs(3), "{answer} {:?}", start.elapsed());
}
