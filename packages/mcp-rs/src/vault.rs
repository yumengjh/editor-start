//! Opens what the devices have sealed, with the key of an agent, and seals what
//! the agent writes as they do: `createVaultCodec` in `@yumg/yueditor/sync`.
//!
//! Whoever keeps the database can change what is in it, but not make anything
//! that opens. What opens may still be broken, so nothing in it is trusted to
//! be small or to lead anywhere.

use std::collections::BTreeMap;
use std::fmt;
use std::io::{Read, Write};

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::STANDARD, Engine};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use yueditor_server::{Error, ErrorCode, Result};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::Json;

const KEY: usize = 32;
const NONCE: usize = 12;
/// For the key that the key of an agent makes, and what that one seals.
const WRAPPED: &str = "yueditor agent 1";

/// What the first byte of something sealed says about the rest.
const JSON_TEXT: u8 = 0;
const DEFLATED: u8 = 1;
/// A data URL as its bytes: the length of its head, the head, the file.
const DATA_URL: u8 = 2;

/// The JSON within a block itself. The editor makes a file of what is longer
/// than 32768 characters, so this is far more than there ever is.
const MAX_INNER: usize = 1 << 20;
/// JSON that is read as a whole takes many times its length in memory; long
/// strings do not count here, they are files of their own.
pub(crate) const MAX_JSON: usize = 16 << 20;
/// All that is opened for one answer: a document or a version with its pictures.
pub(crate) const MAX_OPENED: usize = 128 << 20;

/// Fetches a sealed file by its name, 64 hexadecimal digits.
pub type Files<'a> = &'a dyn Fn(&str) -> Result<Vec<u8>>;

/// What a light read leaves in the place of a file, before its name. A note may
/// say the same on its own: only a [`Mark`](crate::library::Mark) tells.
pub const MARKER: &str = "yueditor:file/";

/// The editor makes a file of a string that is longer, in UTF-16 units, and of
/// the rest of a block whose JSON is.
const LARGE: usize = 32 * 1024;
/// Shorter JSON is not worth compressing.
const SMALL: usize = 256;

/// What has a file of its own in the documents of the editor, always as `src`:
/// blocks, and pictures on a board.
const MEDIA: [&str; 3] = ["image", "attachment", "sticker"];

/// Trying again does not help, unlike with an `Internal` error of the storage.
pub(crate) fn damaged() -> Error {
    Error::new(
        ErrorCode::Unsupported,
        "Something here cannot be opened: it is damaged, or was sealed with other keys",
    )
}

fn too_large() -> Error {
    Error::new(ErrorCode::TooLarge, "This is too large to be opened here")
}

/// A block for the server to keep, and the files it needs there first.
pub struct SealedBlock {
    /// With the id, as JSON.
    pub json: String,
    /// By name. One that the server has already may be left out.
    pub files: Vec<(String, Vec<u8>)>,
}

/// How much may still be opened, in bytes.
pub(crate) struct Budget(pub usize);

impl Budget {
    fn spend(&mut self, bytes: usize) -> Result<()> {
        self.0 = self.0.checked_sub(bytes).ok_or_else(too_large)?;
        Ok(())
    }
}

/// The two keys that a device makes from the password, and that open all the
/// content of a user. Wiped from memory when dropped.
#[derive(Zeroize, ZeroizeOnDrop)]
pub struct ContentKeys {
    seal: [u8; KEY],
    name: [u8; KEY],
}

impl fmt::Debug for ContentKeys {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ContentKeys")
    }
}

fn cipher(key: &[u8; KEY]) -> Aes256Gcm {
    Aes256Gcm::new(key.into())
}

/// `nonce | ciphertext`, for what it was sealed about.
fn decrypt(key: &[u8; KEY], sealed: &[u8], about: &str) -> Option<Vec<u8>> {
    let (nonce, msg) = sealed.split_at_checked(NONCE)?;
    cipher(key).decrypt(Nonce::from_slice(nonce), Payload { msg, aad: about.as_bytes() }).ok()
}

fn encrypt(key: &[u8; KEY], plain: &[u8], about: &str) -> Result<Vec<u8>> {
    let mut out = vec![0; NONCE];
    getrandom::fill(&mut out).map_err(Error::internal)?;
    let payload = Payload { msg: plain, aad: about.as_bytes() };
    let sealed = cipher(key).encrypt(Nonce::from_slice(&out), payload).map_err(Error::internal)?;
    out.extend(sealed);
    Ok(out)
}

fn wrapper(agent_key: &str) -> Zeroizing<[u8; KEY]> {
    let mut key = Zeroizing::new([0; KEY]);
    Hkdf::<Sha256>::new(None, agent_key.as_bytes())
        .expand(WRAPPED.as_bytes(), key.as_mut())
        .expect("one key is not too long");
    key
}

