//! Who wants to be let in: programs that were never registered here, and say
//! who they are with a document at an address of theirs (Client ID Metadata
//! Documents), or with what they told `/oauth/register`.

use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD};
use serde_json::json;
use url::{Host, Url};

use crate::Json;

/// Of a document about a client.
const MAX_DOCUMENT: u64 = 16 << 10;
/// Clients give up after 10 seconds, and this is not all there is to do.
const PATIENCE: Duration = Duration::from_secs(4);
const MAX_ADDRESSES: usize = 4;
pub(super) const MAX_ID: usize = 4 << 10;
const MAX_URL: usize = 1 << 10;
const MAX_REDIRECTS: usize = 16;
const MAX_NAME: usize = 40;
const HOUR: i64 = 60 * 60 * 1000;
/// One that was not found is asked for again soon.
const MINUTE: i64 = 60 * 1000;
const MAX_REMEMBERED: usize = 64;
/// What an id begins with that has the client in it, see [`registered`].
const TOLD: &str = "told:";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Client {
    pub id: String,
    /// What it calls itself. For people, who should not rely on it.
    pub name: String,
    /// The host that vouches for it; `None` for one that only told its name.
    pub host: Option<String>,
    pub(super) redirects: Vec<String>,
}

/// Where the browser is sent afterwards: an address on this computer, or one with `https`.
fn redirect(text: &str) -> Option<Url> {
    let url = Url::parse(text).ok().filter(|_| text.len() <= MAX_URL && text.is_ascii())?;
    let plain = url.username().is_empty() && url.password().is_none() && url.fragment().is_none();
    let good = match url.scheme() {
        "https" => url.host().is_some(),
        "http" => local(&url),
        _ => false,
    };
    (plain && good).then_some(url)
}

/// On the computer of whoever asks.
pub(super) fn local(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => ip == Ipv4Addr::LOCALHOST,
        Some(Host::Ipv6(ip)) => ip == Ipv6Addr::LOCALHOST,
        None => false,
    }
}

/// Of a document or a registration.
fn read(id: &str, said: &Json, host: Option<String>) -> Result<Client, &'static str> {
    // One that can prove who it is should be asked to, and nothing here can.
    let ways = said["token_endpoint_auth_methods_supported"].as_array();
    let open = said["token_endpoint_auth_method"].as_str().is_none_or(|way| way == "none")
        || ways.is_some_and(|ways| ways.iter().any(|way| way == "none"));
    if !open {
        return Err("It cannot do without a secret of its own (`none` is not among its methods)");
    }
    let redirects = said["redirect_uris"].as_array().filter(|all| (1..=MAX_REDIRECTS).contains(&all.len()));
    let redirects = redirects.ok_or("It does not say where to go back to")?;
    let redirects: Vec<String> = redirects
        .iter()
        .filter_map(|each| each.as_str().filter(|text| redirect(text).is_some()))
        .map(Into::into)
        .collect();
    if redirects.is_empty() {
        return Err("It goes back neither to https nor to this computer");
    }
    // One line of what can be seen: it stands beside a button.
    let name = said["client_name"].as_str().unwrap_or_default();
    let name: String = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let name: String = name.chars().filter(|c| !invisible(*c)).take(MAX_NAME).collect();
    Ok(Client { id: id.into(), name, host, redirects })
}

/// Would change how the text around it looks.
fn invisible(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

impl Client {
    /// Exactly one of its own; on this computer, on whatever port is free.
    pub(super) fn goes_back_to(&self, asked: &str) -> Option<Url> {
        let wanted = redirect(asked)?;
        let same = |listed: &String| {
            if listed == asked {
                return true;
            }
            let Some(mut listed) = Url::parse(listed).ok().filter(local) else { return false };
            let mut wanted = wanted.clone();
            // Neither can fail: there is a host.
            wanted.set_port(None).is_ok() && listed.set_port(None).is_ok() && wanted == listed
        };
        self.redirects.iter().any(same).then_some(wanted)
    }
}

/// For a client that tells about itself: an id with all of it inside, so that
/// nothing has to be kept. Anybody can make one up, as anybody can register.
pub(super) fn registered(said: &Json) -> Result<(String, Client), &'static str> {
    let client = read("", said, None)?;
    let inside = json!({ "client_name": client.name, "redirect_uris": client.redirects });
    let id = format!("{TOLD}{}", BASE64_URL_SAFE_NO_PAD.encode(inside.to_string()));
    if id.len() > MAX_ID {
        return Err("That is too much");
    }
    Ok((id.clone(), Client { id, ..client }))
}

