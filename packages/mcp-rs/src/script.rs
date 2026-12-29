//! The core of the editor, run in QuickJS: an agent reads and compares a
//! document with the same code that shows it to people. `js/core.js` is made
//! by `js/build.mjs`.
//!
//! An application with blocks of its own adds a script that installs them,
//! as the editor's own `plugins` do. It runs after the core, which it finds
//! as `yueditor`:
//!
//! ```js
//! yueditor.installPlugin({ name: "poll", blocks: [{ type: "poll", schema: { toMarkdown: … } }] });
//! ```
//!
//! The scripts have no network, no files and no timers. What a document holds
//! is only ever data to them.

use std::cell::Cell;
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use rquickjs::{Context, Ctx, Exception, Function, Object, Runtime, TypedArray, Value};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Map};
use yueditor_server::{Error, ErrorCode, Result};

use crate::picture::Cut;
use crate::vault::Step;
use crate::Json;

const CORE: &str = include_str!("../js/core.js");
/// For [`Script::new`], where the editor of the application has the plugin
/// `@yumg/yuetodo`: dates and stars in Markdown, `📅 2026-12-30 ⏫`, and the
/// lists of to-dos. Plugins of its own can be put after it.
pub const TODOS: &str = include_str!("../js/todos.js");
/// The same for `@yumg/yuetimetable`. Without it a timetable is a block of
/// code to an agent, and one that it changes stays one. Joined with [`TODOS`]
/// where there are both: `concat` with a line break between them.
pub const TIMETABLE: &str = include_str!("../js/timetable.js");

const MAX_MEMORY: usize = 64 << 20;
const MAX_TIME: Duration = Duration::from_secs(2);
/// Of a thread, and how much of it the scripts may use.
const STACK: usize = 4 << 20;
const MAX_STACK: usize = 1 << 20;
/// As deep as `serde_json` reads.
const MAX_DEPTH: usize = 128;
const THREADS: usize = 2;

/// A block in Markdown.
#[derive(Debug, Clone, PartialEq)]
pub struct Piece {
    pub id: String,
    /// The type of the block.
    pub kind: String,
    /// With the line breaks after it: joined, the pieces are the document. An
    /// item of a list has its number and its indentation in the whole list.
    pub markdown: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Heading {
    pub id: String,
    /// 1 to 6.
    pub level: u8,
    pub text: String,
}

/// As the editor counts.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Count {
    /// A Chinese, Japanese or Korean character is one.
    pub words: u64,
    /// Without spaces.
    #[serde(rename = "chars")]
    pub characters: u64,
}

/// How much there is, for statistics.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
pub struct Amount {
    /// As in [`Count`].
    pub words: u64,
    pub characters: u64,
    /// Without empty paragraphs.
    pub blocks: u64,
    /// Of every kind of block, how many.
    pub kinds: BTreeMap<String, u64>,
    pub todos: Ticked,
    /// How often each of the phrases is there, in their order.
    pub found: Vec<u64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize)]
pub struct Ticked {
    pub done: u64,
    pub open: u64,
}

impl Amount {
    pub fn add(&mut self, other: &Self) {
        self.words += other.words;
        self.characters += other.characters;
        self.blocks += other.blocks;
        for (kind, count) in &other.kinds {
            *self.kinds.entry(kind.clone()).or_default() += count;
        }
        self.todos.done += other.todos.done;
        self.todos.open += other.todos.open;
        self.found.resize(self.found.len().max(other.found.len()), 0);
        for (sum, count) in self.found.iter_mut().zip(&other.found) {
            *sum += count;
        }
    }
}

/// A tool that a kind of block brings along, with all its arguments but those
/// for more than one document.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct BlockTool {
    pub name: String,
    pub title: String,
    pub about: String,
    /// The type of the blocks.
    #[serde(rename = "type")]
    pub kind: String,
    /// It changes them, or else only reads.
    pub writes: bool,
    /// JSON Schema of each argument.
    pub fields: Map<String, Json>,
    pub required: Vec<Json>,
}

/// What came of edits.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Edited {
    pub blocks: Vec<Made>,
    /// Which edit had to do with a block, by the id of the block.
    pub touched: HashMap<String, usize>,
    /// The blocks that were moved, the last one last.
    pub moved: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(untagged)]
pub enum Made {
    /// The block at this place, as it was.
    Same(usize),
    New(Json),
}

