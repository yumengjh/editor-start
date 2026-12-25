use std::io::Read;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

use super::disk::folder_of;
use super::BlobStore;
use crate::error::{Error, Result};

/// How long an address can be used, in seconds.
const EXPIRES: u32 = 60 * 60;

pub struct S3Options {
    /// `https://s3.example.com`, without the bucket.
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub key: String,
    pub secret: String,
    /// In front of all names, such as `notes/`; may be empty.
    pub prefix: String,
    /// `endpoint/bucket/…` instead of `bucket.endpoint/…`.
    pub path_style: bool,
}

/// Files in a bucket of S3 or of anything that speaks its language. Devices
/// send and get them there; this server signs the addresses, asks whether a file
/// has arrived, and deletes it. It gets one only for itself, see
/// [`read_blob`](crate::ServerCore::read_blob).
///
/// The bucket has to allow requests from the pages of the application (CORS),
/// and the key to get, put, delete and list: without the last one, a file that
/// is missing looks like one that is forbidden.
#[derive(Clone)]
pub struct S3Store {
    id: String,
    scheme: &'static str,
    host: String,
    /// In front of the names, with a slash at both ends.
    folder: String,
    region: String,
    key: String,
    secret: String,
    agent: ureq::Agent,
}

impl S3Store {
    pub fn new(options: S3Options) -> Result<Self> {
        let S3Options { endpoint, region, bucket, key, secret, prefix, path_style } = options;
        let endpoint = endpoint.trim_end_matches('/');
        let (scheme, host) = if let Some(host) = endpoint.strip_prefix("https://") {
            ("https", host)
        } else if let Some(host) = endpoint.strip_prefix("http://") {
            ("http", host)
        } else {
            return Err(Error::bad_request("The S3 endpoint must begin with https:// or http://"));
        };
        if host.is_empty() || !host.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b)) {
            return Err(Error::bad_request("The S3 endpoint must be a host only, without the bucket or a path"));
        }
        if bucket.is_empty() || !bucket.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_".contains(&b)) {
            return Err(Error::bad_request("The name of the S3 bucket is missing or not a name"));
        }
        for (value, what) in [(&region, "region"), (&key, "key"), (&secret, "secret")] {
            if value.is_empty() {
                return Err(Error::bad_request(format!("The S3 {what} is missing")));
            }
        }
        // What every client leaves out of the Host header, and so of what is signed.
        let host = host.strip_suffix(if scheme == "https" { ":443" } else { ":80" }).unwrap_or(host);
        let host = host.to_ascii_lowercase();
        let prefix = prefix.trim_matches('/');
        let id = format!("s3:{bucket}/{prefix}");
        let (host, mut folder) =
            if path_style { (host, format!("/{bucket}/")) } else { (format!("{bucket}.{host}"), "/".into()) };
        if !prefix.is_empty() {
            folder.push_str(prefix);
            folder.push('/');
        }
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            // Another address would need another signature.
            .redirects(0)
            .max_idle_connections_per_host(super::PARALLEL)
            .build();
        Ok(Self { id, scheme, host, folder, region, key, secret, agent })
    }

    /// Whether the key and the bucket are right, for a host to say so at the
    /// start and not with the first file.
    pub fn probe(&self) -> Result<()> {
        let (status, body) = self.ask("GET", &format!("{}probe", self.folder))?;
        let code = body.split("<Code>").nth(1).and_then(|rest| rest.split("</Code>").next()).unwrap_or_default();
        if status == 200 || (status == 404 && code != "NoSuchBucket") {
            return Ok(());
        }
        Err(Error::internal(format!("S3 answered {status} {code}")))
    }

    fn path(&self, owner: &str, name: &str) -> String {
        format!("{}{}/{name}", self.folder, folder_of(owner))
    }

    fn request(&self, method: &str, path: &str) -> Result<ureq::Response> {
        self.send(method, path, None)
    }

    fn send(&self, method: &str, path: &str, body: Option<&[u8]>) -> Result<ureq::Response> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs());
        let request = self.agent.request(method, &self.sign(method, path, now, EXPIRES));
        let answered = match body {
            Some(body) => request.send_bytes(body),
            None => request.call(),
        };
        match answered {
            Ok(answer) | Err(ureq::Error::Status(_, answer)) => Ok(answer),
            // Not as a whole: that would write a signed address to the log.
            Err(ureq::Error::Transport(error)) => {
                let message = error.message().unwrap_or_default();
                Err(Error::internal(format!("S3 at {}: {} {message}", self.host, error.kind())))
            }
        }
    }

    /// The status, and for a `GET` the beginning of the body or else the size.
    fn ask(&self, method: &str, path: &str) -> Result<(u16, String)> {
        let answer = self.request(method, path)?;
        let status = answer.status();
        if method == "GET" {
            let mut body = String::new();
            let _ = answer.into_reader().take(4096).read_to_string(&mut body);
            return Ok((status, body));
        }
        Ok((status, answer.header("content-length").unwrap_or_default().into()))
    }

    /// Signature version 4, in the address; only the host is signed.
    /// `now` in seconds since 1970.
    fn sign(&self, method: &str, path: &str, now: u64, expires: u32) -> String {
        let path = encode(path, true);
        let (day, time) = stamp(now);
        let scope = format!("{day}/{}/s3/aws4_request", self.region);
        let credential = encode(&format!("{}/{scope}", self.key), false);
        let query = format!(
            "X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential={credential}&X-Amz-Date={time}&X-Amz-Expires={expires}&X-Amz-SignedHeaders=host"
        );
        let request = format!("{method}\n{path}\n{query}\nhost:{}\n\nhost\nUNSIGNED-PAYLOAD", self.host);
        let text = format!("AWS4-HMAC-SHA256\n{time}\n{scope}\n{}", hex(&Sha256::digest(request)));
        let signature = hex(&hmac(&signing_key(&self.secret, &day, &self.region, "s3"), &text));
        format!("{}://{}{path}?{query}&X-Amz-Signature={signature}", self.scheme, self.host)
    }
}