impl ContentKeys {
    /// `None`: not the key these were wrapped with, or not what a device made.
    pub fn unwrap(wrapped: &[u8], agent_key: &str) -> Option<Self> {
        let both = Zeroizing::new(decrypt(&wrapper(agent_key), wrapped, WRAPPED)?);
        let (seal, name) = both.split_at_checked(KEY)?;
        Some(Self { seal: seal.try_into().ok()?, name: name.try_into().ok()? })
    }

    /// For the server to keep: only the same key opens it again.
    pub fn wrap(&self, agent_key: &str) -> Result<Vec<u8>> {
        let mut both = Zeroizing::new([0; 2 * KEY]);
        both[..KEY].copy_from_slice(&self.seal);
        both[KEY..].copy_from_slice(&self.name);
        encrypt(&wrapper(agent_key), both.as_ref(), WRAPPED)
    }

    /// The block that a device sealed, with its large parts. `props`: those of
    /// the sealed one. `doc`: its document as the devices call it, without the
    /// place of the user.
    pub fn open_block(&self, doc: &str, id: &str, props: &Json, files: Files<'_>) -> Result<Json> {
        let mut budget = Budget(MAX_OPENED);
        let opened = self.open_inner(doc, id, props, files, &mut budget)?.with_id(id);
        Ok(opened.fill(self, files, &mut budget, false)?.0)
    }

    /// The same, but its long strings are still missing.
    pub(crate) fn open_inner(
        &self,
        doc: &str,
        id: &str,
        props: &Json,
        files: Files<'_>,
        budget: &mut Budget,
    ) -> Result<Opened> {
        // Nobody else must be able to put anything of their own in between.
        if props.get("v").and_then(Json::as_f64) != Some(1.0) {
            return Err(damaged());
        }
        let sealed = props.get("c").and_then(Json::as_str).ok_or_else(damaged)?;
        let sealed = STANDARD.decode(sealed).map_err(|_| damaged())?;
        let plain = decrypt(&self.seal, &sealed, &format!("block\n{doc}\n{id}")).ok_or_else(damaged)?;
        let mut inner: Inner = read_json(&plain, MAX_INNER, budget)?;
        if let Some(name) = &inner.file {
            inner = read_json(&self.file(name, files)?, MAX_JSON, budget)?;
        }
        match inner {
            Inner { file: None, block: Some(block @ Json::Object(_)), files } => Ok(Opened { block, files }),
            _ => Err(damaged()),
        }
    }

    fn file(&self, name: &str, files: Files<'_>) -> Result<Vec<u8>> {
        // It may become a path or an address.
        if !is_name(name) {
            return Err(damaged());
        }
        decrypt(&self.seal, &files(name)?, &format!("file\n{name}")).ok_or_else(damaged)
    }

    /// The long string in a file.
    pub(crate) fn open_file(&self, name: &str, files: Files<'_>) -> Result<String> {
        if !is_name(name) {
            return Err(Error::new(ErrorCode::NotFound, "No such file"));
        }
        read_string(&self.file(name, files)?, MAX_OPENED)
    }

    /// As a device seals it. `marks` are the files it already has on the server,
    /// after a light read: whatever is in their places in `block` is not read.
    pub fn seal_block(&self, doc: &str, block: &Json, marks: &[Place]) -> Result<SealedBlock> {
        let mut block = block.as_object().cloned().ok_or_else(damaged)?;
        let Some(Json::String(id)) = block.remove("id") else { return Err(damaged()) };
        let mut block = Json::Object(block);
        let mut places = Vec::with_capacity(marks.len());
        for (path, name) in marks {
            if !is_name(name) {
                return Err(damaged());
            }
            *at(&mut block, path).ok_or_else(damaged)? = Json::Null;
            places.push((path.clone(), name.clone()));
        }
        let mut files = Vec::new();
        take_long(&mut block, &mut Vec::new(), &mut |path, text| {
            let text = Json::String(text);
            let name = self.file_name(&text);
            files.push((name.clone(), self.seal_file(&name, &text)?));
            places.push((path.to_vec(), name));
            Ok(())
        })?;
        let mut names: Vec<String> = places.iter().map(|(_, name)| name.clone()).collect();
        let mut inner = serde_json::json!({ "block": block });
        if !places.is_empty() {
            places.sort();
            inner["files"] = serde_json::to_value(&places).map_err(Error::internal)?;
        }
        let mut text = Zeroizing::new(inner.to_string());
        if is_large(&text) {
            let name = self.file_name(&inner);
            files.push((name.clone(), self.seal_file(&name, &inner)?));
            text = Zeroizing::new(serde_json::json!({ "in": name }).to_string());
            names.push(name);
        }
        let sealed = encrypt(&self.seal, &packed(&text)?, &format!("block\n{doc}\n{id}"))?;
        let mut props = serde_json::json!({ "v": 1, "c": STANDARD.encode(sealed) });
        names.sort_unstable();
        names.dedup();
        if !names.is_empty() {
            // In the open: the server keeps the files that some block names.
            props["blobs"] = names.into();
        }
        files.sort_by(|(a, _), (b, _)| a.cmp(b));
        files.dedup_by(|(a, _), (b, _)| a == b);
        Ok(SealedBlock {
            json: serde_json::json!({ "id": id, "type": "sealed", "props": props }).to_string(),
            files,
        })
    }

