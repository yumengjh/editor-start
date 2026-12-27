//! What an agent changes. Whether it is done at once or becomes a request is
//! not up to the agent, and not up to the tools: they say what is wanted, and
//! [`View::change`] says what came of it.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Mutex, PoisonError};

use serde_json::json;
use yueditor_server::Error;

use crate::host::{Info, Kind};
use crate::library::{Document, Item, Library, Mark};
use crate::manage::Kept;
use crate::policy::{Action, Decision};
use crate::requests::{block_of, About, Request, Status, LIBRARY};
use crate::script::{each_file, file_ref, Applied, Edited, Made, FILE};
use crate::tools::TODOS_ADD;
use crate::vault::{Place, Step};
use crate::view::{said, Doc, Told, View};
use crate::write::{new_id, NewItem, Writer};
use crate::Json;

/// Times a write is tried again because a device was first.
const TRIES: usize = 3;
/// The index is written by every device, and what is done there is small.
const INDEX_TRIES: usize = 8;

const MINUTE: i64 = 60 * 1000;
const DAY: i64 = 24 * 60 * MINUTE;
/// Someone may still be writing in it.
const JUST_WRITTEN: i64 = 2 * MINUTE;
/// Within this time, so many documents are changed without asking.
const BURST: i64 = 10 * MINUTE;
const MOST_IN_BURST: usize = 10;
/// Characters that go without asking: at most so many, and not more than this
/// part of the document unless they are few.
const MOST_REMOVED: usize = 200;
const FEW_REMOVED: usize = 50;
const MOST_REMOVED_PART: f64 = 0.3;

/// Of something that was done: there was more in it than what the agent wrote.
const SHARED: &str = "shared";

pub(crate) const BUSY: &str = "This is being written at the moment. Try again.";
const READ_ONLY: &str = "Nothing can be written on this server.";

/* --------------------------------- ledger -------------------------------- */

/// What agents wrote lately, for the limits. Not after a restart: then they
/// count anew.
#[derive(Default)]
pub struct Ledger(Mutex<HashMap<String, VecDeque<Entry>>>);

struct Entry {
    at: i64,
    item: String,
    direct: bool,
}

impl Ledger {
    fn of<T>(&self, agent: &str, now: i64, work: impl FnOnce(&mut VecDeque<Entry>) -> T) -> T {
        let mut agents = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        agents.retain(|_, entries| {
            entries.retain(|entry| now.saturating_sub(entry.at) < DAY);
            !entries.is_empty()
        });
        work(agents.entry(agent.to_owned()).or_default())
    }

    fn note(&self, agent: &str, item: &str, direct: bool, now: i64) {
        self.of(agent, now, |entries| entries.push_back(Entry { at: now, item: item.into(), direct }));
    }

    fn today(&self, agent: &str, now: i64) -> usize {
        self.of(agent, now, |entries| entries.len())
    }

    /// The documents it changed by itself just now.
    pub(crate) fn burst(&self, agent: &str, now: i64) -> HashSet<String> {
        self.of(agent, now, |entries| {
            let late = entries.iter().filter(|it| it.direct && now.saturating_sub(it.at) < BURST);
            late.map(|it| it.item.clone()).collect()
        })
    }
}

/* ----------------------------------- body -------------------------------- */

/// Blocks, and which strings in them stand for files on the server.
#[derive(Debug, Clone, Default)]
pub struct Body {
    pub blocks: Vec<Json>,
    pub marks: Vec<Mark>,
}

/// One file of a block: the string for it, and its name on the server.
type Held = (String, Option<String>);

impl Body {
    pub(crate) fn of(document: &Document) -> Self {
        Self { blocks: document.blocks.clone(), marks: document.marks.clone() }
    }

    fn files_of(&self, block: &Json) -> yueditor_server::Result<Vec<Held>> {
        let names: HashSet<&str> =
            self.marks.iter().filter(|mark| block["id"] == *mark.block).map(|mark| mark.file.as_str()).collect();
        let mut files = Vec::new();
        each_file(&mut block.clone(), &mut |_, text| {
            let name = text.strip_prefix(FILE).filter(|name| names.contains(name)).map(String::from);
            files.push((text.clone(), name));
            Ok(())
        })?;
        Ok(files)
    }

