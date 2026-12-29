//! Through the routes, as a device sees them.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::Arc;

use axum::http::HeaderMap;
use serde_json::{json, Value};

use super::*;
use crate::cursor::encode_cursor;
use crate::http::{router, HttpHost};
use crate::storage::SqliteStore;
use crate::types::BlobPolicy;

const DAY: i64 = 24 * 60 * 60 * 1000;
const MAX: usize = 300_000;

/// Whoever the header names, each with documents and files of their own.
struct Users {
    now: Arc<AtomicI64>,
}

impl Host for Users {
    type Ctx = String;

    fn authorize(&self, user: &String, doc_id: &str, _action: Action) -> bool {
        doc_id.split('/').next() == Some(user)
    }

    fn blob_owner(&self, user: &String, _action: Action) -> Option<String> {
        Some(user.clone())
    }

    fn document_owner(&self, doc_id: &str) -> Option<String> {
        doc_id.split_once('/').map(|(user, _)| user.into())
    }

    fn blob_policy(&self, _owner: &str) -> BlobPolicy {
        BlobPolicy { max_blob_bytes: MAX as u64, ..BlobPolicy::default() }
    }

    fn now(&self) -> i64 {
        self.now.load(Ordering::Relaxed)
    }
}

impl HttpHost for Users {
    fn context(&self, headers: &HeaderMap) -> Result<String> {
        let user = headers.get("x-user").and_then(|user| user.to_str().ok());
        user.map(Into::into).ok_or_else(|| Error::new(ErrorCode::Unauthenticated, "Who are you?"))
    }

    fn document(&self, user: &String, doc_id: String) -> String {
        format!("{user}/{doc_id}")
    }
}

/// A directory that is gone after the test.
struct Folder(PathBuf);

impl Folder {
    fn new() -> Self {
        static NUMBER: AtomicU64 = AtomicU64::new(0);
        let number = NUMBER.fetch_add(1, Ordering::Relaxed);
        Self(std::env::temp_dir().join(format!("yueditor-blobs-{}-{number}", std::process::id())))
    }

    fn store(&self) -> DiskStore {
        DiskStore::open(&self.0).unwrap()
    }

    /// The files of a folder in it.
    fn list(&self, folder: &str) -> Vec<String> {
        let Ok(files) = std::fs::read_dir(self.0.join(folder)) else { return Vec::new() };
        files.map(|file| file.unwrap().file_name().into_string().unwrap()).collect()
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Server {
    core: Arc<ServerCore<SqliteStore, Users>>,
    now: Arc<AtomicI64>,
    address: SocketAddr,
}

impl Server {
    fn new(blobs: Blobs) -> Self {
        Self::with(SqliteStore::open(":memory:").unwrap(), Some(blobs))
    }

    fn with(storage: SqliteStore, blobs: Option<Blobs>) -> Self {
        let now = Arc::new(AtomicI64::new(1_800_000_000_000));
        let mut core = ServerCore::new(storage, Users { now: now.clone() });
        if let Some(blobs) = blobs {
            core = core.with_blobs(blobs).unwrap();
        }
        let core = Arc::new(core);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let routes = axum::Router::new().nest("/api", router(core.clone()));
        std::thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread().enable_io().build().unwrap();
            runtime.block_on(async {
                let listener = tokio::net::TcpListener::from_std(listener).unwrap();
                axum::serve(listener, routes).await.unwrap();
            });
        });
        Self { core, now, address }
    }

    fn request(&self, user: &str, method: &str, path: &str, body: &[u8]) -> (u16, Vec<u8>) {
        let headers = format!("x-user: {user}\r\ncontent-type: application/json\r\n");
        send(self.address, method, &format!("/api/{path}"), &headers, body)
    }

    fn ask(&self, user: &str, route: &str, names: &[&str]) -> Value {
        let body = json!({ "names": names }).to_string();
        let (status, answer) = self.request(user, "POST", &format!("blobs/{route}"), body.as_bytes());
        assert_eq!(status, 200, "{}", String::from_utf8_lossy(&answer));
        serde_json::from_slice(&answer).unwrap()
    }

