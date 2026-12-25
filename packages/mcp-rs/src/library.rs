//! Reads what `createLibrarySync` and `createVersionSync` of
//! `@yumg/yueditor/sync` keep on the server.
//!
//! The index is a document with a block for each item: its type, its `item`
//! (the properties) and the name of its `doc`. The versions of an item are the
//! document `versions.<item>`, a block for each, with what is said `about` it
//! and its `blocks`. All blocks are sealed.

use std::collections::HashMap;

use serde::Deserialize;
use yueditor_server::storage::DocStore;
use yueditor_server::{encode_cursor, DocHead, Error, ErrorCode, Result, ScanQuery};

use crate::vault::{damaged, Budget, ContentKeys, Files, Opened, Place, Step, MAX_JSON, MAX_OPENED};
use crate::Json;

/// Times a document is read again because a device was writing.
const MAX_ATTEMPTS: usize = 8;
/// Other requests wait for the storage while it reads one page.
const PAGE_BLOCKS: usize = 1000;
const PAGE_BYTES: usize = 4 << 20;

/// An item of the application's: a document, a folder.
#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub id: String,
    /// Of the application's own: `note`, `notebook`.
    pub kind: String,
    pub props: serde_json::Map<String, Json>,
    /// The name of its document on the server; `None` when it has none.
    pub doc: Option<String>,
}

/// All items at one time.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Index {
    /// Another one whenever the index was changed; empty if there is none yet.
    pub rev: String,
    pub items: Vec<Item>,
    /// The ids of items that cannot be opened.
    pub damaged: Vec<String>,
    /// To write it: see [`Writer`](crate::write::Writer).
    pub stand: Stand,
    /// By the item, the cursor its document was last written at.
    pub cursors: HashMap<String, String>,
    /// After a light read, the files that are left out. `block` is the item,
    /// and the way to it begins with `props`, `item`.
    pub marks: Vec<Mark>,
}

/// What a document of the server was when it was read, for a write that only
/// counts if it still is.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Stand {
    pub cursor: String,
    /// Of each block, as it is stored.
    pub hashes: HashMap<String, String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Document {
    /// Another one whenever the document was changed on the server.
    pub rev: String,
    pub blocks: Vec<Json>,
    /// After a light read, the files that are left out. Otherwise empty.
    pub marks: Vec<Mark>,
    /// Empty for one that is not on the server, and for a version.
    pub stand: Stand,
}

/// A place where a light read left `yueditor:file/<name>` instead of the data
/// URL of a picture or an attachment. A text that only says so has no mark.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mark {
    /// The id of the block it is in.
    pub block: String,
    /// The way to it from the block: `props`, `src`.
    pub path: Vec<Step>,
    /// For [`Library::file`].
    pub file: String,
}

/// What is said about a version, without its content.
#[derive(Debug, Clone, PartialEq)]
pub struct Version {
    pub id: String,
    /// When it was saved, in milliseconds since 1970.
    pub time: i64,
    pub name: Option<String>,
    pub note: Option<String>,
    /// Somebody said to keep it. Those with a name, or not `automatic`, are
    /// not cleaned up either.
    pub kept: bool,
    pub automatic: bool,
    /// Why an automatic one was saved: `idle`, `before-import`.
    pub trigger: Option<String>,
    pub created_by: Option<String>,
    pub contributors: Vec<String>,
    /// How many blocks and characters it has.
    pub blocks: u64,
    pub chars: u64,
}

/// A user's documents on the server, opened as they are read. Nothing is
/// remembered: whoever asks often keeps what they got, and compares `rev`.
#[derive(Clone, Copy)]
pub struct Library<'a> {
    store: &'a dyn DocStore,
    pub(crate) place: &'a str,
    pub(crate) keys: &'a ContentKeys,
    files: Files<'a>,
    pub(crate) name: &'a str,
}

/// All blocks of a document at one time.
struct Rows {
    rev: String,
    /// Their ids, and their JSON as it is stored.
    blocks: Vec<(String, String)>,
    stand: Stand,
}

#[derive(Deserialize)]
struct Sealed {
    #[serde(rename = "type")]
    kind: String,
    props: Json,
}