    pub(crate) fn marks_of<'a>(&'a self, id: &'a str) -> impl Iterator<Item = Place> + 'a {
        self.marks.iter().filter(move |mark| mark.block == id).map(|mark| (mark.path.clone(), mark.file.clone()))
    }

    pub(crate) fn push(&mut self, block: Json, places: impl Iterator<Item = Place>) {
        let id = block["id"].as_str().unwrap_or_default().to_owned();
        self.marks.extend(places.map(|(path, file)| Mark { block: id.clone(), path, file }));
        self.blocks.push(block);
    }

    /// With the edits done: what was written as `yueditor:file/<block>` is that
    /// file again. The names of files stay in the server; an agent has never
    /// seen one, so it cannot have one of another document.
    pub(crate) fn after(&self, edited: Edited) -> Told<Self> {
        let known: HashMap<&str, &Json> =
            self.blocks.iter().filter_map(|block| Some((block["id"].as_str()?, block))).collect();
        let addresses: HashSet<&str> = self.blocks.iter().flat_map(sources).collect();
        let mut next = Self::default();
        for made in edited.blocks {
            let mut block = match made {
                Made::Same(at) => {
                    let block = &self.blocks[at];
                    next.push(block.clone(), self.marks_of(block["id"].as_str().unwrap_or_default()));
                    continue;
                }
                Made::New(block) => block,
            };
            if let Some(address) = sources(&block).into_iter().find(|it| !is_here(it) && !addresses.contains(it)) {
                return Err(format!(
                    "Pictures and files from the web cannot be added ({}). Add the file itself with `add_file`.",
                    address.chars().take(100).collect::<String>()
                ));
            }
            let mut places = Vec::new();
            let mut missing = None;
            each_file(&mut block, &mut |path, text| {
                let Some((id, index)) = file_ref(text) else { return Ok(()) };
                let held = known.get(id.as_str()).map(|block| self.files_of(block)).transpose()?;
                let Some((file, name)) = held.and_then(|files| files.into_iter().nth(index)) else {
                    missing = Some(text.chars().take(100).collect::<String>());
                    return Ok(());
                };
                *text = file;
                places.extend(name.map(|name| (path.to_vec(), name)));
                Ok(())
            })
            .map_err(|error| said(&error))?;
            if let Some(missing) = missing {
                return Err(format!("There is no `{missing}` here."));
            }
            next.push(block, places.into_iter());
        }
        Ok(next)
    }
}

/// Where something of a block comes from, at any depth.
fn sources(block: &Json) -> Vec<&str> {
    fn walk<'a>(value: &'a Json, found: &mut Vec<&'a str>) {
        match value {
            Json::Array(items) => items.iter().for_each(|item| walk(item, found)),
            Json::Object(fields) => {
                for (name, value) in fields {
                    match value {
                        Json::String(text) if name == "src" && !text.trim().is_empty() => found.push(text),
                        _ => walk(value, found),
                    }
                }
            }
            _ => {}
        }
    }
    let mut found = Vec::new();
    if block["type"] != "code" {
        walk(&block["props"], &mut found);
    }
    found
}

fn is_here(address: &str) -> bool {
    address.starts_with(FILE) || address.get(..5).is_some_and(|start| start.eq_ignore_ascii_case("data:"))
}

/* ---------------------------------- change ------------------------------- */

/// What a tool wants to be different in a document.
pub struct Wish<'a> {
    /// The strictest thing that is in it.
    pub action: Action,
    /// For the `edit` of the editor, and what the agent says about each.
    pub edits: Vec<Edit>,
    /// Instead of edits: all of it as it should be.
    pub whole: Option<Body>,
    /// The edits are versions of one block, with these names: a person takes
    /// one of them, or none.
    pub versions: Vec<&'a str>,
    pub why: &'a str,
    /// What the agent read; if the document is not that any more, nothing is done.
    pub rev: Option<&'a str>,
    /// The agent's own name for this, so that doing it twice does it once.
    pub token: Option<&'a str>,
}

pub struct Edit {
    pub edit: Json,
    pub why: Option<String>,
    /// Edits with the same word are decided on together.
    pub together: Option<String>,
}

impl Edit {
    pub fn new(edit: Json) -> Self {
        Self { edit, why: None, together: None }
    }
}