    fn seal_file(&self, name: &str, value: &Json) -> Result<Vec<u8>> {
        let plain = match value.as_str().and_then(data_url) {
            Some(bytes) => bytes,
            None => packed(&Zeroizing::new(value.to_string()))?,
        };
        encrypt(&self.seal, &plain, &format!("file\n{name}"))
    }

    /// The name of the file that holds this value: the devices give a string
    /// the same one. Any other value has one name here as well, but not always
    /// theirs, as numbers and the order of fields may be written differently.
    ///
    /// JavaScript can cut a character in half. There is no such [`Json`], so
    /// names of such strings cannot be had here.
    pub fn file_name(&self, value: &Json) -> String {
        let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(&self.name).expect("a key of any length");
        mac.update(value.to_string().as_bytes());
        mac.finalize().into_bytes().iter().map(|byte| format!("{byte:02x}")).collect()
    }
}

fn is_name(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

/// What is sealed for a block: the block without its id and its long strings,
/// and which files have those; or only the file that has all this.
#[derive(Deserialize)]
struct Inner {
    #[serde(rename = "in")]
    file: Option<String>,
    block: Option<Json>,
    #[serde(default)]
    files: Vec<Place>,
}

/// Where a long string belongs, and the name of its file.
pub type Place = (Vec<Step>, String);

/// One step into a value.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(untagged)]
pub enum Step {
    At(usize),
    Field(String),
}

impl Step {
    pub(crate) fn is(&self, name: &str) -> bool {
        matches!(self, Self::Field(field) if field == name)
    }
}

/// A block, with `null` where a long string belongs.
pub(crate) struct Opened {
    /// An object.
    pub block: Json,
    pub files: Vec<Place>,
}

impl Opened {
    pub fn with_id(mut self, id: &str) -> Self {
        self.block["id"] = id.into();
        self
    }

    /// Fetches what `files` still names, each of them once. When `light`, data
    /// URLs are left out: a marker is in their places, which are returned.
    ///
    /// Only the file itself says what it is. Where the editor keeps nothing but
    /// addresses it is not fetched; anywhere else it is, so that no text is
    /// taken for a picture. What turns out to be one is dropped again.
    pub fn fill(
        mut self,
        keys: &ContentKeys,
        files: Files<'_>,
        budget: &mut Budget,
        light: bool,
    ) -> Result<(Json, Vec<Place>)> {
        let mut places: BTreeMap<String, Vec<Vec<Step>>> = BTreeMap::new();
        for (path, name) in self.files {
            places.entry(name).or_default().push(path);
        }
        let mut marked = Vec::new();
        for (name, paths) in places {
            let (known, others): (Vec<_>, Vec<_>) =
                paths.into_iter().partition(|path| light && is_name(&name) && is_media(&mut self.block, path));
            let mut left = known;
            if !others.is_empty() {
                let plain = keys.file(&name, files)?;
                if light && plain.first() == Some(&DATA_URL) {
                    left.extend(others);
                } else {
                    let text = read_string(&plain, budget.0)?;
                    for path in others {
                        budget.spend(text.len())?;
                        put(&mut self.block, &path, text.clone())?;
                    }
                }
            }
            for path in left {
                put(&mut self.block, &path, format!("{MARKER}{name}"))?;
                marked.push((path, name.clone()));
            }
        }
        marked.sort();
        Ok((self.block, marked))
    }
}

/// Only where the device took something out, never over anything.
fn put(block: &mut Json, path: &[Step], text: String) -> Result<()> {
    *at(block, path).filter(|there| there.is_null()).ok_or_else(damaged)? = text.into();
    Ok(())
}

fn at<'a>(value: &'a mut Json, path: &[Step]) -> Option<&'a mut Json> {
    path.iter().try_fold(value, |value, step| match (step, value) {
        (Step::At(index), Json::Array(items)) => items.get_mut(*index),
        (Step::Field(name), Json::Object(fields)) => fields.get_mut(name),
        _ => None,
    })
}