fn told(id: &str) -> Option<Client> {
    let inside = BASE64_URL_SAFE_NO_PAD.decode(id.strip_prefix(TOLD)?).ok()?;
    read(id, &serde_json::from_slice(&inside).ok()?, None).ok()
}

/// Not inside a network, or this very computer: whoever asks here could
/// otherwise look around where this server stands.
fn public(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_documentation()
                || a == 0
                || a >= 224
                || (a == 100 && (64..128).contains(&b))
                || (a == 192 && b == 0 && c == 0)
                || (a == 192 && b == 88 && c == 99)
                || (a == 198 && (b == 18 || b == 19)))
        }
        IpAddr::V6(ip) => {
            let [a, b, ..] = ip.segments();
            // What is given out so far, without tunnels to IPv4 and examples.
            (a & 0xe000) == 0x2000
                && !(a == 0x2001 && (b < 0x200 || b == 0xdb8))
                && a != 0x2002
                && !(a == 0x3fff && b < 0x1000)
        }
    }
}

/// The addresses of a name, all of them public. Looked up once: what was
/// checked is what is connected to.
fn resolve(name: &str) -> std::io::Result<Vec<SocketAddr>> {
    let mut found: Vec<_> = name.to_socket_addrs()?.collect();
    if found.is_empty() || !found.iter().all(|at| public(at.ip()) && at.port() == 443) {
        return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "not a public address"));
    }
    // Some servers have no way to IPv6 and do not know: that is tried last.
    found.sort_by_key(|at| at.is_ipv6());
    found.truncate(MAX_ADDRESSES);
    Ok(found)
}

/// Gets a document, or says why not.
pub type Fetch = dyn Fn(&str) -> Result<Vec<u8>, String> + Send + Sync;

/// Not a moment longer than [`PATIENCE`]: looking up a name has no limit of its
/// own, and every address of it is tried in turn.
pub(super) fn fetch(url: &str) -> Result<Vec<u8>, String> {
    let (done, answer) = std::sync::mpsc::channel();
    let url = url.to_owned();
    std::thread::Builder::new()
        .spawn(move || done.send(get(&url)))
        .map_err(|_| "there is no thread for it".to_owned())?;
    answer.recv_timeout(PATIENCE).unwrap_or_else(|_| Err("it took too long".into()))
}

fn get(url: &str) -> Result<Vec<u8>, String> {
    // Without `redirects(0)` it would follow to where it was not told to go.
    let agent = ureq::AgentBuilder::new()
        .https_only(true)
        .redirects(0)
        .timeout_connect(PATIENCE / 3)
        .timeout(PATIENCE)
        .resolver(resolve)
        .build();
    let answer = agent.get(url).set("Accept", "application/json").call().map_err(|error| match error {
        ureq::Error::Status(status, _) => format!("it answered {status}"),
        ureq::Error::Transport(error) => error.kind().to_string(),
    })?;
    if answer.status() != 200 {
        return Err(format!("it answered {}", answer.status()));
    }
    let mut body = Vec::new();
    answer
        .into_reader()
        .take(MAX_DOCUMENT + 1)
        .read_to_end(&mut body)
        .map_err(|error| error.kind().to_string())?;
    if body.len() as u64 > MAX_DOCUMENT {
        return Err("it is too long".into());
    }
    Ok(body)
}

type Found = Result<Client, String>;

pub(super) struct Clients {
    fetch: Box<Fetch>,
    /// For when the address cannot be reached from here: by the id.
    spare: HashMap<String, Json>,
    /// Whether [`registered`] ones are welcome.
    register: bool,
    seen: Mutex<HashMap<String, (Found, i64)>>,
    /// One at a time: whoever asks a lot must not hold all threads.
    turn: Mutex<()>,
}

impl Clients {
    pub fn new(fetch: Box<Fetch>, spare: Vec<Json>, register: bool) -> Self {
        let spare = spare.into_iter().filter_map(|it| Some((it["client_id"].as_str()?.to_owned(), it))).collect();
        Self { fetch, spare, register, seen: Mutex::default(), turn: Mutex::default() }
    }