/// What came of it.
pub enum Outcome {
    /// It is in the document.
    Applied {
        /// Of the document now.
        rev: String,
        changes: Vec<Json>,
    },
    /// A person decides.
    Pending {
        request: String,
        changes: Vec<Json>,
        /// Why it was not done at once, where it might have been.
        because: Option<&'static str>,
    },
}

/// What stops a direct change.
enum Stop {
    /// A device was first.
    Busy,
    /// It is more than should go without a person.
    Ask(&'static str),
}

/// The name of a change that is one of several versions: `ReviewChange.option`.
pub(crate) const OPTION: &str = "option";

/// The files that are left out: of which change, on which side, and where.
type Files = Vec<(usize, &'static str, Place)>;

/// What the edits come to.
struct Drawn {
    after: Body,
    changes: Vec<Json>,
    touched: HashMap<String, usize>,
}

impl View<'_> {
    pub(crate) fn agent_as(&self) -> (&str, &str) {
        (&self.agent.id, &self.agent.name)
    }

    /// Runs `work` with what writes: the library of documents, or a named one.
    pub(crate) fn writer<T>(
        &self,
        name: Option<&str>,
        work: impl FnOnce(Writer<'_>) -> yueditor_server::Result<T>,
    ) -> Told<T> {
        let keep = self.reader.source.keep.as_ref().ok_or(READ_ONLY)?;
        self.reader.library(|library| {
            let library = name.map_or(library, |name| Library::named(library, name));
            work(Writer { library, keep: &**keep })
        })
    }

    /// The same for the same word of the same agent.
    pub(crate) fn id_for(&self, token: Option<&str>) -> Told<String> {
        match token {
            Some(token) => Ok(self.reader.keys.file_name(&json!(["request", self.agent.id, token]))[..32].into()),
            None => new_id().map_err(|error| said(&error)),
        }
    }

    /// Those of this agent, the newest first.
    pub fn requests(&self) -> Told<Vec<Request>> {
        let index = self.reader.requests()?;
        let own = index.items.iter().filter_map(|item| Request::of(item, &index.marks));
        let mut own: Vec<Request> = own.filter(|it| it.agent() == self.agent.id).collect();
        own.sort_by_key(|it| std::cmp::Reverse(it.created()));
        Ok(own)
    }

    /// Writes requests, new ones or in place of those that are there. `false`:
    /// a device was first.
    pub(crate) fn put_requests(&self, requests: &[Request]) -> Told<bool> {
        let index = self.reader.requests()?;
        let items: Vec<_> =
            requests.iter().map(|it| NewItem { item: &it.item, cursor: None, marks: &it.marks }).collect();
        Ok(self.writer(Some(LIBRARY), |writer| writer.items(&index, &items))?.is_some())
    }

    /// Fails when the agent had enough for today.
    pub(crate) fn count_write(&self, item: &str, direct: bool) -> Told<()> {
        let most = self.agent.grant.limits().writes_per_day as usize;
        let ledger = &self.reader.source.ledger;
        if ledger.today(&self.agent.id, self.now) >= most {
            return Err(format!("This key may write {most} times a day, and has. Try again tomorrow."));
        }
        ledger.note(&self.agent.id, item, direct, self.now);
        Ok(())
    }

    pub(crate) fn room_for_request(&self, own: &[Request]) -> Told<()> {
        let most = self.agent.grant.limits().pending as usize;
        let waiting = own.iter().filter(|it| it.status(self.now).waits()).count();
        if waiting + self.waiting_in_context() >= most {
            return Err(format!(
                "{most} requests of yours wait for the user already. Wait for some to be decided, or withdraw some."
            ));
        }
        Ok(())
    }

    /// The agent made it, and nobody else has ever changed it: once somebody
    /// did, what the agent writes later does not make it its own again.
    pub(crate) fn is_own(&self, doc: &Doc, own: &[Request]) -> bool {
        let of_it: Vec<_> =
            own.iter().filter(|it| it.about() == Some(About::Done) && it.document() == Some(doc.id())).collect();
        let made = of_it.iter().any(|it| it.field("do") == "create");
        // To pin or to move it is not writing: that has the time of whoever wrote last.
        let wrote = |it: &&Request| ["create", "change"].iter().any(|what| it.field("do") == *what);
        let last = |it: &Request| it.created() == doc.info.updated && it.field(SHARED) != true;
        made && of_it.into_iter().filter(wrote).any(last)
    }

    /// Does it, or asks for it.
    pub fn change(&self, doc: &Doc, wish: &Wish<'_>) -> Told<Outcome> {
        let id = self.id_for(wish.token)?;
        let own = self.requests()?;
        if let Some(done) = own.iter().find(|it| it.id() == id) {
            return self.again(doc, done);
        }
        let mut because = None;
        let chosen = !wish.versions.is_empty();
        match self.decide(wish.action, doc) {
            Decision::No => {
                return Err(format!("This key may not do that here (`{}`).", wish.action.as_str()));
            }
            decision => {
                let is_own = self.is_own(doc, &own);
                if !chosen && (decision == Decision::Auto || is_own) {
                    for _ in 0..TRIES {
                        self.go_on()?;
                        match self.at_once(doc, wish, &id, is_own)? {
                            Ok(outcome) => return Ok(outcome),
                            Err(Stop::Busy) => because = Some("the user is writing in it at the moment"),
                            Err(Stop::Ask(why)) => {
                                because = Some(why);
                                break;
                            }
                        }
                    }
                }
            }
        }
        for _ in 0..TRIES {
            self.go_on()?;
            if let Some(changes) = self.propose(doc, wish, &id)? {
                self.count_write(doc.id(), false)?;
                return Ok(Outcome::Pending { request: id, changes, because });
            }
        }
        Err(BUSY.into())
    }

    /// The answer to something that was asked for already.
    fn again(&self, doc: &Doc, request: &Request) -> Told<Outcome> {
        let changes = request.changes().iter().map(brief).collect();
        if request.status(self.now) == Status::Done {
            return Ok(Outcome::Applied { rev: self.content(doc, None)?.rev, changes });
        }
        Ok(Outcome::Pending { request: request.id().into(), changes, because: None })
    }

    /// The document as it is, for a change; fails when the agent read another.
    fn current(&self, doc: &Doc, rev: Option<&str>) -> Told<Document> {
        let current = self.content(doc, None)?;
        if rev.is_some_and(|rev| rev != current.rev) {
            return Err("This has been changed since you read it. Read it again, and then change it.".into());
        }
        Ok(current)
    }

    /// What the edits make of `base`, compared with the document as it is.
    fn draw(&self, current: &Body, base: &Body, wish: &Wish<'_>) -> Told<Drawn> {
        let script = self.script();
        if let Some(whole) = &wish.whole {
            let changes = script.compare(&current.blocks, &whole.blocks).map_err(|error| too_much(&error))?;
            let all = [current, base, whole].into_iter().flat_map(|body| &body.blocks);
            let touched = all.map(|it| (it["id"].as_str().unwrap_or_default().to_owned(), 0)).collect();
            return Ok(Drawn { after: whole.clone(), changes, touched });
        }
        let edits: Vec<Json> = wish.edits.iter().map(|it| it.edit.clone()).collect();
        let edited = script.edit(&base.blocks, &edits).map_err(|error| too_much(&error))??;
        let (touched, moved) = (edited.touched.clone(), edited.moved.clone());
        let after = base.after(edited)?;
        let changes =
            script.compare_moved(&current.blocks, &after.blocks, &moved).map_err(|error| too_much(&error))?;
        let mut changes: Vec<Json> =
            changes.into_iter().filter(|change| touched.contains_key(block_of(change))).collect();
        for change in &mut changes {
            let edit = touched.get(block_of(change)).and_then(|at| wish.edits.get(*at));
            let Some(Edit { why, together, .. }) = edit else { continue };
            if let Some(why) = why {
                change["why"] = why.as_str().into();
            }
            if let Some(together) = together {
                change["group"] = format!("together {together}").into();
                change.as_object_mut().map(|change| change.remove("loose"));
            }
        }
        Ok(Drawn { after, changes, touched })
    }

    /// Every edit by itself, all about the same block: one change for each.
    fn draw_versions(&self, current: &Body, base: &Body, wish: &Wish<'_>) -> Told<(Drawn, Files)> {
        let mut all = Drawn { after: base.clone(), changes: Vec::new(), touched: HashMap::new() };
        let mut marks = Vec::new();
        for (at, (name, version)) in wish.versions.iter().zip(&wish.edits).enumerate() {
            self.go_on()?;
            let edits = vec![Edit { edit: version.edit.clone(), why: version.why.clone(), together: None }];
            let one = Wish { edits, whole: None, versions: Vec::new(), ..*wish };
            let Drawn { after, changes, touched } = self.draw(current, base, &one)?;
            let [change] = changes.as_slice() else {
                return Err(match changes.len() {
                    0 => format!("The version “{name}” says the same as is there already."),
                    _ => format!(
                        "The version “{name}” is more than one block. Offer versions of one block at a time."
                    ),
                });
            };
            let mut change = change.clone();
            change["id"] = format!("v{}", at + 1).into();
            change["group"] = format!("version {}", at + 1).into();
            change[OPTION] = (*name).into();
            change.as_object_mut().map(|change| change.remove("loose"));
            let files = files_in(std::slice::from_ref(&change), current, &after);
            marks.extend(files.into_iter().map(|(_, side, place)| (at, side, place)));
            all.changes.push(change);
            all.touched.extend(touched);
        }
        Ok((all, marks))
    }

    fn at_once(&self, doc: &Doc, wish: &Wish<'_>, id: &str, is_own: bool) -> Told<Result<Outcome, Stop>> {
        let document = self.current(doc, wish.rev)?;
        let current = Body::of(&document);
        let Drawn { after, changes, .. } = self.draw(&current, &current, wish)?;
        if changes.is_empty() {
            return Err("This changes nothing.".into());
        }
        if !is_own {
            // A to-do more is no surprise, whatever else is there.
            let looked_at = wish.action != TODOS_ADD;
            if let Some(why) = self.too_much(doc, &current, &after, &changes)?.filter(|_| looked_at) {
                return Ok(Err(Stop::Ask(why)));
            }
            if !self.reader.source.ledger.burst(&self.agent.id, self.now).contains(doc.id()) {
                self.keep_version(doc, &document, Kept::Before)?;
            }
        }
        self.count_write(doc.id(), true)?;
        let name = match &doc.item.doc {
            Some(name) => name.clone(),
            None => format!("{}.{}", doc.id(), new_id().map_err(|error| said(&error))?),
        };
        let write = |writer: Writer<'_>| writer.document(&name, &document, &after.blocks, &after.marks);
        let Some(cursor) = self.writer(None, write)? else { return Ok(Err(Stop::Busy)) };
        let at = self.touch(doc.id(), Some((&name, &cursor)), &|_| {})?;
        let brief = changes.iter().map(brief).collect();
        let marks = files_in(&changes, &current, &after);
        let done = Request::new(id.into(), About::Done, self.agent_as(), wish.why, at)
            .with("item", doc.id())
            .with("do", "change")
            .with_changes(changes, marks);
        self.note_done(if is_own { done } else { done.with(SHARED, true) })?;
        let item = Item { doc: Some(name), ..doc.item.clone() };
        let rev = self.reader.library(|library| library.head(&item))?.unwrap_or_default();
        Ok(Ok(Outcome::Applied { rev, changes: brief }))
    }

    /// For people to see. It is done, whether this is written or not.
    pub(crate) fn note_done(&self, done: Request) -> Told<()> {
        for _ in 0..INDEX_TRIES {
            if self.put_requests(std::slice::from_ref(&done))? {
                break;
            }
        }
        Ok(())
    }

    /// The item of a document that was just written, or of which something else
    /// is to be true. Says what time it has now.
    pub(crate) fn touch(&self, id: &str, written: Option<(&str, &str)>, change: &dyn Fn(&mut Info)) -> Told<i64> {
        for _ in 0..INDEX_TRIES {
            let index = self.reader.index()?;
            let was = index.items.iter().find(|item| item.id == id).ok_or("It was deleted meanwhile.")?;
            let (at, kind) = match self.host.kind(was) {
                Kind::Document(mut info) => {
                    change(&mut info);
                    // Later than before for every device, whatever its clock
                    // says. What is not writing in it does not count.
                    if written.is_some() {
                        info.updated = self.now.max(info.updated + 1);
                    }
                    (info.updated, Kind::Document(info))
                }
                Kind::Folder(mut info) => {
                    change(&mut info);
                    (info.updated, Kind::Folder(info))
                }
                Kind::Other => return Err("This cannot be changed here.".into()),
            };
            let (kind, props) = self.host.item(&kind, Some(was)).ok_or("This cannot be changed here.")?;
            let doc = written.map(|(name, _)| name.to_owned()).or_else(|| was.doc.clone());
            let item = Item { id: id.into(), kind, props, doc };
            let new = NewItem { item: &item, cursor: written.map(|(_, cursor)| cursor), marks: &[] };
            if self.writer(None, |writer| writer.items(&index, &[new]))?.is_some() {
                return Ok(at);
            }
        }
        Err(BUSY.into())
    }

    /// Why a person should see this first, although the key may do it.
    fn too_much(&self, doc: &Doc, was: &Body, next: &Body, changes: &[Json]) -> Told<Option<&'static str>> {
        if doc.info.read_only {
            return Ok(Some("it is marked as read-only"));
        }
        let burst = self.reader.source.ledger.burst(&self.agent.id, self.now);
        if !burst.contains(doc.id()) && self.now.saturating_sub(doc.info.updated) < JUST_WRITTEN {
            return Ok(Some("someone wrote in it just now"));
        }
        if !burst.contains(doc.id()) && burst.len() >= MOST_IN_BURST {
            return Ok(Some("you changed many others in a short time"));
        }
        let files = |body: &Body| -> yueditor_server::Result<HashSet<String>> {
            let all = body.blocks.iter().map(|block| body.files_of(block)).collect::<Result<Vec<_>, _>>()?;
            Ok(all.into_iter().flatten().map(|(file, _)| file).collect())
        };
        let (before, after) = (files(was).map_err(|e| said(&e))?, files(next).map_err(|e| said(&e))?);
        let boards = |change: &Json| change["after"].is_null() && !change["before"]["content"].is_array();
        if !before.is_subset(&after) || changes.iter().any(boards) {
            return Ok(Some("a picture, a file, a table or something like it would go"));
        }
        let text = |blocks: &[Json]| self.script().text(blocks).map_err(|error| too_much(&error));
        let all: usize = text(&was.blocks)?.iter().map(|(_, text)| text.chars().count()).sum();
        let side = |side: &str| -> Vec<Json> {
            let of = |change: &Json| change.get(side).filter(|it| it.is_object()).cloned();
            changes.iter().filter(|it| it["before"].is_object()).filter_map(of).collect()
        };
        let left: HashMap<String, String> = text(&side("after"))?.into_iter().collect();
        let gone = |(id, before): &(String, String)| lost(before, left.get(id).map_or("", String::as_str));
        let removed: usize = text(&side("before"))?.iter().map(gone).sum();
        let part = removed as f64 / all.max(1) as f64;
        if removed > MOST_REMOVED || (removed > FEW_REMOVED && part > MOST_REMOVED_PART) {
            return Ok(Some("much of the text would go"));
        }
        Ok(None)
    }

    /* --------------------------------- asking ----------------------------- */

    /// Changes of this agent that wait for a person, in one document.
    fn waiting<'r>(&self, own: &'r [Request], doc: &Doc) -> Vec<(&'r Request, usize, &'r Json)> {
        let open = own.iter().rev().filter(|it| {
            it.about() == Some(About::Change) && it.document() == Some(doc.id()) && it.status(self.now).waits()
        });
        open.flat_map(|request| {
            let left = request.changes().iter().enumerate().filter(|(_, it)| request.decision(it).is_null());
            left.map(move |(at, change)| (request, at, change))
        })
        .collect()
    }