/// A block of a document that changes were made in.
#[derive(Debug, Clone, PartialEq)]
pub enum Applied {
    /// The one at this place of the document.
    Block(usize),
    /// The `after` of the change at this place.
    Change(usize),
    Merged(Json),
}

/// Runs the core of the editor, for any number of threads at once: they wait
/// for each other. The engine cannot be passed around, so it lives on threads
/// of its own, that end with this. They have the stack the engine needs, too,
/// whatever the one of the caller is.
///
/// Every call blocks: not for the threads of an async runtime.
pub struct Script {
    jobs: Sender<Job>,
}

struct Job {
    function: &'static str,
    input: String,
    answer: Sender<Result<String>>,
}

impl Script {
    /// `extra`: the script with the plugins of the application, if it has any.
    pub fn new(extra: Option<&str>) -> Result<Self> {
        Self::with_threads(THREADS, extra)
    }

    /// Each needs about 5 MB once it had something to do, and at most 64.
    pub fn with_threads(threads: usize, extra: Option<&str>) -> Result<Self> {
        let (jobs, waiting) = channel();
        let waiting = Arc::new(Mutex::new(waiting));
        let extra: Option<Arc<str>> = extra.map(Arc::from);
        for _ in 0..threads.max(1) {
            let (waiting, extra) = (waiting.clone(), extra.clone());
            std::thread::Builder::new()
                .name("yueditor-script".into())
                .stack_size(STACK)
                .spawn(move || work(&waiting, extra.as_deref()))
                .map_err(Error::internal)?;
        }
        let script = Self { jobs };
        // Plugins that do not load are found out now, not by the first agent.
        script.markdown(&[])?;
        Ok(script)
    }

    /// The document in Markdown, block by block. In place of a picture or a
    /// file that is in the document there is `![name](yueditor:file/<block id>)`.
    pub fn markdown(&self, blocks: &[Json]) -> Result<Vec<Piece>> {
        let parts: Vec<String> = self.call("markdown", without_files(blocks)?)?;
        let pieces = each(blocks, parts)?;
        Ok(pieces.map(|(id, kind, markdown)| Piece { id, kind, markdown }).collect())
    }

    /// The plain text of each block, with its id, as the editor searches it.
    pub fn text(&self, blocks: &[Json]) -> Result<Vec<(String, String)>> {
        let texts: Vec<String> = self.call("text", without_files(blocks)?)?;
        Ok(each(blocks, texts)?.map(|(id, _, text)| (id, text)).collect())
    }

    pub fn outline(&self, blocks: &[Json]) -> Result<Vec<Heading>> {
        #[derive(Deserialize)]
        struct Item {
            id: String,
            /// Any number, whatever the document says.
            level: f64,
            text: String,
        }
        let items: Vec<Item> = self.call("outline", without_files(blocks)?)?;
        let heading = |Item { id, level, text }| Heading { id, level: level.clamp(1.0, 6.0) as u8, text };
        Ok(items.into_iter().map(heading).collect())
    }

    /// The headings an agent can take in at once: `headings`, and `next` where
    /// to go on. Only those beneath `section`; `None` where there is no such heading.
    pub fn headings(&self, blocks: &[Json], section: Option<&str>, from: Option<&str>) -> Result<Option<Json>> {
        let mut options = json!({});
        for (name, value) in [("section", section), ("from", from)] {
            if let Some(value) = value {
                options[name] = value.into();
            }
        }
        self.call("headings", json!([without_files(blocks)?, options]))
    }

