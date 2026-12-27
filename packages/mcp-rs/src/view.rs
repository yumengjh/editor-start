//! The library as one agent may see it. Tools get nothing else: whatever is
//! not for this agent looks here as if it were not there, in every answer,
//! with the same words.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, PoisonError};

use yueditor_server::storage::DocStore;
use yueditor_server::{Error, ErrorCode};
use zeroize::Zeroizing;

use crate::change::Ledger;
use crate::host::Kind;
use crate::http::Context;
use crate::library::{Document, Index, Item, Library, Stand, Version};
use crate::policy::{Action, Decision, Place};
use crate::script::{is_data_url, Script};
use crate::vault::{ContentKeys, Step};
use crate::write::Keep;
use crate::{context, requests, Agent, Host, Info, Json};

/// Fetches a sealed file, by the place of its user and its name.
pub type Fetch = dyn Fn(&str, &str) -> yueditor_server::Result<Vec<u8>> + Send + Sync;

/// What went wrong, for the agent to read.
pub type Told<T> = Result<T, String>;

/// Texts of opened documents that are remembered for one key, in bytes.
const MAX_TEXTS: usize = 32 << 20;
/// Characters of a title that is made from the first line.
const MAX_TITLE: usize = 80;

/// Where the documents of all users are.
#[derive(Clone)]
pub struct Source {
    pub store: Arc<dyn DocStore>,
    pub fetch: Arc<Fetch>,
    pub script: Arc<Script>,
    /// Takes what agents write. `None`: they can only read.
    pub keep: Option<Arc<dyn Keep>>,
    /// The same one for all keys.
    pub ledger: Arc<Ledger>,
}

/// What the key of an agent opens, until it is erased: the keys, and what was
/// read with them. The one behind [`Endpoint`](crate::http::Endpoint).
pub struct Reader {
    pub(crate) source: Source,
    pub(crate) place: String,
    pub(crate) keys: ContentKeys,
    seen: Mutex<Seen>,
}

#[derive(Default)]
struct Seen {
    index: Option<Arc<Index>>,
    requests: Option<Arc<Index>>,
    context: Option<Arc<Index>>,
    stickers: Option<Arc<Index>>,
    /// By the item.
    texts: HashMap<String, Arc<Text>>,
    bytes: usize,
}

/// The words of a document, block by block. Wiped when dropped.
pub struct Text {
    rev: String,
    pub passages: Vec<Passage>,
}

pub struct Passage {
    pub id: String,
    pub kind: String,
    /// Of a to-do.
    pub done: bool,
    pub text: Zeroizing<String>,
}

impl Text {
    fn bytes(&self) -> usize {
        self.passages.iter().map(|it| it.text.len() + it.id.len() + it.kind.len() + 72).sum()
    }

    /// The first line that says something.
    fn title(&self) -> String {
        let lines = self.passages.iter().flat_map(|it| it.text.lines());
        let first = lines.map(str::trim).find(|line| !line.is_empty()).unwrap_or_default();
        first.chars().take(MAX_TITLE).collect()
    }

    /// What comes after a title, in one line, for telling documents apart.
    pub fn preview(&self, title: &str, most: usize) -> String {
        let lines = self.passages.iter().flat_map(|it| it.text.lines()).map(str::trim);
        let mut said = String::new();
        let mut left = most;
        for (at, line) in lines.filter(|line| !line.is_empty()).enumerate() {
            if at == 0 && line.starts_with(title.trim()) && line.chars().count() <= MAX_TITLE {
                continue;
            }
            if !said.is_empty() {
                said.push_str(" / ");
            }
            let length = line.chars().count();
            said.extend(line.chars().take(left));
            if length >= left {
                said.push('…');
                break;
            }
            left -= length;
        }
        said
    }
}

impl Reader {
    /// Fails when the key of the agent does not open what was wrapped for it.
    pub fn open(source: Source, agent: &Agent, key: &str) -> Told<Self> {
        let keys = ContentKeys::unwrap(&agent.wrapped, key)
            .ok_or("This key does not open anything any more. The user has to make a new one.")?;
        Ok(Self { source, place: agent.place.clone(), keys, seen: Mutex::default() })
    }

