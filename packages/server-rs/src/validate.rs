//! A push as it came, checked. Blocks are read one at a time: a push of many
//! megabytes takes little more memory than its own size.

use std::collections::{HashMap, HashSet};

use serde_json::value::RawValue;

use crate::canonical::{BlockContent, Hash, Json};
use crate::error::{Error, ErrorCode, Result};
use crate::types::{Limits, BLOCKS_MODEL, PROTOCOL_VERSION};

const MAX_ID: usize = 128;
const MAX_TYPE: usize = 64;

pub(crate) struct Push<'a> {
    pub push_id: String,
    pub base: String,
    /// Tells a retry from an id used twice.
    pub digest: String,
    pub changes: Vec<Change<'a>>,
}

pub(crate) struct Change<'a> {
    pub id: String,
    pub op: Op<'a>,
}

pub(crate) enum Op<'a> {
    Put {
        block: &'a RawValue,
        hash: String,
        base_hash: Option<String>,
        /// Not given: it stays where it is.
        after: Option<Option<String>>,
    },
    Move {
        after: Option<String>,
    },
    Delete {
        base_hash: String,
    },
}

impl Op<'_> {
    pub fn after(&self) -> Option<&str> {
        match self {
            Self::Put { after, .. } => after.as_ref()?.as_deref(),
            Self::Move { after } => after.as_deref(),
            Self::Delete { .. } => None,
        }
    }
}

pub(crate) type Fields<'a> = HashMap<String, &'a RawValue>;

pub(crate) fn fields<'a>(raw: &'a RawValue, or: &str) -> Result<Fields<'a>> {
    serde_json::from_str(raw.get()).map_err(|_| Error::bad_request(or))
}

fn text(raw: Option<&&RawValue>) -> Option<String> {
    serde_json::from_str(raw?.get()).ok()
}

fn is_null(raw: Option<&&RawValue>) -> bool {
    raw.is_some_and(|raw| raw.get() == "null")
}

/// As long as JavaScript finds it.
fn length(text: &str) -> usize {
    text.encode_utf16().count()
}

fn check_id(raw: Option<&&RawValue>, what: &str) -> Result<String> {
    text(raw)
        .filter(|id| !id.is_empty() && length(id) <= MAX_ID)
        .ok_or_else(|| Error::bad_request(format!("{what} must be a string of 1–{MAX_ID} characters")))
}

fn check_hash(raw: Option<&&RawValue>) -> Result<String> {
    text(raw)
        .filter(|hash| hash.len() == 32 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .ok_or_else(|| Error::bad_request("baseHash must be a block hash"))
}

fn check_after(raw: &&RawValue) -> Result<Option<String>> {
    if is_null(Some(raw)) {
        return Ok(None);
    }
    check_id(Some(raw), "after").map(Some)
}

/// Check a block's shape and size. What types there are is the host's business.
fn check_block(raw: &RawValue, limits: &Limits) -> Result<(String, BlockContent)> {
    let block = fields(raw, "A block must be an object")?;
    if let Some(field) = block.keys().find(|key| !matches!(key.as_str(), "id" | "type" | "props" | "content")) {
        return Err(Error::bad_request(format!("Unknown block field \"{field}\"")));
    }
    let id = check_id(block.get("id"), "Block id")?;
    let kind = text(block.get("type"))
        .filter(|kind| !kind.is_empty() && length(kind) <= MAX_TYPE)
        .ok_or_else(|| Error::bad_request(format!("Block type must be a string of 1–{MAX_TYPE} characters")))?;
    // Before it is read as a whole.
    let bytes = raw.get().len();
    if bytes > limits.max_block_bytes {
        return Err(Error::new(
            ErrorCode::TooLarge,
            format!("Block {id} is {bytes} bytes; the limit is {}", limits.max_block_bytes),
        ));
    }
    let read = |raw: &RawValue| Json::parse(raw).map_err(|_| Error::bad_request("The body is not valid JSON"));
    let props = block.get("props").copied().map(read).transpose()?;
    let props = props
        .filter(|props| props.value.is_object())
        .ok_or_else(|| Error::bad_request("Block props must be an object"))?;
    let content = block.get("content").copied().map(read).transpose()?;
    if let Some(content) = &content {
        let runs = content.value.as_array().ok_or_else(|| Error::bad_request("Block content must be an array"))?;
        for run in runs {
            if !run.get("text").is_some_and(|text| text.is_string()) {
                return Err(Error::bad_request("Block content must be text runs"));
            }
            if run.get("marks").is_some_and(|marks| !marks.is_object()) {
                return Err(Error::bad_request("Run marks must be an object"));
            }
        }
    }
    Ok((id, BlockContent { kind, props, content }))
}

/// Checks a change, and adds it to the digest: canonical JSON, keys in order.
fn check_change<'a>(raw: &'a RawValue, limits: &Limits, digest: &mut Hash) -> Result<Change<'a>> {
    let change = fields(raw, "A change must be an object")?;
    let id = check_id(change.get("id"), "Change id")?;
    let after = change.get("after").map(check_after);
    digest.text("{");
    let write_after = |digest: &mut Hash, after: &Option<String>| {
        digest.text("\"after\":");
        match after {
            Some(id) => digest.string(id),
            None => digest.text("null"),
        }
        digest.text(",");
    };
    let write_base = |digest: &mut Hash, hash: Option<&String>| {
        digest.text("\"baseHash\":");
        match hash {
            Some(hash) => digest.string(hash),
            None => digest.text("null"),
        }
        digest.text(",");
    };
    let name = text(change.get("op")).unwrap_or_else(|| "undefined".into());
    let op = match name.as_str() {
        "put" => {
            let raw =
                change.get("block").copied().ok_or_else(|| Error::bad_request("A block must be an object"))?;
            let (block_id, content) = check_block(raw, limits)?;
            if block_id != id {
                return Err(Error::bad_request(format!("Block id {block_id} does not match change id {id}")));
            }
            let base_hash = match change.get("baseHash") {
                hash if is_null(hash) => None,
                hash => Some(check_hash(hash)?),
            };
            if base_hash.is_none() && after.is_none() {
                return Err(Error::bad_request(format!("New block {id} needs \"after\"")));
            }
            let after = after.transpose()?;
            if let Some(after) = &after {
                write_after(digest, after);
            }
            write_base(digest, base_hash.as_ref());
            digest.text("\"block\":");
            content.write(digest, Some(&id));
            digest.text(",");
            Op::Put { block: raw, hash: content.hash(), base_hash, after }
        }
        "move" => {
            let after = after.ok_or_else(|| Error::bad_request(format!("Move of {id} needs \"after\"")))??;
            write_after(digest, &after);
            Op::Move { after }
        }
        "delete" => {
            let base_hash = check_hash(change.get("baseHash"))?;
            write_base(digest, Some(&base_hash));
            Op::Delete { base_hash }
        }
        _ => return Err(Error::bad_request(format!("Unknown op {name}"))),
    };
    digest.text("\"id\":");
    digest.string(&id);
    digest.text(",\"op\":");
    digest.string(&name);
    digest.text("}");
    Ok(Change { id, op })
}