impl<'a> Library<'a> {
    /// `place`: what stands before the names of all documents of the user, with
    /// the `/`. `files` fetches a sealed file of the user's by name.
    pub fn new(store: &'a dyn DocStore, place: &'a str, keys: &'a ContentKeys, files: Files<'a>) -> Self {
        Self { store, place, keys, files, name: "index" }
    }

    /// Another one of the same user: the `name` option of `createLibrarySync`.
    pub fn named(self, name: &'a str) -> Self {
        Self { name, ..self }
    }

    /* -------------------------------- items ------------------------------- */

    /// The items that can be opened: [`index`](Self::index) says if others cannot.
    pub fn items(&self) -> Result<Vec<Item>> {
        Ok(self.index()?.items)
    }

    /// An item that is damaged does not take the others with it. When none can
    /// be opened, these are not the keys, and it fails.
    pub fn index(&self) -> Result<Index> {
        self.index_as(false)
    }

    /// The same without the pictures that items have in their properties.
    pub fn index_light(&self) -> Result<Index> {
        self.index_as(true)
    }

    fn index_as(&self, light: bool) -> Result<Index> {
        let Some(Rows { rev, blocks, stand }) = self.read(self.name)? else { return Ok(Index::default()) };
        let mut index = Index { rev, stand, ..Index::default() };
        for (id, json) in blocks {
            match self.item(&id, &json, light) {
                Ok((item, cursor, marked)) => {
                    index.marks.extend(marked.into_iter().map(|(path, file)| Mark {
                        block: id.clone(),
                        path,
                        file,
                    }));
                    index.cursors.extend(cursor.map(|cursor| (id, cursor)));
                    index.items.push(item);
                }
                Err(Error {
                    code: ErrorCode::Unsupported | ErrorCode::NotFound | ErrorCode::TooLarge, ..
                }) => {
                    index.damaged.push(id);
                }
                // The storage, not the item: it may be fine the next time.
                Err(error) => return Err(error),
            }
        }
        if index.items.is_empty() && !index.damaged.is_empty() {
            return Err(damaged());
        }
        Ok(index)
    }

    /// Only the `rev` of the index, which costs next to nothing.
    pub fn index_head(&self) -> Result<Option<String>> {
        self.rev(self.name)
    }

    fn item(&self, id: &str, json: &str, light: bool) -> Result<(Item, Option<String>, Vec<Place>)> {
        let mut budget = Budget(MAX_JSON);
        let opened = self.open(self.name, id, json, &mut budget)?;
        let (mut entry, marked) = opened.fill(self.keys, self.files, &mut budget, light)?;
        let Json::String(kind) = entry["type"].take() else { return Err(damaged()) };
        let Json::Object(props) = take(&mut entry, "item") else { return Err(damaged()) };
        let doc = match take(&mut entry, "doc") {
            Json::Null => None,
            Json::String(doc) => Some(doc),
            _ => return Err(damaged()),
        };
        let cursor = take(&mut entry, "cursor").as_str().map(String::from);
        Ok((Item { id: id.into(), kind, props, doc }, cursor, marked))
    }

    /* ------------------------------ documents ----------------------------- */

    /// All of it, in order. `None`: the item has no document, or the server
    /// does not have it. With an `item.doc` that mostly means it is empty: the
    /// devices only send a document once there is a block in it.
    pub fn document(&self, item: &Item) -> Result<Option<Document>> {
        self.document_as(item, false)
    }

    /// The same without its pictures and attachments, to search in it or to
    /// make text of it. All text is there, however long. Files that are where
    /// the editor has them are not even fetched; one in a block of another kind
    /// is, to see that it is no text, and dropped. Small ones, which the devices
    /// leave in the block, are there.
    pub fn document_light(&self, item: &Item) -> Result<Option<Document>> {
        self.document_as(item, true)
    }