    /// May take a few seconds.
    pub fn find(&self, id: &str, now: i64) -> Found {
        if id.starts_with(TOLD) {
            return told(id)
                .filter(|_| self.register)
                .ok_or_else(|| "This server does not know the program".into());
        }
        // As it is written, and not what it might mean: the id is a name.
        let url = Url::parse(id).ok().filter(|url| {
            url.scheme() == "https"
                && url.as_str() == id
                && id.len() <= MAX_URL
                && matches!(url.host(), Some(Host::Domain(_)))
                && url.port().is_none()
                && url.path().len() > 1
                && url.username().is_empty()
                && url.password().is_none()
                && url.fragment().is_none()
        });
        let url = url.ok_or("This server only knows programs by an https address (client_id)")?;
        let seen = || self.seen.lock().unwrap_or_else(PoisonError::into_inner);
        let known = |now: i64| seen().get(id).filter(|(_, until)| now < *until).map(|(found, _)| found.clone());
        if let Some(found) = known(now) {
            return found;
        }
        let Ok(_turn) = self.turn.try_lock() else {
            // Somebody slow must not keep the well-known ones out.
            let spare = self.spare.get(id).map(|said| self.said(id, &url, said));
            return spare.unwrap_or_else(|| Err("Too many ask at once, try again".into()));
        };
        let found = self.ask(id, &url);
        let mut seen = seen();
        if seen.len() >= MAX_REMEMBERED {
            seen.retain(|_, (_, until)| now < *until);
        }
        if seen.len() < MAX_REMEMBERED {
            seen.insert(id.into(), (found.clone(), now + if found.is_ok() { HOUR } else { MINUTE }));
        }
        found
    }

    fn ask(&self, id: &str, url: &Url) -> Found {
        let said = match (self.fetch)(id) {
            Ok(body) => {
                serde_json::from_slice::<Json>(&body).map_err(|_| "What it says about itself is not JSON")?
            }
            Err(error) => match self.spare.get(id) {
                Some(spare) => spare.clone(),
                None => return Err(format!("What it says about itself cannot be read: {error}")),
            },
        };
        self.said(id, url, &said)
    }