    /// The document as it would be if all that this agent asked for were done,
    /// but for what somebody has to choose from.
    pub fn proposed(&self, doc: &Doc) -> Told<Body> {
        let current = Body::of(&self.content(doc, None)?);
        self.with_waiting(&current, &self.requests()?, doc)
    }

    fn with_waiting(&self, current: &Body, own: &[Request], doc: &Doc) -> Told<Body> {
        let mut waiting = self.waiting(own, doc);
        waiting.retain(|(_, _, change)| change[OPTION].is_null());
        if waiting.is_empty() {
            return Ok(current.clone());
        }
        let changes: Vec<Json> = waiting.iter().map(|(_, _, change)| (*change).clone()).collect();
        let applied = self.script().apply(&current.blocks, &changes).map_err(|error| too_much(&error))?;
        let mut names: HashSet<&str> = current.marks.iter().map(|mark| mark.file.as_str()).collect();
        names.extend(waiting.iter().flat_map(|(request, ..)| request.marks.iter().map(|mark| mark.file.as_str())));
        let mut next = Body::default();
        for applied in applied {
            match applied {
                Applied::Block(at) => {
                    let block = &current.blocks[at];
                    next.push(block.clone(), current.marks_of(block["id"].as_str().unwrap_or_default()));
                }
                Applied::Change(at) => {
                    let (request, place, change) = waiting[at];
                    next.push(change["after"].clone(), request.files(place, "after"));
                }
                Applied::Merged(mut block) => {
                    let mut places = Vec::new();
                    let marked = each_file(&mut block, &mut |path, text| {
                        let name = text.strip_prefix(FILE).filter(|name| names.contains(name));
                        places.extend(name.map(|name| (path.to_vec(), name.to_owned())));
                        Ok(())
                    });
                    marked.map_err(|error| said(&error))?;
                    next.push(block, places.into_iter());
                }
            }
        }
        Ok(next)
    }