    fn document_as(&self, item: &Item, light: bool) -> Result<Option<Document>> {
        let Some(doc) = &item.doc else { return Ok(None) };
        let Some(Rows { rev, blocks, stand }) = self.read(doc)? else { return Ok(None) };
        let mut budget = Budget(MAX_OPENED);
        let mut document = Document { rev, stand, blocks: Vec::with_capacity(blocks.len()), marks: Vec::new() };
        for (id, json) in blocks {
            let opened = self.open(doc, &id, &json, &mut budget)?.with_id(&id);
            let (block, marked) = opened.fill(self.keys, self.files, &mut budget, light)?;
            document.blocks.push(block);
            document.marks.extend(marked.into_iter().map(|(path, file)| Mark { block: id.clone(), path, file }));
        }
        Ok(Some(document))
    }

    /// What a [`Mark`] stands for: one long string, mostly a data URL.
    ///
    /// Any file of the user's opens here, whichever document it is in: whoever
    /// may not see all of them must only get those marked in what they see.
    pub fn file(&self, name: &str) -> Result<Json> {
        self.keys.open_file(name, self.files).map(Json::String)
    }

    /// Only the `rev` of its document, which costs next to nothing.
    pub fn head(&self, item: &Item) -> Result<Option<String>> {
        item.doc.as_deref().map_or(Ok(None), |doc| self.rev(doc))
    }

    /* ------------------------------- versions ----------------------------- */

    /// The newest first. Long ones are fetched to look inside, but not their
    /// pictures.
    pub fn versions(&self, item: &Item) -> Result<Vec<Version>> {
        let doc = versions_of(&item.id);
        let Some(Rows { blocks, .. }) = self.read(&doc)? else { return Ok(Vec::new()) };
        let mut versions = blocks
            .iter()
            .map(|(id, json)| {
                // Nothing of one is kept for the next.
                let mut budget = Budget(MAX_OPENED);
                let mut opened = self.open(&doc, id, json, &mut budget)?;
                drop(take(&mut opened.block, "blocks"));
                opened.files.retain(|(path, _)| is_in(path, "about"));
                let (mut block, _) = opened.fill(self.keys, self.files, &mut budget, false)?;
                version_of(id, &take(&mut block, "about"))
            })
            .collect::<Result<Vec<_>>>()?;
        versions.sort_by_key(|version| std::cmp::Reverse(version.time));
        Ok(versions)
    }

    /// The blocks of a version; `None` if there is no such one.
    pub fn version(&self, item: &Item, id: &str) -> Result<Option<Vec<Json>>> {
        Ok(self.version_as(item, id, false)?.map(|(blocks, _)| blocks))
    }

    /// The same as [`document_light`](Self::document_light), for a version.
    pub fn version_light(&self, item: &Item, id: &str) -> Result<Option<(Vec<Json>, Vec<Mark>)>> {
        self.version_as(item, id, true)
    }

    fn version_as(&self, item: &Item, id: &str, light: bool) -> Result<Option<(Vec<Json>, Vec<Mark>)>> {
        let doc = versions_of(&item.id);
        let mut json = None;
        self.store.block(&self.at(&doc), id, &mut |row| json = row.block.map(str::to_string))?;
        let Some(json) = json else { return Ok(None) };
        let mut budget = Budget(MAX_OPENED);
        let mut opened = self.open(&doc, id, &json, &mut budget)?;
        opened.files.retain(|(path, _)| is_in(path, "blocks"));
        let (mut block, marked) = opened.fill(self.keys, self.files, &mut budget, light)?;
        let Json::Array(blocks) = take(&mut block, "blocks") else { return Err(damaged()) };
        if !blocks.iter().all(Json::is_object) {
            return Err(damaged());
        }
        let mark = |(mut path, file): Place| {
            // From the block: without `props`, `blocks` and which of them.
            let rest = path.split_off(path.len().min(3));
            let Some(Step::At(index)) = path.pop() else { return Err(damaged()) };
            let block = blocks.get(index).and_then(|block| block.get("id")?.as_str()).ok_or_else(damaged)?;
            Ok(Mark { block: block.into(), path: rest, file })
        };
        let marks = marked.into_iter().map(mark).collect::<Result<_>>()?;
        Ok(Some((blocks, marks)))
    }

    /* -------------------------------- reading ----------------------------- */