    fn said(&self, id: &str, url: &Url, said: &Json) -> Found {
        if said["client_id"] != id {
            return Err("What is there is about another program".into());
        }
        Ok(read(id, said, url.host_str().map(Into::into))?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn client(redirects: &[&str]) -> Client {
        read("x", &json!({ "client_name": "X", "redirect_uris": redirects }), None).unwrap()
    }

    #[test]
    fn goes_back_only_where_it_said() {
        let web = client(&["https://claude.ai/api/mcp/auth_callback"]);
        assert!(web.goes_back_to("https://claude.ai/api/mcp/auth_callback").is_some());
        for other in [
            "https://claude.ai/api/mcp/auth_callback/",
            "https://claude.ai/api/mcp/auth_callback?x=1",
            "https://claude.ai:444/api/mcp/auth_callback",
            "https://claude.ai/api/mcp/../mcp/auth_callback",
            "https://CLAUDE.ai/api/mcp/auth_callback",
            "https://claude.ai.evil.example/api/mcp/auth_callback",
            "https://claude.ai@evil.example/api/mcp/auth_callback",
            "http://claude.ai/api/mcp/auth_callback",
            "javascript:alert(1)",
            "",
        ] {
            assert!(web.goes_back_to(other).is_none(), "{other}");
        }
        let here = client(&["http://localhost/callback", "http://127.0.0.1/callback"]);
        for good in ["http://localhost:3118/callback", "http://127.0.0.1:9/callback", "http://localhost/callback"]
        {
            assert!(here.goes_back_to(good).is_some(), "{good}");
        }
        for other in [
            "http://localhost:3118/other",
            "http://localhost:3118/callback?x=1",
            "http://127.0.0.2:3118/callback",
            "http://[::1]:3118/callback",
            "https://localhost:3118/callback",
            "http://localhost.evil.example:3118/callback",
            "http://me@localhost:3118/callback",
            "http://localhost:3118/callback#x",
        ] {
            assert!(here.goes_back_to(other).is_none(), "{other}");
        }
    }

    #[test]
    fn only_public_addresses() {
        for inside in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.100.100.200",
            "0.0.0.0",
            "192.0.0.1",
            "198.18.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::",
            "fe80::1",
            "fd00::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "64:ff9b::a00:1",
            "2002:a00:1::",
            "2001::1",
            "2001:db8::1",
            "ff02::1",
        ] {
            assert!(!public(inside.parse().unwrap()), "{inside}");
        }
        for outside in ["1.1.1.1", "160.79.104.10", "2606:4700::1111", "2001:4860:4860::8888", "::ffff:1.1.1.1"] {
            assert!(public(outside.parse().unwrap()), "{outside}");
        }
        assert!(resolve("localhost:443").is_err());
    }

    #[test]
    fn documents() {
        let good = json!({ "client_id": "https://a.example/me", "client_name": " A\u{202e}\n b ", "redirect_uris": ["https://a.example/back"] });
        let ask = |body: Json| {
            let bytes = body.to_string().into_bytes();
            Clients::new(Box::new(move |_| Ok(bytes.clone())), Vec::new(), false).find("https://a.example/me", 0)
        };
        let found = ask(good.clone()).unwrap();
        assert_eq!((found.name.as_str(), found.host.as_deref()), ("A b", Some("a.example")));
        let with = |name: &str, value: Json| {
            let mut other = good.clone();
            other[name] = value;
            ask(other)
        };
        assert!(with("client_id", "https://b.example/me".into()).is_err());
        assert!(with("redirect_uris", json!(["ftp://a.example/", "http://a.example/"])).is_err());
        assert!(with("redirect_uris", json!([])).is_err());
        assert!(with("token_endpoint_auth_method", "private_key_jwt".into()).is_err());
        let mut both = good.clone();
        both["token_endpoint_auth_method"] = "private_key_jwt".into();
        both["token_endpoint_auth_methods_supported"] = json!(["none", "private_key_jwt"]);
        assert!(ask(both).is_ok());
    }

    #[test]
    fn ids_that_are_not_asked_for() {
        let clients = Clients::new(Box::new(|url| panic!("asked for {url}")), Vec::new(), false);
        for id in [
            "",
            "me",
            "http://a.example/me",
            "https://a.example",
            "https://a.example/",
            "https://a.example:8443/me",
            "https://127.0.0.1/me",
            "https://[::1]/me",
            "https://2130706433/me",
            "https://x@a.example/me",
            "https://a.example/me#x",
            "https://a.example/x/../me",
            "file:///etc/passwd",
        ] {
            assert!(clients.find(id, 0).is_err(), "{id}");
        }
    }

    #[test]
    fn remembered_and_spare() {
        let count = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let asked = count.clone();
        let id = "https://a.example/me";
        let spare = json!({ "client_id": id, "redirect_uris": ["https://a.example/back"] });
        let fetch = move |_: &str| {
            asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Err("no network".to_owned())
        };
        let clients = Clients::new(Box::new(fetch), vec![spare], false);
        assert!(clients.find(id, 0).is_ok() && clients.find(id, HOUR - 1).is_ok());
        assert!(
            clients.find("https://b.example/me", 0).is_err() && clients.find("https://b.example/me", 9).is_err()
        );
        assert_eq!(count.load(std::sync::atomic::Ordering::SeqCst), 2);
        assert!(clients.find("https://b.example/me", MINUTE).is_err());
        assert_eq!(count.load(std::sync::atomic::Ordering::SeqCst), 3);
    }

    #[test]
    fn a_slow_one_keeps_nobody_out() {
        let id = "https://a.example/me";
        let spare = json!({ "client_id": id, "redirect_uris": ["https://a.example/back"] });
        let (started, start) = std::sync::mpsc::channel();
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let (started, wait) = (Mutex::new(started), Mutex::new(wait));
        let fetch = move |_: &str| {
            started.lock().unwrap().send(()).unwrap();
            wait.lock().unwrap().recv().unwrap();
            Err("slow".to_owned())
        };
        let clients = Clients::new(Box::new(fetch), vec![spare], false);
        std::thread::scope(|scope| {
            scope.spawn(|| clients.find("https://slow.example/me", 0));
            start.recv().unwrap();
            assert!(clients.find(id, 0).is_ok());
            assert!(clients.find("https://b.example/me", 0).unwrap_err().contains("try again"));
            go.send(()).unwrap();
        });
    }

    #[test]
    fn registered_ones_are_their_id() {
        let (id, client) =
            registered(&json!({ "client_name": "omp", "redirect_uris": ["http://localhost:1/x"] })).unwrap();
        assert_eq!((client.name.as_str(), client.host), ("omp", None));
        let clients = |register| Clients::new(Box::new(|_| Err(String::new())), Vec::new(), register);
        assert_eq!(clients(true).find(&id, 0).unwrap().name, "omp");
        assert!(clients(false).find(&id, 0).is_err());
        assert!(registered(&json!({ "redirect_uris": ["http://evil.example/"] })).is_err());
    }
}