    /// How often the words of a rule are there, with examples. The inner `Err`
    /// is for the agent, as with [`edit`](Self::edit).
    pub fn words(&self, blocks: &[Json], rule: &Json) -> Result<std::result::Result<Json, String>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "lowercase")]
        enum Answer {
            Found(Json),
            Wrong(String),
        }
        Ok(match self.call("words", json!([without_files(blocks)?, rule]))? {
            Answer::Found(found) => Ok(found),
            Answer::Wrong(wrong) => Err(wrong),
        })
    }

    /// The to-dos in it that say something. Only with [`TODOS`].
    pub fn tasks(&self, blocks: &[Json]) -> Result<Vec<Json>> {
        self.call("tasks", without_files(blocks)?)
    }

    /// The places of those that are in one of the plugin's lists, in its order.
    pub fn tasks_in(&self, tasks: &[Json], list: &str, today: &str) -> Result<Vec<usize>> {
        self.call("tasksIn", json!([tasks, list, today]))
    }

    /// The tools for agents that the installed blocks bring along.
    pub fn block_tools(&self) -> Result<Vec<BlockTool>> {
        self.call("blockTools", Json::Null)
    }

    /// What such a tool that reads says of the blocks it is for, or of the one
    /// with this id: each with its id as `block`. The inner `Err` is for the
    /// agent, as with [`edit`](Self::edit).
    pub fn ask_blocks(
        &self,
        blocks: &[Json],
        tool: &str,
        args: &Json,
        id: Option<&str>,
    ) -> Result<std::result::Result<Vec<Json>, String>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "lowercase")]
        enum Answer {
            Told(Vec<Json>),
            Wrong(String),
        }
        Ok(match self.call("askBlocks", json!([without_files(blocks)?, tool, args, id]))? {
            Answer::Told(told) => Ok(told),
            Answer::Wrong(wrong) => Err(wrong),
        })
    }

    pub fn count(&self, blocks: &[Json]) -> Result<Count> {
        self.call("count", without_files(blocks)?)
    }

    /// `passages`: `kind`, `text` and for a to-do `done`. How often the phrases
    /// are in them; `whole`: only whole words, where there are spaces between.
    pub fn amount(&self, passages: &[Json], phrases: &[&str], whole: bool) -> Result<Amount> {
        self.call("amount", json!([passages, phrases, whole]))
    }

    /// The document as the editor's `renderToHtml` writes it. Files are
    /// `yueditor:file/<block id>` here, too.
    pub fn html(&self, blocks: &[Json]) -> Result<String> {
        self.call("html", without_files(blocks)?)
    }

    /// `makeChanges` of the editor: what the review shows to people. The
    /// blocks in it are the given ones, with everything they had.
    pub fn compare(&self, before: &[Json], after: &[Json]) -> Result<Vec<Json>> {
        self.compare_moved(before, after, &[])
    }

    /// The same, when it is known which blocks were moved: the last one last.
    pub fn compare_moved(&self, before: &[Json], after: &[Json], moved: &[String]) -> Result<Vec<Json>> {
        // Megabytes of a picture matter only as being the same or not.
        let mut files = HashMap::new();
        let mut number = |_, file| {
            let next = files.len();
            format!("data:,{}", files.entry(file).or_insert(next))
        };
        let both = json!([lean(before, &mut number)?, lean(after, &mut number)?, moved]);
        let mut changes: Vec<Json> = self.call("compare", both)?;
        for change in &mut changes {
            for side in ["before", "after"] {
                let Some(place) = change.get_mut(side) else { continue };
                let index = place.as_u64().and_then(|index| usize::try_from(index).ok());
                *place =
                    index.and_then(|index| before.iter().chain(after).nth(index)).ok_or_else(unexpected)?.clone();
            }
        }
        Ok(changes)
    }

    /// Which part of a picture of this size is meant, or what has to be put right.
    pub fn cut(
        &self,
        (width, height): (u32, u32),
        wish: &Map<String, Json>,
    ) -> Result<std::result::Result<Cut, String>> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Answer {
            Wrong { wrong: String },
            Done(Cut),
        }
        Ok(match self.call("cut", json!([{ "width": width, "height": height }, wish]))? {
            Answer::Wrong { wrong } => Err(wrong),
            Answer::Done(cut) => Ok(cut),
        })
    }

    /// Of these names of stickers, which say nothing: `IMG_2034`.
    pub fn nameless(&self, names: &[&str]) -> Result<Vec<bool>> {
        let said: Vec<bool> = self.call("nameless", json!(names))?;
        if said.len() == names.len() {
            Ok(said)
        } else {
            Err(unexpected())
        }
    }

    /// What a sticker is in a document, with all numbers in their range.
    pub fn sticker(&self, props: &Json) -> Result<Json> {
        self.call("sticker", props.clone())
    }

    /// Does edits, as the `edit` of the editor has them. The inner `Err` is for the agent:
    /// what it has to put right.
    ///
    /// Files in new blocks are `yueditor:file/<block>` or, from the second in a
    /// block on, `yueditor:file/<block>/<index>`, as in [`markdown`](Self::markdown).
    pub fn edit(&self, blocks: &[Json], edits: &[Json]) -> Result<std::result::Result<Edited, String>> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Answer {
            Wrong { wrong: String },
            Done(Edited),
        }
        Ok(match self.call("edit", json!([without_files(blocks)?, edits]))? {
            Answer::Wrong { wrong } => Err(wrong),
            Answer::Done(edited)
                if edited.blocks.iter().all(|it| !matches!(it, Made::Same(at) if *at >= blocks.len())) =>
            {
                Ok(edited)
            }
            Answer::Done(_) => return Err(unexpected()),
        })
    }

    /// `applyChanges` of the editor: the document with these changes made.
    /// Every block is one of the given, of the document or of a change, except
    /// where both changed the same one.
    pub fn apply(&self, blocks: &[Json], changes: &[Json]) -> Result<Vec<Applied>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "lowercase")]
        enum Place {
            Block(usize),
            Change(usize),
            Merged(Json),
        }
        let mut files: Vec<String> = Vec::new();
        let mut number = |_: &str, file: &str| {
            let at = files.iter().position(|it| it == file).unwrap_or_else(|| {
                files.push(file.to_owned());
                files.len() - 1
            });
            format!("data:,{at}")
        };
        let small = lean(blocks, &mut number)?;
        let mut wanted = Vec::with_capacity(changes.len());
        for change in changes {
            let mut change = change.clone();
            for side in ["before", "after"] {
                if let Some(block) = change.get_mut(side) {
                    *block = lean(std::slice::from_ref(block), &mut number)?.remove(0);
                }
            }
            wanted.push(change);
        }
        let places: Vec<Place> = self.call("apply", json!([small, wanted]))?;
        let full = |place| match place {
            Place::Block(at) if at < blocks.len() => Ok(Applied::Block(at)),
            Place::Change(at) if at < changes.len() => Ok(Applied::Change(at)),
            Place::Merged(mut block) => {
                each_file(&mut block, &mut |_, file| {
                    let at = file.strip_prefix("data:,").and_then(|at| at.parse::<usize>().ok());
                    if let Some(known) = at.and_then(|at| files.get(at)) {
                        file.clone_from(known);
                    }
                    Ok(())
                })?;
                Ok(Applied::Merged(block))
            }
            _ => Err(unexpected()),
        };
        places.into_iter().map(full).collect()
    }

    fn call<T: DeserializeOwned>(&self, function: &'static str, input: Json) -> Result<T> {
        let (answer, answered) = channel();
        let gone = || Error::internal("the thread of the scripts is gone");
        self.jobs.send(Job { function, input: input.to_string(), answer }).map_err(|_| gone())?;
        let output = answered.recv().map_err(|_| gone())??;
        serde_json::from_str(&output).map_err(|_| unexpected())
    }
}