    /// For a write that does not depend on what is there.
    pub(crate) fn stand(&self, doc: &str) -> Result<Stand> {
        Ok(self.read(doc)?.map(|rows| rows.stand).unwrap_or_default())
    }

    fn at(&self, doc: &str) -> String {
        format!("{}{doc}", self.place)
    }

    fn rev(&self, doc: &str) -> Result<Option<String>> {
        Ok(self.store.head(&self.at(doc))?.as_ref().map(rev_of))
    }

    /// All blocks, in order, as one commit left them.
    fn read(&self, doc: &str) -> Result<Option<Rows>> {
        let doc = self.at(doc);
        for _ in 0..MAX_ATTEMPTS {
            let Some(head) = self.store.head(&doc)? else { return Ok(None) };
            let mut blocks = Vec::new();
            let mut stand = Stand { cursor: encode_cursor(head.rev), hashes: HashMap::new() };
            let mut last: Option<(String, String)> = None;
            loop {
                let after = last.take();
                let query = ScanQuery {
                    since_rev: -1,
                    up_to_rev: head.rev,
                    after: after.as_ref().map(|(key, id)| (key.as_str(), id.as_str())),
                    include_deleted: false,
                    limit: PAGE_BLOCKS,
                    max_bytes: PAGE_BYTES,
                };
                let more = self.store.scan(&doc, &query, &mut |row| {
                    blocks.extend(row.block.map(|block| (row.id.to_string(), block.to_string())));
                    stand.hashes.extend(row.hash.map(|hash| (row.id.to_string(), hash.to_string())));
                    last = Some((row.key.to_string(), row.id.to_string()));
                })?;
                if !more || last.is_none() {
                    break;
                }
            }
            // Pages are read one after the other. The horizon says nothing: it
            // also changes when deleted blocks are forgotten.
            let rev = rev_of(&head);
            if self.store.head(&doc)?.is_some_and(|now| rev_of(&now) == rev) {
                return Ok(Some(Rows { rev, blocks, stand }));
            }
        }
        Err(Error::new(ErrorCode::Conflict, "The document is busy; try again"))
    }

    fn open(&self, doc: &str, id: &str, json: &str, budget: &mut Budget) -> Result<Opened> {
        let block: Sealed = serde_json::from_str(json).map_err(|_| damaged())?;
        if block.kind != "sealed" {
            return Err(damaged());
        }
        self.keys.open_inner(doc, id, &block.props, self.files, budget)
    }
}

/// With the time: a document that was deleted and sent anew counts from 1 again.
fn rev_of(head: &DocHead) -> String {
    format!("{}-{}", encode_cursor(head.rev), head.updated_at)
}

pub(crate) fn versions_of(item: &str) -> String {
    format!("versions.{item}")
}

/// Leads into this field of the `props`.
fn is_in(path: &[Step], name: &str) -> bool {
    matches!(path, [props, field, ..] if props.is("props") && field.is(name))
}

/// Out of the `props` of a block; `null` if it is not there.
fn take(block: &mut Json, name: &str) -> Json {
    block.get_mut("props").and_then(|props| props.get_mut(name)).map_or(Json::Null, Json::take)
}

fn version_of(id: &str, about: &Json) -> Result<Version> {
    // JavaScript only has numbers with a point.
    let number = |value: Option<&Json>| value.and_then(Json::as_f64);
    let text =
        |name: &str| about.get(name).and_then(Json::as_str).filter(|text| !text.is_empty()).map(String::from);
    let count = |name: &str| number(about.get("stats").and_then(|stats| stats.get(name))).unwrap_or(0.0) as u64;
    let contributors = about.get("contributors").and_then(Json::as_array).into_iter().flatten();
    Ok(Version {
        id: id.into(),
        time: number(about.get("createdAt")).ok_or_else(damaged)? as i64,
        name: text("name"),
        note: text("note"),
        kept: about.get("pinned") == Some(&Json::Bool(true)),
        automatic: text("kind").as_deref() == Some("auto"),
        trigger: text("trigger"),
        created_by: text("createdBy"),
        contributors: contributors.filter_map(Json::as_str).map(String::from).collect(),
        blocks: count("blocks"),
        chars: count("chars"),
    })
}