pub(crate) fn check_push<'a>(body: &'a RawValue, limits: &Limits) -> Result<Push<'a>> {
    let body = fields(body, "The body must be an object")?;
    let shown = |name: &str| {
        let raw = body.get(name);
        text(raw).unwrap_or_else(|| raw.map_or("undefined", |raw| raw.get()).chars().take(40).collect())
    };
    let version = body.get("v").and_then(|raw| serde_json::from_str::<f64>(raw.get()).ok());
    if version != Some(f64::from(PROTOCOL_VERSION)) {
        let message = format!("Protocol version {} is not supported", shown("v"));
        return Err(Error::new(ErrorCode::Unsupported, message));
    }
    if text(body.get("model")).as_deref() != Some(BLOCKS_MODEL) {
        let message = format!("Model {} is not supported", shown("model"));
        return Err(Error::new(ErrorCode::Unsupported, message));
    }
    let push_id = check_id(body.get("pushId"), "pushId")?;
    let base = text(body.get("base")).ok_or_else(|| Error::bad_request("base must be a cursor string"))?;
    let raw: Vec<&RawValue> = body
        .get("changes")
        .and_then(|raw| serde_json::from_str(raw.get()).ok())
        .ok_or_else(|| Error::bad_request("changes must be an array"))?;
    if raw.len() > limits.max_changes_per_push {
        let message = format!("{} changes; the limit is {}", raw.len(), limits.max_changes_per_push);
        return Err(Error::new(ErrorCode::TooLarge, message));
    }

    let mut digest = Hash::default();
    digest.text("{\"base\":");
    digest.string(&base);
    digest.text(",\"changes\":[");
    let mut seen = HashSet::with_capacity(raw.len());
    let mut changes = Vec::with_capacity(raw.len());
    for (i, raw) in raw.into_iter().enumerate() {
        if i > 0 {
            digest.text(",");
        }
        let change = check_change(raw, limits, &mut digest)?;
        if !seen.insert(change.id.clone()) {
            return Err(Error::bad_request(format!("Block {} appears twice", change.id)));
        }
        changes.push(change);
    }
    digest.text("],\"model\":");
    digest.string(BLOCKS_MODEL);
    digest.text(",\"pushId\":");
    digest.string(&push_id);
    digest.text(&format!(",\"v\":{PROTOCOL_VERSION}}}"));
    Ok(Push { push_id, base, digest: digest.finish(), changes })
}