/// The `src` of something that is [`MEDIA`], itself or in its `props`.
fn is_media(block: &mut Json, path: &[Step]) -> bool {
    let owner = match path {
        [owner @ .., props, src] if props.is("props") && src.is("src") => owner,
        [owner @ .., src] if src.is("src") => owner,
        _ => return false,
    };
    at(block, owner).and_then(|owner| owner.get("type")?.as_str()).is_some_and(|kind| MEDIA.contains(&kind))
}

/* --------------------------------- packing -------------------------------- */

/// As JavaScript counts.
fn is_large(text: &str) -> bool {
    text.len() > LARGE && text.encode_utf16().count() > LARGE
}

/// Every string that is a file of its own, with the way to it; `null` stays.
fn take_long(
    value: &mut Json,
    path: &mut Vec<Step>,
    found: &mut dyn FnMut(&[Step], String) -> Result<()>,
) -> Result<()> {
    let mut each = |step: Step, value: &mut Json| {
        path.push(step);
        let done = take_long(value, path, found);
        path.pop();
        done
    };
    match value {
        Json::String(text) if is_large(text) => {
            let text = std::mem::take(text);
            *value = Json::Null;
            found(path, text)
        }
        Json::Array(items) => {
            items.iter_mut().enumerate().try_for_each(|(index, item)| each(Step::At(index), item))
        }
        Json::Object(fields) => {
            fields.iter_mut().try_for_each(|(name, item)| each(Step::Field(name.clone()), item))
        }
        _ => Ok(()),
    }
}

fn packed(json: &str) -> Result<Zeroizing<Vec<u8>>> {
    if json.len() > SMALL {
        let mut small = flate2::write::ZlibEncoder::new(vec![DEFLATED], flate2::Compression::default());
        small.write_all(json.as_bytes()).map_err(Error::internal)?;
        let small = small.finish().map_err(Error::internal)?;
        if small.len() <= json.len() {
            return Ok(small.into());
        }
    }
    Ok([&[JSON_TEXT], json.as_bytes()].concat().into())
}

/// A base64 data URL as its bytes, if exactly the same comes out again.
fn data_url(url: &str) -> Option<Zeroizing<Vec<u8>>> {
    let (head, body) = url.split_at(url.find(',')? + 1);
    if !head.starts_with("data:") || !head.ends_with(";base64,") || head.len() > 200 {
        return None;
    }
    // Strict about padding and about bits that are left over.
    let file = Zeroizing::new(STANDARD.decode(body).ok()?);
    Some([&[DATA_URL, u8::try_from(head.len()).ok()?], head.as_bytes(), &file].concat().into())
}

/* -------------------------------- unpacking ------------------------------- */

fn read_json<T: DeserializeOwned>(plain: &[u8], max: usize, budget: &mut Budget) -> Result<T> {
    let text = json_text(plain, max.min(budget.0))?;
    budget.spend(text.len())?;
    serde_json::from_slice(&text).map_err(|_| damaged())
}

fn read_string(plain: &[u8], max: usize) -> Result<String> {
    let Some((&DATA_URL, rest)) = plain.split_first() else {
        return serde_json::from_slice(&json_text(plain, max)?).map_err(|_| damaged());
    };
    let (&length, rest) = rest.split_first().ok_or_else(damaged)?;
    let (head, file) = rest.split_at_checked(length.into()).ok_or_else(damaged)?;
    let size = file.len().div_ceil(3).saturating_mul(4).saturating_add(head.len());
    if size > max {
        return Err(too_large());
    }
    let mut url = String::with_capacity(size);
    url.push_str(std::str::from_utf8(head).map_err(|_| damaged())?);
    STANDARD.encode_string(file, &mut url);
    Ok(url)
}

fn json_text(plain: &[u8], max: usize) -> Result<Vec<u8>> {
    let mut text = Vec::new();
    let mut limited = |from: &mut dyn Read| from.take(max as u64 + 1).read_to_end(&mut text);
    match plain.split_first() {
        Some((&JSON_TEXT, mut rest)) => limited(&mut rest),
        Some((&DEFLATED, rest)) => limited(&mut flate2::read::ZlibDecoder::new(rest)),
        _ => return Err(damaged()),
    }
    .map_err(|_| damaged())?;
    if text.len() > max {
        return Err(too_large());
    }
    mend(&mut text);
    Ok(text)
}