    /// The names that are missing.
    /// Sorted: a bucket is asked for all at once, and answers in any order.
    fn missing(&self, user: &str, route: &str, names: &[&str]) -> Vec<String> {
        let answer = self.ask(user, route, names);
        let missing = answer["missing"].as_array().unwrap().iter();
        let mut names: Vec<String> =
            missing.map(|one| one["name"].as_str().or(one.as_str()).unwrap().into()).collect();
        names.sort();
        names
    }

    fn put(&self, user: &str, name: &str, body: &[u8]) -> u16 {
        self.request(user, "PUT", &format!("blobs/{name}"), body).0
    }

    /// A block that names files, or with `None` its deletion.
    fn push(&self, user: &str, block: &str, blobs: Option<Value>) {
        static NUMBER: AtomicU64 = AtomicU64::new(0);
        let info = self.request(user, "GET", "docs/d/changes", &[]).1;
        let pull: Value = serde_json::from_slice(&info).unwrap();
        let here = pull["changes"].as_array().and_then(|all| all.iter().find(|change| change["id"] == block));
        let base = here.map_or(Value::Null, |change| change["hash"].clone());
        let change = match blobs {
            Some(blobs) => json!({ "op": "put", "id": block, "baseHash": base, "after": null,
                "block": { "id": block, "type": "sealed", "props": { "v": 1, "c": "AA==", "blobs": blobs } } }),
            None => json!({ "op": "delete", "id": block, "baseHash": base }),
        };
        let push_id = format!("push-{}", NUMBER.fetch_add(1, Ordering::Relaxed));
        let cursor = pull["cursor"].as_str().unwrap();
        let body = json!({ "v": 1, "model": "blocks/v1", "pushId": push_id, "base": cursor, "changes": [change] });
        let (status, answer) = self.request(user, "POST", "docs/d/push", body.to_string().as_bytes());
        let answer = String::from_utf8(answer).unwrap();
        assert!(status == 200 && answer.contains("\"ok\""), "{status} {answer}");
    }

    fn later(&self, days: i64) {
        self.now.fetch_add(days * DAY, Ordering::Relaxed);
    }
}

