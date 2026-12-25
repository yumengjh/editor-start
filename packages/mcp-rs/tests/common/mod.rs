//! What the editor itself sealed and synced: `fixtures/make.mjs` made it, and
//! says what was in it.
#![allow(dead_code)] // Not every test needs all of it.

use std::cell::RefCell;
use std::collections::BTreeMap;

use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{Map, Value};
use yueditor_mcp::vault::ContentKeys;
use yueditor_server::storage::DocStore;
use yueditor_server::{Commit, Content, Error, ErrorCode, PushRecord, Result, Write};

pub const ME: &str = "me/";

pub struct Fixture {
    pub json: Value,
    pub files: BTreeMap<String, Vec<u8>>,
    /// The names of the files that were asked for.
    pub asked: RefCell<Vec<String>>,
}

pub fn text(value: &Value) -> &str {
    value.as_str().unwrap()
}

pub fn bytes(value: &Value) -> Vec<u8> {
    STANDARD.decode(text(value)).unwrap()
}

pub fn list(value: &Value) -> &Vec<Value> {
    value.as_array().unwrap()
}

pub fn push(id: &str) -> PushRecord {
    PushRecord { push_id: id.into(), digest: String::new(), response: String::new() }
}

pub fn write<'a>(id: &'a str, key: &str, content: Content<'a>) -> Write<'a> {
    Write { id, key: key.into(), content }
}

impl Fixture {
    pub fn new() -> Self {
        let json: Value = serde_json::from_str(include_str!("../fixtures/library.json")).unwrap();
        let files = json["files"].as_object().unwrap().iter().map(|(name, file)| (name.clone(), bytes(file)));
        Self { files: files.collect(), asked: RefCell::default(), json }
    }

    pub fn keys(&self) -> ContentKeys {
        ContentKeys::unwrap(&bytes(&self.json["wrapped"]), text(&self.json["agent"])).unwrap()
    }

    pub fn file(&self, name: &str) -> Result<Vec<u8>> {
        self.asked.borrow_mut().push(name.into());
        self.files.get(name).cloned().ok_or_else(|| Error::new(ErrorCode::NotFound, "No such file"))
    }

    pub fn rows<'a>(&'a self, doc: &'a str) -> impl Iterator<Item = &'a Value> {
        list(&self.json["blocks"]).iter().filter(move |row| row["doc"] == doc)
    }

    /// What was synced, as the user's part of the server.
    pub fn fill<S: DocStore>(&self, store: S) -> S {
        for head in list(&self.json["heads"]) {
            let doc = text(&head["doc"]);
            let blocks = self.rows(doc).map(|row| {
                let content = match row["block"].as_str() {
                    Some(json) => Content::Block { json, hash: text(&row["hash"]) },
                    None => Content::Deleted,
                };
                write(text(&row["id"]), text(&row["key"]), content)
            });
            let push = push("all");
            let commit = Commit {
                expect_rev: 0,
                rev: head["rev"].as_i64().unwrap(),
                now: head["updated_at"].as_i64().unwrap(),
                blocks: blocks.collect(),
                push: &push,
            };
            assert!(store.commit(&format!("{ME}{doc}"), &commit).unwrap());
        }
        store
    }

    /// What was in it, with the long strings.
    pub fn plain(&self, name: &str) -> Value {
        fn whole(value: &Value, long: &Map<String, Value>) -> Value {
            match value {
                Value::String(text) => long.get(text).map_or_else(
                    || value.clone(),
                    |long| long["value"].as_str().unwrap().repeat(long["times"].as_u64().unwrap() as usize).into(),
                ),
                Value::Array(items) => items.iter().map(|item| whole(item, long)).collect(),
                Value::Object(fields) => {
                    Value::Object(fields.iter().map(|(name, value)| (name.clone(), whole(value, long))).collect())
                }
                _ => value.clone(),
            }
        }
        whole(&self.json["plain"][name], self.json["long"].as_object().unwrap())
    }
}