impl BlobStore for S3Store {
    fn id(&self) -> &str {
        &self.id
    }

    fn size(&self, owner: &str, name: &str) -> Result<Option<u64>> {
        match self.ask("HEAD", &self.path(owner, name))? {
            (200, size) => {
                size.parse().map(Some).map_err(|_| Error::internal("S3 did not say how large a file is"))
            }
            (404, _) => Ok(None),
            (status, _) => Err(Error::internal(format!("S3 answered {status} to HEAD"))),
        }
    }

    fn delete(&self, owner: &str, name: &str) -> Result<()> {
        match self.ask("DELETE", &self.path(owner, name))? {
            (200 | 204 | 404, _) => Ok(()),
            (status, _) => Err(Error::internal(format!("S3 answered {status} to DELETE"))),
        }
    }

    fn remote(&self) -> bool {
        true
    }

    fn url(&self, method: &str, owner: &str, name: &str) -> String {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs());
        self.sign(method, &self.path(owner, name), now, EXPIRES)
    }

    fn fetch(&self, owner: &str, name: &str) -> Result<Option<Box<dyn Read + Send>>> {
        let answer = self.request("GET", &self.path(owner, name))?;
        match answer.status() {
            200 => Ok(Some(answer.into_reader())),
            404 => Ok(None),
            status => Err(Error::internal(format!("S3 answered {status} to GET"))),
        }
    }

    fn store(&self, owner: &str, name: &str, bytes: &[u8]) -> Result<()> {
        match self.send("PUT", &self.path(owner, name), Some(bytes))?.status() {
            200 => Ok(()),
            status => Err(Error::internal(format!("S3 answered {status} to PUT"))),
        }
    }
}