fn unexpected() -> Error {
    Error::internal("the core of the editor answered something else")
}

/// Puts the ids and types of the blocks to what came back for them.
fn each(blocks: &[Json], parts: Vec<String>) -> Result<impl Iterator<Item = (String, String, String)> + '_> {
    if parts.len() != blocks.len() {
        return Err(unexpected());
    }
    let field = |block: &Json, name| block[name].as_str().unwrap_or_default().to_owned();
    Ok(blocks.iter().zip(parts).map(move |(block, part)| (field(block, "id"), field(block, "type"), part)))
}

fn without_files(blocks: &[Json]) -> Result<Json> {
    let mut last = ("", 0);
    let mut name = |id, _: &str| {
        last = (id, if last.0 == id { last.1 + 1 } else { 0 });
        let more = if last.1 > 0 { format!("/{}", last.1) } else { String::new() };
        format!("{FILE}{}{more}", encoded(id))
    };
    lean(blocks, &mut name).map(Json::from)
}

/// The block and which of its files `yueditor:file/…` stands for.
pub(crate) fn file_ref(text: &str) -> Option<(String, usize)> {
    let name = text.trim_start().strip_prefix(FILE)?;
    let (id, index) = name.split_once('/').map_or(Some((name, 0)), |(id, at)| Some((id, at.parse().ok()?)))?;
    let bytes = id.as_bytes();
    let mut plain = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while let Some(&byte) = bytes.get(at) {
        if byte == b'%' {
            plain.push(u8::from_str_radix(id.get(at + 1..at + 3)?, 16).ok()?);
            at += 3;
        } else {
            plain.push(byte);
            at += 1;
        }
    }
    Some((String::from_utf8(plain).ok()?, index))
}