    /// Asks for it, in place of what the agent asked for about the same blocks
    /// before. `None`: a device was first.
    fn propose(&self, doc: &Doc, wish: &Wish<'_>, id: &str) -> Told<Option<Vec<Json>>> {
        let own = self.requests()?;
        let current = Body::of(&self.current(doc, wish.rev)?);
        let base = self.with_waiting(&current, &own, doc)?;
        let (Drawn { changes, touched, .. }, marks) = if wish.versions.is_empty() {
            let drawn = self.draw(&current, &base, wish)?;
            let marks = files_in(&drawn.changes, &current, &drawn.after);
            (drawn, marks)
        } else {
            self.draw_versions(&current, &base, wish)?
        };
        // What it asked for before and takes back with this is a change as well.
        let replaced = |change: &Json| touched.contains_key(block_of(change));
        let mut requests: Vec<Request> = Vec::new();
        for (request, _, change) in self.waiting(&own, doc) {
            if replaced(change) && !requests.iter().any(|it| it.id() == request.id()) {
                let open = |change: &Json| replaced(change) && request.decision(change).is_null();
                requests.push(request.without(&open, self.now));
            }
        }
        if changes.is_empty() && requests.is_empty() {
            return Err("This changes nothing.".into());
        }
        let brief = changes.iter().map(brief).collect();
        if !changes.is_empty() {
            let gone = requests.iter().filter(|it| !it.status(self.now).waits()).count();
            if gone == 0 {
                self.room_for_request(&own)?;
            }
            requests.push(
                Request::new(id.into(), About::Change, self.agent_as(), wish.why, self.now)
                    .with("item", doc.id())
                    .with_changes(changes, marks),
            );
        }
        Ok(self.put_requests(&requests)?.then_some(brief))
    }
}