    pub(crate) fn library<T>(&self, work: impl FnOnce(Library<'_>) -> yueditor_server::Result<T>) -> Told<T> {
        let fetch = |name: &str| (self.source.fetch)(&self.place, name);
        work(Library::new(&*self.source.store, &self.place, &self.keys, &fetch)).map_err(|error| said(&error))
    }

    fn seen(&self) -> std::sync::MutexGuard<'_, Seen> {
        self.seen.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// What agents asked for, of all of them.
    pub(crate) fn requests(&self) -> Told<Arc<Index>> {
        let head = self.library(|library| library.named(requests::LIBRARY).index_head())?.unwrap_or_default();
        if let Some(index) = self.seen().requests.as_ref().filter(|index| index.rev == head) {
            return Ok(index.clone());
        }
        let index = Arc::new(self.library(|library| library.named(requests::LIBRARY).index_light())?);
        self.seen().requests = Some(index.clone());
        Ok(index)
    }

    /// What is kept for all documents. Its long texts are files as well, so
    /// this is not a light read.
    pub(crate) fn context(&self) -> Told<Arc<Index>> {
        let head = self.library(|library| library.named(context::LIBRARY).index_head())?.unwrap_or_default();
        if let Some(index) = self.seen().context.as_ref().filter(|index| index.rev == head) {
            return Ok(index.clone());
        }
        let index = Arc::new(self.library(|library| library.named(context::LIBRARY).index())?);
        self.seen().context = Some(index.clone());
        Ok(index)
    }

    /// The stickers of the user, without their pictures.
    fn stickers(&self) -> Told<Arc<Index>> {
        let name = crate::tools::STICKERS_LIBRARY;
        let head = self.library(|library| library.named(name).index_head())?.unwrap_or_default();
        if let Some(index) = self.seen().stickers.as_ref().filter(|index| index.rev == head) {
            return Ok(index.clone());
        }
        let index = Arc::new(self.library(|library| library.named(name).index_light())?);
        self.seen().stickers = Some(index.clone());
        Ok(index)
    }

    pub(crate) fn index(&self) -> Told<Arc<Index>> {
        let head = self.library(|library| library.index_head())?.unwrap_or_default();
        if let Some(index) = self.seen().index.as_ref().filter(|index| index.rev == head) {
            return Ok(index.clone());
        }
        let index = Arc::new(self.library(|library| library.index())?);
        let mut seen = self.seen();
        let there: HashSet<&str> = index.items.iter().map(|item| item.id.as_str()).collect();
        seen.texts.retain(|id, _| there.contains(id.as_str()));
        seen.bytes = seen.texts.values().map(|text| text.bytes()).sum();
        seen.index = Some(index.clone());
        Ok(index)
    }

    /// Opened once for as long as the document stays as it is.
    fn text(&self, item: &Item) -> Told<Arc<Text>> {
        let rev = self.library(|library| library.head(item))?.unwrap_or_default();
        if let Some(text) = self.seen().texts.get(&item.id).filter(|text| text.rev == rev) {
            return Ok(text.clone());
        }
        let document = self.library(|library| library.document_light(item))?;
        let text = Arc::new(match document {
            None => Text { rev, passages: Vec::new() },
            Some(document) => Text { passages: self.passages(&document.blocks)?, rev: document.rev },
        });
        let mut seen = self.seen();
        if let Some(old) = seen.texts.remove(&item.id) {
            seen.bytes -= old.bytes();
        }
        // What does not fit is opened again the next time.
        if seen.bytes + text.bytes() <= MAX_TEXTS {
            seen.bytes += text.bytes();
            seen.texts.insert(item.id.clone(), text.clone());
        }
        Ok(text)
    }

    fn passages(&self, blocks: &[Json]) -> Told<Vec<Passage>> {
        let texts = self.source.script.text(blocks).map_err(|error| said(&error))?;
        let passage = |((id, text), block): ((String, String), &Json)| Passage {
            id,
            kind: block["type"].as_str().unwrap_or_default().to_owned(),
            done: block["props"]["checked"] == true,
            text: text.into(),
        };
        Ok(texts.into_iter().zip(blocks).map(passage).collect())
    }
}

/// Without what the storage says about itself.
pub(crate) fn said(error: &Error) -> String {
    match error.code {
        ErrorCode::Conflict => "This is being written at the moment. Try again.",
        ErrorCode::TooLarge => "This is too large to be opened here.",
        ErrorCode::NotFound | ErrorCode::Unsupported => "This is damaged, or was not synced completely.",
        _ => "The server could not read this. Try again later.",
    }
    .into()
}

/// A document that the agent may see.
pub struct Doc {
    pub(crate) item: Item,
    pub info: Info,
}

impl Doc {
    pub fn id(&self) -> &str {
        &self.item.id
    }
}

/// A folder that the agent may see.
pub struct Folder {
    pub id: String,
    pub info: Info,
}

/// For the time of one call.
pub struct View<'a> {
    pub(crate) reader: Arc<Reader>,
    pub(crate) agent: &'a Agent,
    pub(crate) host: &'a dyn Host,
    stopped: &'a (dyn Fn() -> bool + 'a),
    pub(crate) now: i64,
    /// The application has folders.
    pub(crate) in_folders: bool,
}