fn hmac(key: &[u8], text: &str) -> [u8; 32] {
    let mut block = [0; 64];
    if key.len() > block.len() {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let inner = Sha256::new().chain_update(block.map(|byte| byte ^ 0x36)).chain_update(text).finalize();
    Sha256::new().chain_update(block.map(|byte| byte ^ 0x5c)).chain_update(inner).finalize().into()
}

fn signing_key(secret: &str, day: &str, region: &str, service: &str) -> [u8; 32] {
    let first = hmac(format!("AWS4{secret}").as_bytes(), day);
    [region, service, "aws4_request"].iter().fold(first, |key, part| hmac(&key, part))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn encode(text: &str, path: bool) -> String {
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) || (path && byte == b'/');
    text.bytes().map(|byte| if plain(byte) { char::from(byte).into() } else { format!("%{byte:02X}") }).collect()
}

/// `20130524` and `20130524T000000Z`.
fn stamp(now: u64) -> (String, String) {
    // Days counted from a first of March, so that leap days come last.
    let days = now / 86_400 + 719_468;
    let era = days / 146_097;
    let day_of_era = days % 146_097;
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month + 2) / 5 + 1;
    let month = if month < 10 { month + 3 } else { month - 9 };
    let year = year_of_era + era * 400 + u64::from(month <= 2);
    let day = format!("{year:04}{month:02}{day:02}");
    let seconds = now % 86_400;
    let time = format!("{day}T{:02}{:02}{:02}Z", seconds / 3600, seconds / 60 % 60, seconds % 60);
    (day, time)
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub(crate) const KEY: &str = "AKIAIOSFODNN7EXAMPLE";
    pub(crate) const SECRET: &str = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

    pub(crate) fn options(endpoint: &str, path_style: bool) -> S3Options {
        S3Options {
            endpoint: endpoint.into(),
            region: "us-east-1".into(),
            bucket: "examplebucket".into(),
            key: KEY.into(),
            secret: SECRET.into(),
            prefix: String::new(),
            path_style,
        }
    }

    /// Whether S3 would take a request, by what arrived there: a stranger to
    /// the code above, except for the hash.
    #[cfg(all(feature = "axum", feature = "sqlite"))]
    pub(crate) fn accepts(method: &str, target: &str, host: &str, secret: &str) -> bool {
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        let mut fields: Vec<&str> = query.split('&').collect();
        let values: std::collections::HashMap<&str, &str> =
            fields.iter().filter_map(|field| field.split_once('=')).collect();
        let value = |name: &str| values.get(name).copied().unwrap_or_default();
        fields.retain(|field| !field.starts_with("X-Amz-Signature="));
        fields.sort_unstable();
        let request = [method, path, &fields.join("&"), &format!("host:{host}"), "", "host", "UNSIGNED-PAYLOAD"];
        let credential = value("X-Amz-Credential").replace("%2F", "/");
        let [_, day, region, service, _] = credential.split('/').collect::<Vec<_>>()[..] else { return false };
        let scope = format!("{day}/{region}/{service}/aws4_request");
        let digest = hex(&Sha256::digest(request.join("\n")));
        let text = format!("AWS4-HMAC-SHA256\n{}\n{scope}\n{digest}", value("X-Amz-Date"));
        value("X-Amz-Signature") == hex(&hmac(&signing_key(secret, day, region, service), &text))
    }

    #[test]
    fn signs_as_the_examples_of_aws() {
        // "Authenticating Requests: Using Query Parameters", the presigned URL.
        let store = S3Store::new(options("https://s3.amazonaws.com", false)).unwrap();
        assert_eq!(
            store.sign("GET", "/test.txt", 1_369_353_600, 86_400),
            "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
        );
        // "Examples of how to derive a signing key".
        for (day, key) in [
            ("20120215", "f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d"),
            ("20150830", "c4afb1cc5771d871763a393e44b703571b55cc28424d1a5e86da6ed3c154a4b9"),
        ] {
            let secret = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
            assert_eq!(hex(&signing_key(secret, day, "us-east-1", "iam")), key);
        }
    }

    #[test]
    fn dates() {
        for (now, time) in [
            (0, "19700101T000000Z"),
            (951_782_400, "20000229T000000Z"),
            (1_709_251_199, "20240229T235959Z"),
            (1_735_689_599, "20241231T235959Z"),
            (4_107_542_400, "21000301T000000Z"),
        ] {
            assert_eq!(stamp(now).1, time);
        }
    }

    #[test]
    fn addresses_of_both_styles() {
        let at = |endpoint: &str, path_style, prefix: &str| {
            let options = S3Options { prefix: prefix.into(), ..options(endpoint, path_style) };
            let url = S3Store::new(options).unwrap().url("GET", "Ann/é", "ab");
            url.split('?').next().unwrap().to_string()
        };
        assert_eq!(
            at("https://s3.example.com/", false, "/my notes/"),
            "https://examplebucket.s3.example.com/my%20notes/%2541nn%252f%25c3%25a9/ab"
        );
        assert_eq!(
            at("http://10.0.0.1:9000", true, ""),
            "http://10.0.0.1:9000/examplebucket/%2541nn%252f%25c3%25a9/ab"
        );
        assert_eq!(
            at("https://S3.example.com:443", true, "a/b"),
            "https://s3.example.com/examplebucket/a/b/%2541nn%252f%25c3%25a9/ab"
        );
    }

    #[test]
    fn says_what_is_wrong() {
        for (options, what) in [
            (options("s3.example.com", false), "https://"),
            (options("https://s3.example.com/bucket", false), "host only"),
            (S3Options { bucket: String::new(), ..options("https://a.b", false) }, "bucket"),
            (S3Options { secret: String::new(), ..options("https://a.b", false) }, "secret"),
        ] {
            let message = S3Store::new(options).err().unwrap().message;
            assert!(message.contains(what) && !message.contains(SECRET), "{message}");
        }
    }
}