/// About a change, for the agent.
pub(crate) fn brief(change: &Json) -> Json {
    let kind = match (change["before"].is_object(), change["after"].is_object()) {
        (false, _) => "added",
        (_, false) => "removed",
        _ if change["moved"] == true && change["before"]["content"] == change["after"]["content"] => "moved",
        _ => "modified",
    };
    let mut said = json!({ "id": change["id"], "block": block_of(change), "kind": kind });
    if let Some(name) = change[OPTION].as_str() {
        said["version"] = name.into();
    }
    said
}

/// The files that are left out in the blocks of the changes.
pub(crate) fn files_in(changes: &[Json], before: &Body, after: &Body) -> Files {
    let mut found = Vec::new();
    for (at, change) in changes.iter().enumerate() {
        for (side, body) in [("before", before), ("after", after)] {
            let id = change[side]["id"].as_str();
            let places = id.into_iter().flat_map(|id| body.marks_of(id));
            found.extend(places.map(|place: (Vec<Step>, String)| (at, side, place)));
        }
    }
    found
}

/// How many characters of `before` are not in `after`, at least about.
fn lost(before: &str, after: &str) -> usize {
    let start: usize = before.chars().zip(after.chars()).take_while(|(a, b)| a == b).count();
    let (before, after): (Vec<char>, Vec<char>) =
        (before.chars().skip(start).collect(), after.chars().skip(start).collect());
    let end = before.iter().rev().zip(after.iter().rev()).take_while(|(a, b)| a == b).count();
    before.len() - end
}

pub(crate) fn too_much(error: &Error) -> String {
    match error.code {
        yueditor_server::ErrorCode::TooLarge => "This is too large to be changed here.".into(),
        _ => "The server could not do this.".into(),
    }
}