impl<'a> View<'a> {
    pub fn new(
        reader: Arc<Reader>,
        agent: &'a Agent,
        host: &'a dyn Host,
        stopped: &'a (dyn Fn() -> bool + 'a),
    ) -> Self {
        Self { reader, agent, host, stopped, now: host.now(), in_folders: true }
    }

    /// The same, for an application that has none.
    pub(crate) fn without_folders(&self) -> Self {
        Self { reader: self.reader.clone(), in_folders: false, ..*self }
    }

    /// Runs `work` with the view of whoever called.
    pub fn of<T>(context: &Context<Reader>, work: impl FnOnce(&View<'_>) -> Told<T>) -> Told<T> {
        let stopped = || context.stopped();
        work(&View::new(context.opened()?, context.agent(), context.host(), &stopped))
    }

    pub fn script(&self) -> &Script {
        &self.reader.source.script
    }

    /// Milliseconds since 1970.
    pub fn now(&self) -> i64 {
        self.now
    }

    /// For work in many steps: `Err` when nobody waits for it any more.
    pub fn go_on(&self) -> Told<()> {
        if (self.stopped)() {
            return Err("This took too long. Ask for less at once.".into());
        }
        Ok(())
    }

    /* ------------------------------ permissions ---------------------------- */

    fn may(&self, action: Action, id: &str, info: &Info) -> bool {
        let place = Place { item: Some(id), folder: info.folder.as_deref() };
        self.agent.grant.decide(action, &place, self.now) == Decision::Auto
    }

    /// How this is dealt with, for a document that is seen.
    pub(crate) fn decide(&self, action: Action, doc: &Doc) -> Decision {
        let place = Place { item: Some(doc.id()), folder: doc.info.folder.as_deref() };
        self.agent.grant.decide(action, &place, self.now)
    }

    /// For what is known to be there: that it may not be done is no secret.
    fn need(&self, action: Action, doc: &Doc) -> Told<()> {
        if self.may(action, doc.id(), &doc.info) {
            return Ok(());
        }
        Err(format!("This key may not do that here (`{}`).", action.as_str()))
    }

    /// The stickers, for a key that may use them.
    pub(crate) fn stickers(&self, action: Action) -> Told<Arc<Index>> {
        if self.agent.grant.decide_own(action, self.now) != Decision::Auto {
            return Err(format!("This key may not do that (`{}`).", action.as_str()));
        }
        self.reader.stickers()
    }

    /* ---------------------------------- items ------------------------------ */

    /// All documents that may be read, those in the trash as well.
    pub fn documents(&self) -> Told<Vec<Doc>> {
        let index = self.reader.index()?;
        let seen = index.items.iter().filter_map(|item| self.shown(item));
        Ok(seen.collect())
    }

    fn shown(&self, item: &Item) -> Option<Doc> {
        let Kind::Document(info) = self.host.kind(item) else { return None };
        self.may(Action::Read, &item.id, &info).then(|| Doc { item: item.clone(), info })
    }

    pub fn folders(&self) -> Told<Vec<Folder>> {
        if !self.in_folders {
            return Ok(Vec::new());
        }
        let index = self.reader.index()?;
        let folder = |item: &Item| {
            let Kind::Folder(info) = self.host.kind(item) else { return None };
            let place = Place { item: None, folder: Some(&item.id) };
            self.agent.grant.sees(&place, self.now).then(|| Folder { id: item.id.clone(), info })
        };
        Ok(index.items.iter().filter_map(folder).collect())
    }

    /// The same words whether it is hidden or not there.
    pub fn document(&self, id: &str) -> Told<Doc> {
        let index = self.reader.index()?;
        let item = index.items.iter().find(|item| item.id == id);
        item.and_then(|item| self.shown(item))
            .ok_or_else(|| "There is nothing with this id, or this key may not see it.".into())
    }

    /// The name of the application, or the first line.
    pub fn title(&self, doc: &Doc) -> Told<String> {
        if !doc.info.title.is_empty() {
            return Ok(doc.info.title.clone());
        }
        Ok(self.text(doc)?.title())
    }

    pub fn text(&self, doc: &Doc) -> Told<Arc<Text>> {
        self.reader.text(&doc.item)
    }

    /* --------------------------------- content ----------------------------- */

    /// The document as it is now, or a version of it, without its files.
    pub fn content(&self, doc: &Doc, version: Option<&str>) -> Told<Document> {
        let Some(id) = version else {
            let document = self.reader.library(|library| library.document_light(&doc.item))?;
            return Ok(document.unwrap_or(Document {
                rev: String::new(),
                blocks: Vec::new(),
                marks: Vec::new(),
                stand: Stand::default(),
            }));
        };
        self.need(Action::HistoryRead, doc)?;
        let found = self.reader.library(|library| library.version_light(&doc.item, id))?;
        let (blocks, marks) = found.ok_or("There is no such version of it.")?;
        Ok(Document { rev: String::new(), blocks, marks, stand: Stand::default() })
    }

    pub fn versions(&self, doc: &Doc) -> Told<Vec<Version>> {
        self.need(Action::HistoryRead, doc)?;
        self.reader.library(|library| library.versions(&doc.item))
    }

    /// The files of what [`content`](Self::content) gives, block by block:
    /// whatever is `yueditor:file/<block>` in its Markdown.
    pub fn files(&self, doc: &Doc, version: Option<&str>) -> Told<(Document, Vec<FileOf>)> {
        self.need(Action::FilesRead, doc)?;
        let mut document = self.content(doc, version)?;
        let mut sealed: HashMap<String, Vec<_>> = HashMap::new();
        for mark in std::mem::take(&mut document.marks) {
            sealed.entry(mark.block).or_default().push((mark.path, File::Sealed(mark.file)));
        }
        let mut files = Vec::new();
        for block in &document.blocks {
            let Some(id) = block["id"].as_str() else { continue };
            let mut own = sealed.remove(id).unwrap_or_default();
            // Devices keep a small file in the block, with everything else.
            if block["type"] != "code" {
                small_files(&block["props"], &mut vec![Step::Field("props".into())], &mut own);
            }
            own.sort_by(|(a, _), (b, _)| a.cmp(b));
            files.extend(own.into_iter().map(|(_, file)| FileOf { block: id.to_owned(), file }));
        }
        Ok((document, files))
    }

    /// The only way to a file: by its place in a document that is seen. The
    /// library itself would open any of the user's.
    pub fn file(&self, doc: &Doc, version: Option<&str>, block: &str, index: usize) -> Told<Zeroizing<String>> {
        let (_, files) = self.files(doc, version)?;
        let found = files.into_iter().filter(|file| file.block == block).nth(index);
        let name = match found.ok_or("There is no such file here.")?.file {
            File::Here(file) => return Ok(file),
            File::Sealed(name) => name,
        };
        match self.reader.library(|library| library.file(&name))? {
            Json::String(file) => Ok(file.into()),
            _ => Err("This is damaged, or was not synced completely.".into()),
        }
    }
}

/// A file, and the block it is in.
pub struct FileOf {
    pub block: String,
    file: File,
}

enum File {
    /// For [`Library::file`].
    Sealed(String),
    /// The file itself, as a data URL.
    Here(Zeroizing<String>),
}

/// The data URLs in a value. Words that only look like one are none, as
/// `script.rs` has it.
fn small_files(value: &Json, path: &mut Vec<Step>, found: &mut Vec<(Vec<Step>, File)>) {
    match value {
        Json::String(text) if is_data_url(text) => {
            found.push((path.clone(), File::Here(text.trim_start().to_owned().into())));
        }
        Json::Array(items) => {
            for (index, item) in items.iter().enumerate() {
                path.push(Step::At(index));
                small_files(item, path, found);
                path.pop();
            }
        }
        Json::Object(fields) => {
            for (name, item) in fields.iter().filter(|(name, _)| *name != "text") {
                path.push(Step::Field(name.clone()));
                small_files(item, path, found);
                path.pop();
            }
        }
        _ => {}
    }
}