fn send(to: SocketAddr, method: &str, target: &str, headers: &str, body: &[u8]) -> (u16, Vec<u8>) {
    let mut stream = TcpStream::connect(to).unwrap();
    let head = format!(
        "{method} {target} HTTP/1.1\r\nhost: {to}\r\nconnection: close\r\ncontent-length: {}\r\n{headers}\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).unwrap();
    stream.write_all(body).unwrap();
    let mut answer = Vec::new();
    stream.read_to_end(&mut answer).unwrap();
    let end = answer.windows(4).position(|four| four == b"\r\n\r\n").unwrap();
    let status = String::from_utf8_lossy(&answer[9..12]).parse().unwrap();
    (status, answer.split_off(end + 4))
}

fn name(number: usize) -> String {
    format!("{number:064x}")
}

#[test]
fn files_on_disk() {
    let folder = Folder::new();
    let server = Server::new(Blobs::new(folder.store()));
    let info: Value = serde_json::from_slice(&server.request("ann", "GET", "docs/d/info", &[]).1).unwrap();
    assert_eq!((&info["features"]["blobs"], &info["limits"]["maxBlobBytes"]), (&json!(true), &json!(MAX)));

    let (a, b) = (name(10), name(11));
    let address = format!("blobs/{a}");
    let missing = json!({ "missing": [{ "name": a, "url": address }] });
    assert_eq!(server.ask("ann", "check", &[&a, &a]), missing, "each name once");
    // More than one part, and not a whole number of them.
    let file: Vec<u8> = (0..200_001u32).map(|n| (n % 251) as u8).collect();
    assert_eq!(server.put("ann", &a, &file), 204);
    assert_eq!(server.put("ann", &a, &file), 204, "once more is fine");
    assert_eq!(server.put("ann", &name(12), &[]), 204, "and so is an empty one");
    assert_eq!(server.ask("ann", "check", &[&a, &name(12)]), json!({ "missing": [] }));
    assert_eq!(server.ask("ann", "stored", &[&a, &b]), json!({ "missing": [b] }));
    let links = json!({ "links": [{ "name": a, "url": address }], "missing": [b] });
    assert_eq!(server.ask("ann", "links", &[&a, &b]), links);
    assert_eq!(server.request("ann", "GET", &address, &[]), (200, file));
    assert_eq!(server.request("ann", "GET", &format!("blobs/{b}"), &[]).0, 404);

    // Too large: read to its end, and nothing stays.
    assert_eq!(server.put("ann", &b, &vec![1; MAX]), 204);
    assert_eq!(server.put("ann", &name(13), &vec![1; MAX + 1]), 413);
    assert_eq!(server.put("ann", &name(13), &vec![1; MAX * 20]), 413);
    assert_eq!(server.missing("ann", "check", &[&name(13)]), [name(13)]);
    assert_eq!((folder.list("ann").len(), folder.list(".parts").len()), (3, 0));

    // The disk lost one, and has half of another.
    std::fs::remove_file(folder.0.join("ann").join(&a)).unwrap();
    std::fs::write(folder.0.join("ann").join(&b), "half").unwrap();
    assert_eq!(server.missing("ann", "check", &[&a, &b]), [a.as_str(), &b]);
    assert_eq!(server.missing("ann", "links", &[&a, &b]), [a.as_str(), &b]);
    assert_eq!(server.request("ann", "GET", &address, &[]).0, 404);
}

#[test]
fn an_upload_that_breaks_off_leaves_nothing() {
    let folder = Folder::new();
    let server = Server::new(Blobs::new(folder.store()));
    let mut stream = TcpStream::connect(server.address).unwrap();
    let head =
        format!("PUT /api/blobs/{} HTTP/1.1\r\nhost: a\r\nx-user: ann\r\ncontent-length: 9\r\n\r\nhalf", name(1));
    stream.write_all(head.as_bytes()).unwrap();
    let wait = |files: usize| {
        let there = || {
            (0..500).any(|_| {
                std::thread::sleep(std::time::Duration::from_millis(10));
                folder.list(".parts").len() == files
            })
        };
        assert!(there(), "not {files} files");
    };
    wait(1);
    drop(stream);
    wait(0);
    assert_eq!(server.missing("ann", "check", &[&name(1)]), [name(1)]);
}

#[test]
fn only_names_and_only_so_many() {
    let folder = Folder::new();
    let server = Server::new(Blobs::new(folder.store()));
    let long = "a".repeat(65);
    let upper = "A".repeat(64);
    let dots = format!("{}..", "a".repeat(62));
    for bad in ["..", "", "a", "../../etc/passwd", &long, &long[..63], &upper, &dots] {
        for route in ["check", "stored", "links"] {
            let body = json!({ "names": [bad] }).to_string();
            assert_eq!(server.request("ann", "POST", &format!("blobs/{route}"), body.as_bytes()).0, 400, "{bad}");
        }
    }
    for bad in ["..", "%2e%2e", "..%2f..%2fx", "a", &long, &upper, &dots, &"%61".repeat(64)] {
        assert_eq!(server.put("ann", bad, b"x"), 400, "{bad}");
        assert_eq!(server.request("ann", "GET", &format!("blobs/{bad}"), &[]).0, 400, "{bad}");
    }
    for body in ["", "[]", "{}", "{\"names\":\"a\"}", "{\"names\":[1]}"] {
        assert_eq!(server.request("ann", "POST", "blobs/check", body.as_bytes()).0, 400, "{body}");
    }
    let names: Vec<String> = (0..=MAX_NAMES).map(name).collect();
    let body = |names: &[String]| json!({ "names": names }).to_string();
    assert_eq!(server.request("ann", "POST", "blobs/check", body(&names).as_bytes()).0, 413);
    assert_eq!(server.request("ann", "POST", "blobs/check", body(&names[1..]).as_bytes()).0, 200);

    assert_eq!(send(server.address, "GET", &format!("/api/blobs/{}", name(1)), "", &[]).0, 401);
    assert_eq!(server.request("ann", "DELETE", &format!("blobs/{}", name(1)), &[]).0, 400);
    assert_eq!(server.request("ann", "GET", &format!("blobs/{}/x", name(1)), &[]).0, 404);

    let without = Server::with(SqliteStore::open(":memory:").unwrap(), None);
    assert_eq!(without.request("ann", "POST", "blobs/check", b"{\"names\":[]}").0, 404);
    assert!(!String::from_utf8(without.request("ann", "GET", "docs/d/info", &[]).1).unwrap().contains("lob"));
}

#[test]
fn nobody_sees_the_files_of_others() {
    let folder = Folder::new();
    let server = Server::new(Blobs::new(folder.store()));
    let a = name(1);
    assert_eq!(server.put("ann", &a, b"of Ann"), 204);
    // The same name, as if they had the same key: it is not there for them.
    for user in ["bob", "Ann", "../ann", "ann/", "."] {
        for route in ["check", "stored", "links"] {
            assert_eq!(server.missing(user, route, &[&a]), [a.as_str()], "{user}");
        }
        assert_eq!(server.request(user, "GET", &format!("blobs/{a}"), &[]).0, 404);
        assert_eq!(server.put(user, &a, user.as_bytes()), 204);
        assert_eq!(server.request(user, "GET", &format!("blobs/{a}"), &[]), (200, user.into()));
    }
    assert_eq!(server.request("ann", "GET", &format!("blobs/{a}"), &[]), (200, b"of Ann".into()));
    assert_eq!(folder.list("").len(), 7, "{:?}", folder.list(""));

    // What Bob writes does not keep a file of Ann.
    server.push("bob", "b", Some(json!([a])));
    server.later(8);
    server.core.clean_blobs().unwrap();
    assert_eq!((folder.list("ann").len(), folder.list("bob").len()), (0, 1));
}

#[test]
fn cleans_up_what_no_block_names() {
    let folder = Folder::new();
    let server = Server::new(Blobs::new(folder.store()));
    let names: Vec<String> = (0..8).map(name).collect();
    let [named, dropped, replaced, lonely, checked, sent, odd, late] = &names[..] else { unreachable!() };
    for name in &names[..7] {
        assert_eq!(server.put("ann", name, b"x"), 204);
    }
    server.push("ann", "one", Some(json!([named, dropped])));
    server.push("ann", "two", Some(json!([dropped])));
    server.push("ann", "three", Some(json!([replaced])));
    // Others may write anything there.
    server.push("ann", "four", Some(json!([7, null, "..", { "a": odd }, odd])));
    server.push("ann", "five", Some(json!({ "not": "a list" })));
    server.push("ann", "three", Some(json!([])));
    server.push("ann", "one", Some(json!([named])));
    server.push("ann", "two", None);
    assert_eq!(server.core.clean_blobs().unwrap(), 0, "too new");
    server.later(5);
    assert_eq!(server.missing("ann", "check", &[checked]), [""; 0]);
    assert_eq!(server.put("ann", sent, b"x"), 204);
    server.later(3);
    assert_eq!(server.put("ann", late, b"x"), 204);
    assert_eq!(server.core.clean_blobs().unwrap(), 3);
    let mut left = folder.list("ann");
    left.sort();
    assert_eq!(left, [named, checked, sent, odd, late].map(|name| name.as_str()));
    assert_eq!(
        server.missing("ann", "links", &[dropped, replaced, lonely, named]),
        [dropped.as_str(), replaced, lonely]
    );
    server.later(5);
    assert_eq!(server.core.clean_blobs().unwrap(), 2);
    server.core.delete_document("ann/d").unwrap();
    server.later(8);
    assert_eq!(server.core.clean_blobs().unwrap(), 3);
    assert_eq!(folder.list("ann").len(), 0);
    assert!(server.core.storage.blob_owners().unwrap().is_empty());
}

#[test]
fn many_files_and_many_blocks() {
    let folder = Folder::new();
    let server = Server::new(Blobs::new(folder.store()));
    let count = STEP * 2 + 10;
    let put = |number: usize| {
        let id = format!("b{number}");
        let block = json!({ "id": id, "type": "sealed", "props": { "blobs": [name(number * 2)] } });
        json!({ "op": "put", "id": id, "baseHash": null, "after": null, "block": block })
    };
    let changes: Vec<Value> = (0..count / 2).map(put).collect();
    let body =
        json!({ "v": 1, "model": "blocks/v1", "pushId": "many", "base": encode_cursor(0), "changes": changes });
    server.core.push(&"ann".into(), "ann/d", &body.to_string()).unwrap();
    // Afterwards, for the push not to have used them.
    for number in 0..count {
        let row = BlobRow { name: name(number), store: "disk".into(), size: Some(1), used_at: 1 };
        server.core.storage.put_blob("ann", &row).unwrap();
    }
    assert_eq!(server.core.clean_blobs().unwrap(), count / 2);
    let left = server.core.storage.unused_blobs("ann", i64::MAX, ("", ""), count).unwrap();
    assert!(
        left.len() == count / 2 && left.iter().all(|row| usize::from_str_radix(&row.name, 16).unwrap() % 2 == 0)
    );
}

#[test]
fn a_push_during_the_cleaning_keeps_its_file() {
    let folder = Folder::new();
    let server = Server::new(Blobs::new(folder.store()));
    let a = name(1);
    assert_eq!(server.put("ann", &a, b"x"), 204);
    server.later(8);
    let before = server.core.host.now() - 7 * DAY;
    let store = server.core.blobs.as_ref().unwrap().current();
    // The cleaning has read all blocks: none names the file.
    server.push("ann", "one", Some(json!([a])));
    assert!(!server.core.delete_blob("ann", &a, store, before).unwrap());
    assert_eq!(folder.list("ann"), [a.as_str()]);

    // While it is being deleted, it does not come back either.
    server.later(8);
    let held = server.core.blobs.as_ref().unwrap().hold("ann", &a);
    assert!(held.is_some());
    assert_eq!(server.put("ann", &a, b"x"), 409);
    drop(held);
    assert_eq!(server.put("ann", &a, b"x"), 204);
}

#[test]
fn a_document_of_nobody_stops_the_cleaning() {
    let folder = Folder::new();
    let server = Server::new(Blobs::new(folder.store()));
    assert_eq!(server.put("ann", &name(1), b"x"), 204);
    assert_eq!(server.core.read_blob("ann", &name(1), 1).unwrap(), b"x");
    server.core.write_blob("ann", &name(1), b"stays as it is").unwrap();
    server.core.write_blob("ann", &name(2), b"from here").unwrap();
    assert_eq!(server.core.read_blob("ann", &name(2), 9).unwrap(), b"from here");
    assert_eq!(server.core.read_blob("ann", &name(1), 1).unwrap(), b"x");
    assert_eq!(server.core.write_blob("ann", "../x", b"").unwrap_err().code, ErrorCode::BadRequest);
    server.later(8);
    let body = json!({ "v": 1, "model": "blocks/v1", "pushId": "p", "base": encode_cursor(0), "changes": [
        { "op": "put", "id": "a", "baseHash": null, "after": null, "block": { "id": "a", "type": "x", "props": {} } }] });
    server.core.push(&"stray".into(), "stray", &body.to_string()).unwrap();
    assert!(server.core.clean_blobs().is_err());
    assert_eq!(folder.list("ann").len(), 2);
}

#[cfg(feature = "s3")]
mod s3 {
    use std::collections::BTreeMap;
    use std::io::{BufRead, BufReader};

    use super::super::s3::tests::{accepts, options, SECRET};
    use super::*;

    /// As much of S3 as is used, for one bucket in path style.
    #[derive(Default)]
    struct Bucket {
        files: Mutex<BTreeMap<String, Vec<u8>>>,
        refuses_to_delete: std::sync::atomic::AtomicBool,
    }

    impl Bucket {
        fn open() -> (Arc<Self>, SocketAddr) {
            let bucket = Arc::new(Self::default());
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let all = bucket.clone();
            std::thread::spawn(move || {
                for stream in listener.incoming() {
                    let bucket = all.clone();
                    std::thread::spawn(move || bucket.answer(stream.unwrap()));
                }
            });
            (bucket, address)
        }

        fn answer(&self, stream: TcpStream) {
            let mut stream = BufReader::new(stream);
            let mut lines = Vec::new();
            loop {
                let mut line = String::new();
                if stream.read_line(&mut line).unwrap() == 0 {
                    return;
                }
                if line.trim().is_empty() {
                    break;
                }
                lines.push(line.trim().to_string());
            }
            let header = |name: &str| {
                let of = |line: &String| {
                    line.split_once(": ").map(|(key, value)| (key.to_lowercase(), value.to_string()))
                };
                lines
                    .iter()
                    .filter_map(of)
                    .find(|(key, _)| key == name)
                    .map(|(_, value)| value)
                    .unwrap_or_default()
            };
            let mut body = vec![0; header("content-length").parse().unwrap_or(0)];
            stream.read_exact(&mut body).unwrap();
            let [method, target, _] = lines[0].split(' ').collect::<Vec<_>>()[..] else { panic!("{}", lines[0]) };
            let path = target.split('?').next().unwrap();
            let mut files = self.files.lock().unwrap();
            let (status, body) = if !accepts(method, target, &header("host"), SECRET) {
                (403, b"<Error><Code>SignatureDoesNotMatch</Code></Error>".to_vec())
            } else if !path.starts_with("/examplebucket/") {
                (404, b"<Error><Code>NoSuchBucket</Code></Error>".to_vec())
            } else {
                match method {
                    "PUT" => {
                        files.insert(path.into(), body);
                        (200, Vec::new())
                    }
                    "DELETE" if self.refuses_to_delete.load(Ordering::Relaxed) => (503, Vec::new()),
                    "DELETE" => {
                        files.remove(path);
                        (204, Vec::new())
                    }
                    _ => match files.get(path) {
                        Some(file) => (200, file.clone()),
                        None => (404, b"<Error><Code>NoSuchKey</Code></Error>".to_vec()),
                    },
                }
            };
            let length = body.len();
            let head = format!("HTTP/1.1 {status} X\r\ncontent-length: {length}\r\nconnection: close\r\n\r\n");
            let stream = stream.get_mut();
            stream.write_all(head.as_bytes()).unwrap();
            if method != "HEAD" {
                stream.write_all(&body).unwrap();
            }
        }

        fn paths(&self) -> Vec<String> {
            self.files.lock().unwrap().keys().cloned().collect()
        }
    }

    fn store(address: SocketAddr) -> S3Store {
        S3Store::new(S3Options { prefix: "my notes".into(), ..options(&format!("http://{address}"), true) })
            .unwrap()
    }

    /// With an address from the server, and nothing else.
    fn direct(method: &str, url: &Value, body: &[u8]) -> (u16, Vec<u8>) {
        let url = url.as_str().unwrap().strip_prefix("http://").unwrap();
        let (host, path) = url.split_once('/').unwrap();
        send(host.parse().unwrap(), method, &format!("/{path}"), "", body)
    }

    #[test]
    fn files_in_a_bucket() {
        let (bucket, address) = Bucket::open();
        let server = Server::new(Blobs::new(store(address)));
        let (a, b) = (name(10), name(11));
        let answer = server.ask("ann", "check", &[&a, &b]);
        let url = &answer["missing"][0]["url"];
        // Not there before it is sent, and not known before it is told.
        assert_eq!(server.missing("ann", "stored", &[&a, &b]), [a.as_str(), &b]);
        assert_eq!(direct("PUT", url, b"in the cloud").0, 200);
        assert_eq!(bucket.paths(), [format!("/examplebucket/my%20notes/ann/{a}")]);
        assert_eq!(server.missing("ann", "links", &[&a]), [a.as_str()]);
        assert_eq!(server.ask("ann", "stored", &[&a, &b]), json!({ "missing": [b] }));
        assert_eq!(server.missing("ann", "check", &[&a, &b]), [b.as_str()]);

        let answer = server.ask("ann", "links", &[&a, &b]);
        assert_eq!(answer["missing"], json!([b]));
        let url = &answer["links"][0]["url"];
        assert_eq!(direct("GET", url, &[]), (200, b"in the cloud".into()));
        // An address is good for one thing and one file.
        assert_eq!(direct("PUT", url, b"other").0, 403);
        assert_eq!(direct("GET", &json!(url.as_str().unwrap().replace(&a, &b)), &[]).0, 403);

        // Nothing goes through the server.
        assert_eq!(server.request("ann", "GET", &format!("blobs/{a}"), &[]).0, 415);
        assert_eq!(server.put("ann", &a, b"x"), 415);
        // Except what it reads itself.
        assert_eq!(server.core.read_blob("ann", &a, 12).unwrap(), b"in the cloud");
        let code = |owner: &str, name: &str, max| server.core.read_blob(owner, name, max).unwrap_err().code;
        assert_eq!(code("ann", &a, 11), ErrorCode::TooLarge);
        assert_eq!(code("ann", &b, 12), ErrorCode::NotFound);
        assert_eq!(code("bob", &a, 12), ErrorCode::NotFound);
        assert_eq!(code("ann", "../x", 12), ErrorCode::BadRequest);
        // And what it writes itself, which a device then finds.
        let c = name(3);
        server.core.write_blob("ann", &c, b"from here").unwrap();
        assert_eq!(server.core.read_blob("ann", &c, 12).unwrap(), b"from here");
        assert!(server.missing("ann", "check", &[&c]).is_empty());
        assert_eq!(server.missing("bob", "links", &[&a]), [a.as_str()]);
        assert_eq!(server.missing("bob", "stored", &[&a]), [a.as_str()]);
    }

    #[test]
    fn many_at_once_and_one_too_large() {
        let (bucket, address) = Bucket::open();
        let server = Server::new(Blobs::new(store(address)));
        let names: Vec<String> = (0..50).map(name).collect();
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let answer = server.ask("ann", "check", &names);
        for one in answer["missing"].as_array().unwrap().iter().skip(1).step_by(2) {
            assert_eq!(direct("PUT", &one["url"], b"x").0, 200);
        }
        let mut missing = server.missing("ann", "stored", &names);
        missing.sort();
        assert_eq!(missing, names.iter().copied().step_by(2).collect::<Vec<_>>());

        assert_eq!(direct("PUT", &answer["missing"][0]["url"], &vec![0; MAX + 1]).0, 200);
        let body = json!({ "names": [names[0]] }).to_string();
        assert_eq!(server.request("ann", "POST", "blobs/stored", body.as_bytes()).0, 413);
        assert_eq!(bucket.paths().len(), 25);
        assert_eq!(server.missing("ann", "check", &names[..1]), names[..1]);
    }

    #[test]
    fn says_whether_the_bucket_can_be_used() {
        let (_bucket, address) = Bucket::open();
        store(address).probe().unwrap();
        let with = |change: fn(&mut S3Options)| {
            let mut options = options(&format!("http://{address}"), true);
            change(&mut options);
            S3Store::new(options).unwrap()
        };
        let wrong = with(|options| options.secret = "wrong".into());
        assert!(wrong.probe().unwrap_err().message.contains("SignatureDoesNotMatch"));
        assert!(wrong.size("ann", &name(1)).is_err() && wrong.delete("ann", &name(1)).is_err());
        let other = with(|options| options.bucket = "other".into());
        assert!(other.probe().unwrap_err().message.contains("NoSuchBucket"));
        // Nobody answers there.
        let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let message = store(closed).probe().unwrap_err().message;
        assert!(message.contains(&closed.to_string()) && !message.contains("X-Amz"), "{message}");
    }

    #[test]
    fn cleans_up_in_the_bucket_and_tries_again() {
        let (bucket, address) = Bucket::open();
        let server = Server::new(Blobs::new(store(address)));
        let (a, b, c) = (name(1), name(2), name(3));
        let send = |name: &str| {
            let answer = server.ask("ann", "check", &[name]);
            assert_eq!(direct("PUT", &answer["missing"][0]["url"], b"x").0, 200);
        };
        [&a, &b, &c].iter().for_each(|name| send(name));
        // Nobody told about the third one.
        assert_eq!(server.missing("ann", "stored", &[&a, &b]), [""; 0]);
        server.push("ann", "one", Some(json!([a])));
        server.later(8);
        bucket.refuses_to_delete.store(true, Ordering::Relaxed);
        assert!(server.core.clean_blobs().is_err());
        assert_eq!(bucket.paths().len(), 3);
        assert_eq!(server.missing("ann", "links", &[&a, &b]), [b.as_str()], "nobody relies on it any more");
        // Somebody needs it again before the next time.
        send(&b);
        assert_eq!(server.missing("ann", "links", &[&b]), [b.as_str()], "not known to have arrived");
        assert_eq!(server.missing("ann", "stored", &[&b]), [""; 0]);
        bucket.refuses_to_delete.store(false, Ordering::Relaxed);
        assert_eq!(server.core.clean_blobs().unwrap(), 1);
        assert_eq!(bucket.paths().len(), 2);
        assert_eq!(server.missing("ann", "links", &[&a, &b, &c]), [c.as_str()]);
        assert_eq!(server.core.clean_blobs().unwrap(), 0);
    }

    #[test]
    fn from_the_disk_to_a_bucket() {
        let (bucket, address) = Bucket::open();
        let folder = Folder::new();
        let file = Folder::new();
        let storage = || SqliteStore::open(&file.0).unwrap();
        let (a, b) = (name(1), name(2));
        let before = Server::with(storage(), Some(Blobs::new(folder.store())));
        assert_eq!(before.put("ann", &a, b"old"), 204);

        let server = Server::with(storage(), Some(Blobs::new(store(address)).and_from(folder.store())));
        let answer = server.ask("ann", "check", &[&a, &b]);
        assert_eq!(answer["missing"].as_array().unwrap().len(), 1);
        assert_eq!(direct("PUT", &answer["missing"][0]["url"], b"new").0, 200);
        assert_eq!(server.missing("ann", "stored", &[&a, &b]), [""; 0]);
        let links = server.ask("ann", "links", &[&a, &b])["links"].clone();
        assert_eq!(links[0]["url"], format!("blobs/{a}"));
        assert_eq!(server.request("ann", "GET", &format!("blobs/{a}"), &[]), (200, b"old".into()));
        assert_eq!(direct("GET", &links[1]["url"], &[]), (200, b"new".into()));

        // The bucket lost one, or the database is an older one.
        let path = bucket.paths().remove(0);
        let lost = bucket.files.lock().unwrap().remove(&path).unwrap();
        assert_eq!(server.missing("ann", "check", &[&a, &b]), [""; 0]);
        assert_eq!(server.missing("ann", "stored", &[&a, &b]), [b.as_str()]);
        assert_eq!(server.missing("ann", "check", &[&a, &b]), [b.as_str()]);
        bucket.files.lock().unwrap().insert(path, lost);
        assert_eq!(server.missing("ann", "stored", &[&a, &b]), [""; 0]);
        // Unused for so long, it may have been cleaned up: asked without being told to.
        server.later(8);
        let lost = bucket.files.lock().unwrap().pop_first().unwrap();
        assert_eq!(server.missing("ann", "check", &[&a, &b]), [b.as_str()]);
        bucket.files.lock().unwrap().insert(lost.0, lost.1);
        assert_eq!(server.missing("ann", "stored", &[&a, &b]), [""; 0]);

        // A host that forgot one of them: what is there is not cleaned up.
        let disk_only = Server::with(storage(), Some(Blobs::new(folder.store())));
        disk_only.later(8);
        assert_eq!(disk_only.missing("ann", "links", &[&a, &b]), [b.as_str()]);
        assert_eq!(disk_only.core.unknown_stores().unwrap(), ["s3:examplebucket/my notes"]);
        assert_eq!(server.core.unknown_stores().unwrap(), [""; 0]);
        server.later(8);
        assert_eq!(server.core.clean_blobs().unwrap(), 2);
        assert!(bucket.paths().is_empty() && folder.list("ann").is_empty());
        for end in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{end}", file.0.display()));
        }
    }
}