type EachFile<'a> = &'a mut dyn FnMut(&[Step], &mut String) -> Result<()>;

/// Every string of a block that is a file, in the order of their numbers, with
/// the way to it from the block.
pub(crate) fn each_file(block: &mut Json, work: EachFile<'_>) -> Result<()> {
    fn walk(value: &mut Json, path: &mut Vec<Step>, work: EachFile<'_>) -> Result<()> {
        match value {
            Json::String(text) if is_file(text) => work(path, text)?,
            Json::Array(items) => {
                for (index, item) in items.iter_mut().enumerate() {
                    path.push(Step::At(index));
                    walk(item, path, work)?;
                    path.pop();
                }
            }
            Json::Object(fields) => {
                for (name, item) in fields.iter_mut().filter(|(name, _)| *name != "text") {
                    path.push(Step::Field(name.clone()));
                    walk(item, path, work)?;
                    path.pop();
                }
            }
            _ => {}
        }
        Ok(())
    }
    if block["type"] == "code" {
        return Ok(());
    }
    let mut path = vec![Step::Field("props".into())];
    block.get_mut("props").map_or(Ok(()), |props| walk(props, &mut path, work))
}

pub(crate) const FILE: &str = "yueditor:file/";

/// As `encodeURIComponent` does, only stricter: also safe in Markdown.
fn encoded(id: &str) -> String {
    id.bytes()
        .map(|byte| match byte {
            b'0'..=b'9' | b'a'..=b'z' | b'A'..=b'Z' | b'-' | b'_' | b'.' => char::from(byte).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// What the core needs of the blocks, in the shape it relies on. A document
/// can have hundreds of megabytes of pictures: `file` says what stands for
/// one, given the id of the block and the file.
fn lean<'a>(blocks: &'a [Json], file: &mut dyn FnMut(&'a str, &'a str) -> String) -> Result<Vec<Json>> {
    let not_a_block = || Error::bad_request("a block of the document has no id or no type");
    blocks
        .iter()
        .map(|block| {
            let id = block["id"].as_str().ok_or_else(not_a_block)?;
            let kind = block["type"].as_str().ok_or_else(not_a_block)?;
            let mut lean = json!({ "id": id, "type": kind, "props": {} });
            if let Some(props) = block["props"].as_object() {
                lean["props"] = if kind == "code" {
                    // A file in there is what someone wrote.
                    copy(&block["props"], 0, &mut |_| None)?
                } else {
                    let mut swap = |text: &'a str| is_file(text).then(|| file(id, text));
                    copy_fields(props, 0, &mut swap)?.into()
                };
            }
            if let Some(runs) = block["content"].as_array() {
                let runs = runs.iter().filter(|run| run["text"].is_string());
                lean["content"] = runs.map(|run| copy(run, 0, &mut |_| None)).collect::<Result<_>>()?;
            }
            Ok(lean)
        })
        .collect()
}

/// `data:image/png;base64,…`, or one that is an address already: whoever
/// opened the document did not fetch it.
fn is_file(text: &str) -> bool {
    text.trim_start().starts_with(FILE) || is_data_url(text)
}

pub(crate) fn is_data_url(text: &str) -> bool {
    let text = text.trim_start();
    text.get(..5).is_some_and(|start| start.eq_ignore_ascii_case("data:"))
        && text[5..].split_once(',').is_some_and(|(kind, _)| !kind.contains(char::is_whitespace))
}

/// What a string becomes, unless it stays.
type Swap<'a, 'b> = &'b mut dyn FnMut(&'a str) -> Option<String>;

fn copy<'a>(value: &'a Json, depth: usize, swap: Swap<'a, '_>) -> Result<Json> {
    if depth > MAX_DEPTH {
        return Err(Error::bad_request("a block of the document is nested too deeply"));
    }
    Ok(match value {
        Json::String(text) => swap(text).unwrap_or_else(|| text.clone()).into(),
        Json::Array(items) => items.iter().map(|item| copy(item, depth + 1, swap)).collect::<Result<_>>()?,
        Json::Object(fields) => copy_fields(fields, depth + 1, swap)?.into(),
        _ => value.clone(),
    })
}