/// JavaScript text can be cut in the middle of a character, and is written as
/// `\ud83d` then. Rust text cannot hold that: it gets the character for what
/// cannot be shown, rather than the whole document being lost.
fn mend(json: &mut [u8]) {
    let unit = |json: &[u8], at: usize| -> Option<u32> {
        let hex = json.get(at..at + 6)?.strip_prefix(b"\\u")?;
        u32::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()
    };
    let mut at = 0;
    while let Some(next) = json.get(at..).and_then(|rest| rest.iter().position(|byte| *byte == b'\\')) {
        at += next;
        at += match unit(json, at) {
            None => 2,
            Some(0xd800..=0xdbff) if matches!(unit(json, at + 6), Some(0xdc00..=0xdfff)) => 12,
            Some(0xd800..=0xdfff) => {
                json[at + 2..at + 6].copy_from_slice(b"fffd");
                6
            }
            Some(_) => 6,
        };
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::io::Write;

    use serde_json::json;

    use super::*;

    const DOC: &str = "n1.abc";
    const NAME: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn keys() -> ContentKeys {
        ContentKeys { seal: [7; KEY], name: [9; KEY] }
    }

    fn with_kind(kind: u8, rest: &[u8]) -> Vec<u8> {
        [&[kind], rest].concat()
    }

    fn deflated(parts: impl Iterator<Item = Vec<u8>>) -> Vec<u8> {
        let mut out = flate2::write::ZlibEncoder::new(vec![DEFLATED], flate2::Compression::default());
        parts.for_each(|part| out.write_all(&part).unwrap());
        out.finish().unwrap()
    }

    fn sealed(plain: &[u8]) -> Json {
        let c = encrypt(&keys().seal, plain, &format!("block\n{DOC}\nb")).unwrap();
        json!({ "v": 1, "c": STANDARD.encode(c) })
    }

    fn file(plain: &[u8]) -> Vec<u8> {
        encrypt(&keys().seal, plain, &format!("file\n{NAME}")).unwrap()
    }

    /// Opens what a device with the keys sealed, when each file is this one.
    fn open(plain: &[u8], one: &[u8]) -> Result<Json> {
        keys().open_block(DOC, "b", &sealed(plain), &|_| Ok(file(one)))
    }

    fn open_json(inner: Json) -> Result<Json> {
        open(&with_kind(JSON_TEXT, inner.to_string().as_bytes()), &with_kind(JSON_TEXT, b"\"long\""))
    }

    fn code(result: Result<Json>) -> ErrorCode {
        let error = result.expect_err("refused");
        assert!(!error.message.contains(NAME) && !error.message.contains(DOC));
        error.code
    }

    #[test]
    fn keys_wrap_and_show_nothing() {
        let keys = keys();
        let wrapped = keys.wrap("ym_one").unwrap();
        assert_eq!(wrapped.len(), 12 + 64 + 16);
        assert_ne!(wrapped, keys.wrap("ym_one").unwrap(), "another nonce each time");
        let back = ContentKeys::unwrap(&wrapped, "ym_one").unwrap();
        assert!(back.seal == keys.seal && back.name == keys.name);
        assert!(ContentKeys::unwrap(&wrapped, "ym_two").is_none());
        assert!(ContentKeys::unwrap(&wrapped, "").is_none());
        // Right in all but the length.
        for length in [0, 32, 63, 65, 96] {
            let other = encrypt(&wrapper("ym_one"), &vec![7; length], WRAPPED).unwrap();
            assert!(ContentKeys::unwrap(&other, "ym_one").is_none(), "{length}");
        }
        assert_eq!(format!("{back:?} {back:#?}"), "ContentKeys ContentKeys");
    }

    #[test]
    fn long_strings_go_only_where_one_was_taken_out() {
        let with = |files: Json| {
            open_json(
                json!({ "block": { "type": "x", "props": { "a": [1, null], "s": "t", "n": null } }, "files": files }),
            )
        };
        let good = with(json!([[["props", "a", 1], NAME], [["props", "n"], NAME]])).unwrap();
        assert_eq!(good, json!({ "id": "b", "type": "x", "props": { "a": [1, "long"], "s": "t", "n": "long" } }));
        for path in [
            json!([]),
            json!(["props"]),
            json!(["props", "s"]),
            json!(["props", "s", 0]),
            json!(["props", "other"]),
            json!(["props", "a", 2]),
            json!(["props", "a", "1"]),
            json!(["props", "a", "length"]),
            json!(["props", 0]),
            json!(["props", "a", 1, "more"]),
            json!(["__proto__", "x"]),
            json!(["id"]),
            json!(["props", "a", -1]),
            json!(["props", "a", 1.5]),
            json!(["props", "a", 18446744073709551615u64]),
            json!(["props", null]),
            json!("props"),
            json!(null),
        ] {
            assert_eq!(code(with(json!([[path, NAME]]))), ErrorCode::Unsupported, "{path}");
        }
        // The same place twice, and what is no list of files.
        assert_eq!(code(with(json!([[["props", "n"], NAME], [["props", "n"], NAME]]))), ErrorCode::Unsupported);
        for files in [json!([[["props", "n"]]]), json!([[["props", "n"], 1]]), json!({}), json!(null), json!([1])]
        {
            assert_eq!(code(with(files.clone())), ErrorCode::Unsupported, "{files}");
        }
    }

    #[test]
    fn names_of_files_are_checked_before_anybody_gets_them() {
        for name in ["", "../../etc/passwd", &NAME[1..], &NAME.to_uppercase(), &format!("{NAME}0"), "鱼"] {
            for inner in [json!({ "in": name }), json!({ "block": { "a": null }, "files": [[["a"], name]] })] {
                let plain = with_kind(JSON_TEXT, inner.to_string().as_bytes());
                let refused = keys().open_block(DOC, "b", &sealed(&plain), &|_| panic!("asked for it"));
                assert_eq!(code(refused), ErrorCode::Unsupported, "{name}");
            }
        }
    }

    #[test]
    fn a_file_has_the_block_but_not_another_file() {
        let outside = with_kind(JSON_TEXT, json!({ "in": NAME }).to_string().as_bytes());
        let inside = |inner: Json| open(&outside, &with_kind(JSON_TEXT, inner.to_string().as_bytes()));
        assert_eq!(inside(json!({ "block": { "type": "x" } })).unwrap(), json!({ "id": "b", "type": "x" }));
        for inner in [json!({ "in": NAME }), json!({ "in": NAME, "block": {} }), json!("text"), json!({})] {
            assert_eq!(code(inside(inner)), ErrorCode::Unsupported);
        }
    }

    #[test]
    fn only_blocks_are_blocks() {
        for inner in [
            json!({}),
            json!({ "block": null }),
            json!({ "block": [] }),
            json!({ "block": 1 }),
            json!(null),
            json!([]),
        ] {
            assert_eq!(code(open_json(inner.clone())), ErrorCode::Unsupported, "{inner}");
        }
        for plain in [&b""[..], b"\0", b"\x01", b"\x02", b"\x02\x05ab", b"\x03{}", b"\0{\"block\":{}", b"\0\xff"] {
            assert_eq!(code(open(plain, b"")), ErrorCode::Unsupported, "{plain:?}");
        }
        // Nested deeper than anybody writes: no overflow of the stack.
        let deep = [&b"\0{\"block\":{\"a\":"[..], &vec![b'['; 400_000], &vec![b']'; 400_000], b"}}"].concat();
        assert_eq!(code(open(&deep, b"")), ErrorCode::Unsupported);
    }

    #[test]
    fn unsealed_blocks_are_refused() {
        let good = sealed(b"\0{\"block\":{\"type\":\"x\"}}");
        let open = |props: &Json| keys().open_block(DOC, "b", props, &|_| panic!("no files"));
        assert!(open(&good).is_ok());
        for props in [
            json!({ "text": "from the server" }),
            json!({ "c": good["c"] }),
            json!({ "v": 2, "c": good["c"] }),
            json!({ "v": "1", "c": good["c"] }),
            json!({ "v": 1 }),
            json!({ "v": 1, "c": 5 }),
            json!({ "v": 1, "c": "" }),
            json!({ "v": 1, "c": "not base64!" }),
            json!(null),
        ] {
            assert_eq!(code(open(&props)), ErrorCode::Unsupported, "{props}");
        }
    }

    #[test]
    fn little_that_becomes_much_is_refused() {
        let zeros = |megabytes: usize| {
            let text = std::iter::repeat_n(vec![b'0'; 1 << 20], megabytes);
            deflated(std::iter::once(b"\"".to_vec()).chain(text).chain(std::iter::once(b"\"".to_vec())))
        };
        // In the block, as the file with the block, and as a long string.
        assert_eq!(code(open(&zeros(2), b"")), ErrorCode::TooLarge);
        let inside = with_kind(JSON_TEXT, json!({ "in": NAME }).to_string().as_bytes());
        assert_eq!(code(open(&inside, &zeros(17))), ErrorCode::TooLarge);
        let string = json!({ "block": { "a": null }, "files": [[["a"], NAME]] });
        let string = with_kind(JSON_TEXT, string.to_string().as_bytes());
        assert_eq!(code(open(&string, &zeros(129))), ErrorCode::TooLarge);
        assert_eq!(open(&string, &zeros(20)).unwrap()["a"].as_str().unwrap().len(), 20 << 20);

        // One file in many places is fetched once, and still counts each time.
        let many = |places: usize| {
            let files: Vec<_> = (0..places).map(|i| json!([["a", i], NAME])).collect();
            let inner = json!({ "block": { "a": vec![Json::Null; places] }, "files": files });
            let fetched = Cell::new(0);
            let one = file(&zeros(10));
            let plain = with_kind(JSON_TEXT, inner.to_string().as_bytes());
            let opened = keys().open_block(DOC, "b", &sealed(&plain), &|_| {
                fetched.set(fetched.get() + 1);
                Ok(one.clone())
            });
            assert_eq!(fetched.get(), 1);
            opened
        };
        assert!(many(3).is_ok());
        assert_eq!(code(many(1000)), ErrorCode::TooLarge);
    }

    #[test]
    fn a_lost_file_is_not_damage() {
        let plain = with_kind(JSON_TEXT, json!({ "in": NAME }).to_string().as_bytes());
        let lost = keys().open_block(DOC, "b", &sealed(&plain), &|_| Err(Error::new(ErrorCode::NotFound, "gone")));
        assert_eq!(code(lost), ErrorCode::NotFound);
        // One that is there, but another one.
        let other = encrypt(&keys().seal, b"\0{}", &format!("file\n{}", NAME.replace('0', "1"))).unwrap();
        let swapped = keys().open_block(DOC, "b", &sealed(&plain), &|_| Ok(other.clone()));
        assert_eq!(code(swapped), ErrorCode::Unsupported);
    }

    /// The block, its marked places, and how often a file was asked for.
    fn light(block: Json, paths: Json, one: &[u8]) -> (Json, Vec<Place>, usize) {
        let files: Vec<_> = paths.as_array().unwrap().iter().map(|path| json!([path, NAME])).collect();
        let plain = with_kind(JSON_TEXT, json!({ "block": block, "files": files }).to_string().as_bytes());
        let asked = Cell::new(0);
        let fetch = |_: &str| {
            asked.set(asked.get() + 1);
            Ok(file(one))
        };
        let mut budget = Budget(MAX_OPENED);
        let opened = keys().open_inner(DOC, "b", &sealed(&plain), &fetch, &mut budget).unwrap();
        let (block, marked) = opened.fill(&keys(), &fetch, &mut budget, true).unwrap();
        (block, marked, asked.get())
    }

    #[test]
    fn a_light_read_asks_when_it_cannot_know() {
        let marker = format!("{MARKER}{NAME}");
        let url = [&[DATA_URL, 13][..], b"data:;base64,", b"abc"].concat();
        let text = b"\0\"long\"";
        // Known by its place, whatever it is.
        for kind in MEDIA {
            let (block, marked, asked) =
                light(json!({ "type": kind, "props": { "src": null } }), json!([["props", "src"]]), &url);
            assert_eq!((block["props"]["src"].as_str(), marked.len(), asked), (Some(&*marker), 1, 0), "{kind}");
        }
        let board = json!({ "type": "board", "props": { "data": { "elements": [{ "type": "image", "src": null }, { "type": "note", "src": null }] } } });
        let paths = json!([["props", "data", "elements", 0, "src"], ["props", "data", "elements", 1, "src"]]);
        let (block, marked, asked) = light(board, paths, text);
        let elements = &block["props"]["data"]["elements"];
        assert_eq!((&elements[0]["src"], &elements[1]["src"]), (&json!(marker), &json!("long")));
        assert_eq!((marked.len(), asked), (1, 1));
        // Anywhere else it is opened: text comes whole, and only a file is left out.
        for (block, path) in [
            (
                json!({ "type": "paragraph", "props": {}, "content": [{ "text": null }] }),
                json!(["content", 0, "text"]),
            ),
            (json!({ "type": "code", "props": { "text": null } }), json!(["props", "text"])),
            (json!({ "type": "code", "props": { "src": null } }), json!(["props", "src"])),
            (json!({ "type": "image", "props": { "alt": null } }), json!(["props", "alt"])),
            (json!({ "type": "image", "props": { "more": { "src": null } } }), json!(["props", "more", "src"])),
            (json!({ "src": null }), json!(["src"])),
            (json!({ "type": ["image"], "props": { "src": null } }), json!(["props", "src"])),
        ] {
            let end = |mut block: Json| {
                let path: Vec<Step> = serde_json::from_value(path.clone()).unwrap();
                at(&mut block, &path).unwrap().take()
            };
            let (whole, marked, asked) = light(block.clone(), json!([path]), text);
            assert_eq!((end(whole), marked.len(), asked), (json!("long"), 0, 1), "{path}");
            let (left, marked, asked) = light(block.clone(), json!([path]), &url);
            assert_eq!((end(left), marked.len(), asked), (json!(marker), 1, 1), "{path}");
        }
    }

    #[test]
    fn a_light_read_is_as_strict() {
        let refused = |block: Json, path: Json, name: &str| {
            let inner = json!({ "block": block, "files": [[path, name]] });
            let props = sealed(&with_kind(JSON_TEXT, inner.to_string().as_bytes()));
            let files = |_: &str| -> Result<Vec<u8>> { panic!("asked for it") };
            let mut budget = Budget(MAX_OPENED);
            let opened = keys().open_inner(DOC, "b", &props, &files, &mut budget)?;
            opened.fill(&keys(), &files, &mut budget, true).map(|(block, _)| block)
        };
        let image = |src: Json| json!({ "type": "image", "props": { "src": src } });
        assert!(refused(image(json!(null)), json!(["props", "src"]), NAME).is_ok());
        assert_eq!(code(refused(image(json!("there")), json!(["props", "src"]), NAME)), ErrorCode::Unsupported);
        assert_eq!(
            code(refused(json!({ "type": "image", "props": {} }), json!(["props", "src"]), NAME)),
            ErrorCode::Unsupported
        );
        assert_eq!(code(refused(image(json!(null)), json!(["props", "src"]), "../x")), ErrorCode::Unsupported);
    }

    #[test]
    fn half_characters_become_a_mark() {
        let mended = |text: &str| {
            let mut bytes = text.as_bytes().to_vec();
            mend(&mut bytes);
            serde_json::from_slice::<String>(&bytes).unwrap()
        };
        assert_eq!(mended(r#""a\ud83dz""#), "a\u{fffd}z");
        assert_eq!(mended(r#""\ude00\ud83d\ude00\ud83d""#), "\u{fffd}\u{1f600}\u{fffd}");
        assert_eq!(mended(r#""\ud83d\ud83d\ude00\ud83d\n""#), "\u{fffd}\u{1f600}\u{fffd}\n");
        assert_eq!(mended(r#""\\ud83d \\\ud83d \u9c7c""#), "\\ud83d \\\u{fffd} 鱼");
        for cut in [&b"\\"[..], b"\\u", b"\\ud83", b"\\ud83d", b"\\ud83d\\", b"\\ud83d\\u"] {
            mend(&mut cut.to_vec());
        }
    }

    #[test]
    fn what_is_sealed_here_opens_again() {
        let long = "长".repeat(40_000);
        let picture = format!("data:image/png;base64,{}", STANDARD.encode([5; 60_000]));
        let block = json!({ "id": "b", "type": "board", "props": {
            "src": picture, "note": long, "again": long, "few": "几个字", "known": "yueditor:file/x",
        }});
        let known: Place = (vec![Step::Field("props".into()), Step::Field("known".into())], NAME.into());
        let sealed = keys().seal_block(DOC, &block, &[known]).unwrap();
        // The same words are one file.
        assert_eq!(sealed.files.len(), 2);
        let stored: Json = serde_json::from_str(&sealed.json).unwrap();
        assert_eq!((&stored["id"], &stored["type"]), (&json!("b"), &json!("sealed")));
        assert_eq!(stored["props"]["blobs"].as_array().unwrap().len(), 3);
        assert!(!sealed.json.contains("几个字"));

        let files = |name: &str| {
            let found = sealed.files.iter().find(|(it, _)| it == name);
            Ok(found.map_or_else(|| file(&with_kind(JSON_TEXT, b"\"known\"")), |(_, bytes)| bytes.clone()))
        };
        let mut whole = block.clone();
        whole["props"]["known"] = "known".into();
        assert_eq!(keys().open_block(DOC, "b", &stored["props"], &files).unwrap(), whole);
        // Nowhere else.
        assert_eq!(code(keys().open_block(DOC, "c", &stored["props"], &files)), ErrorCode::Unsupported);

        // Much that is short is a file as well.
        let many = json!({ "id": "b", "type": "x", "props": { "all": vec!["words"; 9000] } });
        let sealed = keys().seal_block(DOC, &many, &[]).unwrap();
        assert_eq!(sealed.files.len(), 1);
        let stored: Json = serde_json::from_str(&sealed.json).unwrap();
        let files = |_: &str| Ok(sealed.files[0].1.clone());
        assert_eq!(keys().open_block(DOC, "b", &stored["props"], &files).unwrap(), many);

        let plain = keys().seal_block(DOC, &json!({ "id": "b", "type": "p", "props": {} }), &[]).unwrap();
        assert!(plain.files.is_empty() && !plain.json.contains("blobs"));
        let nowhere: Place = (vec![Step::Field("no".into())], NAME.into());
        assert!(keys().seal_block(DOC, &many, &[nowhere]).is_err());
    }
}