fn copy_fields<'a>(fields: &'a Map<String, Json>, depth: usize, swap: Swap<'a, '_>) -> Result<Map<String, Json>> {
    let field = |(name, value): (&'a String, &'a Json)| {
        // Words in a table or on a board, that only look like a file.
        let copied = if name == "text" { copy(value, depth, &mut |_| None) } else { copy(value, depth, swap) };
        Ok((name.clone(), copied?))
    };
    fields.iter().map(field).collect()
}

fn work(waiting: &Mutex<Receiver<Job>>, extra: Option<&str>) {
    let mut engine = None;
    loop {
        let job = waiting.lock().unwrap_or_else(PoisonError::into_inner).recv();
        let Ok(Job { function, input, answer }) = job else { return };
        let result = match engine.take().map_or_else(|| Engine::new(extra), Ok) {
            Ok(ready) => {
                let result = ready.call(function, input);
                // One that failed may be out of memory, or stopped halfway.
                if result.is_ok() {
                    engine = Some(ready);
                }
                result
            }
            Err(error) => Err(error),
        };
        // Whoever asked may be gone.
        let _ = answer.send(result);
    }
}

struct Engine {
    context: Context,
    /// When what runs has to be done.
    end: Rc<Cell<Instant>>,
}

impl Engine {
    fn new(extra: Option<&str>) -> Result<Self> {
        let runtime = Runtime::new().map_err(Error::internal)?;
        runtime.set_memory_limit(MAX_MEMORY);
        runtime.set_max_stack_size(MAX_STACK);
        let end = Rc::new(Cell::new(Instant::now() + MAX_TIME));
        let until = end.clone();
        runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= until.get())));
        let context = Context::full(&runtime).map_err(Error::internal)?;
        let engine = Self { context, end };
        engine.run("the core of the editor does not load", |ctx| {
            ctx.globals().set("native", native(ctx)?)?;
            ctx.eval::<(), _>(CORE)
        })?;
        if let Some(extra) = extra {
            engine.run("the plugins do not load", |ctx| ctx.eval::<(), _>(extra))?;
        }
        Ok(engine)
    }

    fn call(&self, function: &str, input: String) -> Result<String> {
        self.run("the core of the editor failed", |ctx| {
            let core: Object = ctx.globals().get("yueditor")?;
            // Read from its bytes: as a string in there it would count twice.
            let input = ctx.json_parse(input)?;
            let output: Value = core.get::<_, Function>(function)?.call((input,))?;
            ctx.json_stringify(output)?.map_or_else(|| Ok(String::new()), |json| json.to_string())
        })
    }

    /// What went wrong is said without the words of the script: they may
    /// quote the document.
    fn run<T>(&self, failed: &str, body: impl FnOnce(&Ctx) -> rquickjs::Result<T>) -> Result<T> {
        self.end.set(Instant::now() + MAX_TIME);
        self.context.with(|ctx| {
            body(&ctx).map_err(|error| {
                let late = Instant::now() >= self.end.get();
                if late || is_limit(&ctx, &error) {
                    Error::new(ErrorCode::TooLarge, "the document is too large to be read")
                } else {
                    Error::internal(failed)
                }
            })
        })
    }
}

/// Out of memory, or of stack.
fn is_limit(ctx: &Ctx, error: &rquickjs::Error) -> bool {
    if !error.is_exception() {
        return matches!(error, rquickjs::Error::Allocation);
    }
    let thrown = ctx.catch();
    // Without the memory for an error it throws null.
    let message = thrown.as_exception().and_then(Exception::message);
    thrown.is_null() || matches!(message.as_deref(), Some("out of memory" | "Maximum call stack size exceeded"))
}

/// What `js/globals.js` makes the missing globals of.
fn native<'js>(ctx: &Ctx<'js>) -> rquickjs::Result<Object<'js>> {
    fn random(ctx: Ctx<'_>, length: usize) -> rquickjs::Result<TypedArray<'_, u8>> {
        // As much as a browser gives at once.
        let mut bytes = vec![0; length.min(65536)];
        getrandom::fill(&mut bytes).map_err(|_| Exception::throw_message(&ctx, "no randomness"))?;
        TypedArray::new(ctx, bytes)
    }
    fn encode(ctx: Ctx<'_>, text: String) -> rquickjs::Result<TypedArray<'_, u8>> {
        TypedArray::new(ctx, text)
    }
    let native = Object::new(ctx.clone())?;
    native.set("random", Function::new(ctx.clone(), random)?)?;
    native.set("encode", Function::new(ctx.clone(), encode)?)?;
    Ok(native)
}
