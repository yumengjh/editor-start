//! What an agent does with whole documents, folders and versions; and what it
//! asks a person. As in `change`, the permissions decide whether it is done.

use serde_json::{json, Map};

use crate::change::{brief, files_in, too_much, Body, Outcome, Wish, BUSY};
use crate::host::{Info, Kind};
use crate::library::{versions_of, Document, Item, Stand};
use crate::policy::{Action, Decision, Place};
use crate::requests::{About, Request, Status};
use crate::tools::TODOS_ADD;
use crate::view::{said, Doc, Told, View};
use crate::write::{new_id, NewItem};
use crate::Json;

const TRIES: usize = 3;
const NO_FOLDER: &str = "There is no `folder` with this id, or this key may not see it.";

/// Why a version is saved.
pub enum Kept<'a> {
    /// The agent is about to change the document.
    Before,
    /// It was asked for.
    Named { name: &'a str, note: Option<&'a str> },
}

/// What came of something that is not a change of blocks.
pub enum Deed {
    Done,
    /// The request.
    Asked(String),
}

/// Something to be done with documents that are there.
#[derive(Debug, Clone, PartialEq)]
pub enum Act<'a> {
    Flags { pinned: Option<bool>, read_only: Option<bool> },
    Move { folder: &'a str },
    Trash,
    Restore,
}

impl Act<'_> {
    fn name(&self) -> &'static str {
        match self {
            Self::Flags { .. } => "flags",
            Self::Move { .. } => "move",
            Self::Trash => "trash",
            Self::Restore => "restore",
        }
    }

    fn on(&self, info: &mut Info) {
        match self {
            Self::Flags { pinned, read_only } => {
                info.pinned = pinned.unwrap_or(info.pinned);
                info.read_only = read_only.unwrap_or(info.read_only);
            }
            Self::Move { folder } => info.folder = Some((*folder).to_owned()),
            Self::Trash => info.trashed = true,
            Self::Restore => info.trashed = false,
        }
    }

    fn told(&self, request: Request) -> Request {
        match self {
            Self::Flags { pinned, read_only } => {
                let all = [("pinned", pinned), ("readOnly", read_only)];
                let set: Map<_, _> =
                    all.into_iter().filter_map(|(name, is)| Some((name.to_owned(), (*is)?.into()))).collect();
                request.with("set", set)
            }
            Self::Move { folder } => request.with("folder", *folder),
            Self::Trash | Self::Restore => request,
        }
    }
}

impl View<'_> {
    fn refused(action: Action) -> String {
        format!("This key may not do that here (`{}`).", action.as_str())
    }

    /// Stores a request that is not about blocks.
    fn ask(&self, request: Request) -> Told<Deed> {
        for _ in 0..TRIES {
            let own = self.requests()?;
            if own.iter().any(|it| it.id() == request.id()) {
                break;
            }
            self.room_for_request(&own)?;
            if self.put_requests(std::slice::from_ref(&request))? {
                self.count_write(request.document().unwrap_or_default(), false)?;
                break;
            }
            self.go_on()?;
        }
        Ok(Deed::Asked(request.id().into()))
    }

    fn request(&self, token: Option<&str>, about: About, why: &str) -> Told<Request> {
        Ok(Request::new(self.id_for(token)?, about, self.agent_as(), why, self.now))
    }

    /* -------------------------------- documents --------------------------- */

    /// Without a `folder`, the only one there is. `None`: the application has none.
    fn folder_for(&self, folder: Option<&str>) -> Told<Option<String>> {
        if !self.in_folders {
            return Ok(None);
        }
        let folders = self.folders()?;
        match (folder, folders.as_slice()) {
            (Some(id), _) if folders.iter().any(|it| it.id == id) => Ok(Some(id.into())),
            (Some(_), _) => Err(NO_FOLDER.into()),
            (None, [one]) => Ok(Some(one.id.clone())),
            (None, _) => Err("Say in `folder` where it goes, with the id of one: there are several.".into()),
        }
    }

    /// A new document. Its id comes with it when it is there already.
    pub fn create(
        &self,
        folder: Option<&str>,
        markdown: &str,
        why: &str,
        token: Option<&str>,
    ) -> Told<(Deed, String)> {
        let edit = json!({ "do": "insert", "after": null, "markdown": markdown });
        self.create_of(folder, &[edit], why, token, false)
    }

    /// Where new to-dos go: the oldest that is for them, or is called like that.
    pub(crate) fn inbox(&self, name: &str) -> Told<Option<Doc>> {
        let mut documents = self.documents()?;
        documents.retain(|doc| !doc.info.trashed);
        documents.sort_by(|a, b| (a.info.created, a.id()).cmp(&(b.info.created, b.id())));
        if let Some(at) = documents.iter().position(|doc| doc.info.inbox) {
            return Ok(Some(documents.swap_remove(at)));
        }
        for doc in documents {
            self.go_on()?;
            if self.title(&doc).is_ok_and(|title| title == name) {
                return Ok(Some(doc));
            }
        }
        Ok(None)
    }

    /// The first to-dos, in a document of their own.
    pub(crate) fn begin_inbox(
        &self,
        name: &str,
        folder: Option<&str>,
        todos: Json,
        why: &str,
        token: Option<&str>,
    ) -> Told<(Deed, String)> {
        let folder = self.folder_for(folder)?;
        let place = Place { item: None, folder: folder.as_deref() };
        if self.agent.grant.decide(TODOS_ADD, &place, self.now) == Decision::No {
            return Err(Self::refused(TODOS_ADD));
        }
        // There may be one that this key does not see. That is not told, but two are not for it.
        let is_one =
            |item: &Item| matches!(self.host.kind(item), Kind::Document(info) if info.inbox && !info.trashed);
        let first = !self.reader.index()?.items.iter().any(is_one);
        let heading = json!({ "do": "insert", "after": null, "markdown": format!("# {name}") });
        self.create_of(folder.as_deref(), &[heading, todos], why, token, first)
    }

    fn create_of(
        &self,
        folder: Option<&str>,
        edits: &[Json],
        why: &str,
        token: Option<&str>,
        inbox: bool,
    ) -> Told<(Deed, String)> {
        let folder = self.folder_for(folder)?;
        let place = Place { item: None, folder: folder.as_deref() };
        let edited = self.script().edit(&[], edits).map_err(|error| too_much(&error))??;
        let body = Body::default().after(edited)?;
        let id = self.id_for(token)?;
        match self.agent.grant.decide(Action::ItemsCreate, &place, self.now) {
            Decision::No => return Err(Self::refused(Action::ItemsCreate)),
            Decision::Auto => {}
            Decision::Review | Decision::Ask => {
                let changes = self.script().compare(&[], &body.blocks).map_err(|error| too_much(&error))?;
                let marks = files_in(&changes, &Body::default(), &body);
                let request = Request::new(id, About::Act, self.agent_as(), why, self.now).with("do", "create");
                let request = match folder {
                    Some(folder) => request.with("folder", folder),
                    None => request,
                };
                return Ok((self.ask(request.with_changes(changes, marks))?, String::new()));
            }
        }
        if self.reader.index()?.items.iter().any(|item| item.id == id) {
            return Ok((Deed::Done, id));
        }
        self.count_write(&id, true)?;
        let info = Info { folder, created: self.now, updated: self.now, inbox, ..Info::default() };
        let (kind, props) = self.host.item(&Kind::Document(info), None).ok_or("Nothing can be created here.")?;
        let name = format!("{id}.{}", new_id().map_err(|error| said(&error))?);
        let empty =
            Document { rev: String::new(), blocks: Vec::new(), marks: Vec::new(), stand: Stand::default() };
        let cursor =
            self.writer(None, |writer| writer.document(&name, &empty, &body.blocks, &body.marks))?.ok_or(BUSY)?;
        let item = Item { id: id.clone(), kind, props, doc: Some(name) };
        self.put_new(&item, Some(&cursor))?;
        self.note_done(self.request(None, About::Done, why)?.with("do", "create").with("item", id.as_str()))?;
        Ok((Deed::Done, id))
    }

    fn put_new(&self, item: &Item, cursor: Option<&str>) -> Told<()> {
        for _ in 0..8 {
            let index = self.reader.index()?;
            let new = NewItem { item, cursor, marks: &[] };
            if self.writer(None, |writer| writer.items(&index, &[new]))?.is_some() {
                return Ok(());
            }
        }
        Err(BUSY.into())
    }

    /// The same to all of these, or to none of them.
    pub fn act(&self, ids: &[&str], act: &Act<'_>, why: &str, token: Option<&str>) -> Told<Deed> {
        let docs = ids.iter().map(|id| self.document(id)).collect::<Told<Vec<_>>>()?;
        let own = self.requests()?;
        let mut strictest = Decision::Auto;
        for doc in &docs {
            let place = Place { item: Some(doc.id()), folder: doc.info.folder.as_deref() };
            let (action, decision) = match act {
                Act::Flags { .. } => (Action::ItemsFlags, self.decide(Action::ItemsFlags, doc)),
                Act::Trash | Act::Restore => (Action::ItemsTrash, self.decide(Action::ItemsTrash, doc)),
                Act::Move { folder } => {
                    self.folder_for(Some(folder))?;
                    let to = Place { item: None, folder: Some(folder) };
                    (Action::ItemsMove, self.agent.grant.decide_move(&place, &to, self.now))
                }
            };
            if decision == Decision::No {
                return Err(format!("{} `{}`", Self::refused(action), doc.id()));
            }
            // What it made itself it may put in order, but not where it is stricter.
            let tidies = matches!(act, Act::Flags { .. }) && self.is_own(doc, &own);
            strictest = strictest.max(if tidies { Decision::Auto } else { decision });
        }
        if strictest != Decision::Auto {
            let request = self
                .request(token, About::Act, why)?
                .with("do", act.name())
                .with("items", docs.iter().map(|doc| doc.id().to_owned()).collect::<Vec<_>>());
            return self.ask(act.told(request));
        }
        for doc in &docs {
            self.go_on()?;
            self.count_write(doc.id(), true)?;
            let at = self.touch(doc.id(), None, &|info| act.on(info))?;
            let done = Request::new(self.id_for(None)?, About::Done, self.agent_as(), why, at)
                .with("do", act.name())
                .with("item", doc.id());
            self.note_done(act.told(done))?;
        }
        Ok(Deed::Done)
    }

    /* --------------------------------- folders ---------------------------- */

    /// A new one, and its id if it is there already; or another name for one.
    pub fn name_folder(
        &self,
        folder: Option<&str>,
        title: &str,
        why: &str,
        token: Option<&str>,
    ) -> Told<(Deed, Option<String>)> {
        if let Some(id) = folder {
            self.folder_for(Some(id))?;
        }
        let decision = self.manages(folder);
        let what = if folder.is_some() { "rename_folder" } else { "create_folder" };
        if decision == Decision::No {
            return Err(Self::refused(Action::FoldersManage));
        }
        if decision != Decision::Auto {
            let request = self.request(token, About::Act, why)?.with("do", what).with("title", title);
            let request = folder.map_or(request.clone(), |id| request.with("folder", id));
            return Ok((self.ask(request)?, None));
        }
        let id = match folder {
            Some(id) => {
                self.count_write(id, true)?;
                self.touch(id, None, &|info| title.clone_into(&mut info.title))?;
                id.to_owned()
            }
            None => {
                let id = self.id_for(token)?;
                self.count_write(&id, true)?;
                let info = Info { title: title.into(), created: self.now, updated: self.now, ..Info::default() };
                let (kind, props) =
                    self.host.item(&Kind::Folder(info), None).ok_or("Nothing can be created here.")?;
                self.put_new(&Item { id: id.clone(), kind, props, doc: None }, None)?;
                id
            }
        };
        let done = self.request(None, About::Done, why)?.with("do", what).with("title", title);
        self.note_done(done.with("folder", id.as_str()))?;
        Ok((Deed::Done, Some(id)))
    }

    /// Whether it may name this folder, or make a new one.
    fn manages(&self, folder: Option<&str>) -> Decision {
        let grant = &self.agent.grant;
        let decision = grant.decide(Action::FoldersManage, &Place { item: None, folder }, self.now);
        // A key for some folders says nothing about others: a person does.
        let outside = folder.is_none()
            && grant.might(Action::FoldersManage, self.now)
            && grant.outside(self.now) != Decision::No;
        if outside {
            decision.min(Decision::Ask)
        } else {
            decision
        }
    }

    /// Into a folder that is made for them: asked for as one, as nothing can be
    /// put into a folder that waits for its user.
    pub fn move_to_new(
        &self,
        ids: &[&str],
        title: &str,
        why: &str,
        token: Option<&str>,
    ) -> Told<(Deed, Option<String>)> {
        let docs = ids.iter().map(|id| self.document(id)).collect::<Told<Vec<_>>>()?;
        let mut strictest = self.manages(None);
        if strictest == Decision::No {
            return Err(Self::refused(Action::FoldersManage));
        }
        let new = Place { item: None, folder: Some("") };
        for doc in &docs {
            if self.decide(Action::ItemsMove, doc) == Decision::No {
                return Err(format!("{} `{}`", Self::refused(Action::ItemsMove), doc.id()));
            }
            let place = Place { item: Some(doc.id()), folder: doc.info.folder.as_deref() };
            // Where this key would not see it any more, a person says so.
            strictest = strictest.max(match self.agent.grant.decide_move(&place, &new, self.now) {
                Decision::No => Decision::Ask,
                decision => decision,
            });
        }
        if strictest != Decision::Auto {
            let items: Vec<_> = docs.iter().map(|doc| doc.id().to_owned()).collect();
            let request = self.request(token, About::Act, why)?;
            let request = request.with("do", "move_to_new").with("items", items).with("title", title);
            return Ok((self.ask(request)?, None));
        }
        let (_, folder) = self.name_folder(None, title, why, token)?;
        let folder = folder.ok_or(BUSY)?;
        self.act(ids, &Act::Move { folder: &folder }, why, None)?;
        Ok((Deed::Done, Some(folder)))
    }

    /// Always a question: it takes everything in it along.
    pub fn delete_folder(&self, folder: &str, why: &str, token: Option<&str>) -> Told<Deed> {
        self.folder_for(Some(folder))?;
        let place = Place { item: None, folder: Some(folder) };
        let index = self.reader.index()?;
        let inside = index.items.iter().filter_map(|item| match self.host.kind(item) {
            Kind::Document(info) if info.folder.as_deref() == Some(folder) => Some((item.id.as_str(), info)),
            _ => None,
        });
        let grant = &self.agent.grant;
        let mut strictest = grant.decide(Action::FoldersManage, &place, self.now);
        for (id, _) in inside {
            let place = Place { item: Some(id), folder: Some(folder) };
            strictest = strictest.max(grant.decide(Action::ItemsTrash, &place, self.now));
        }
        if strictest == Decision::No {
            // The same when there is something in it that it may not see.
            return Err(Self::refused(Action::FoldersManage));
        }
        self.ask(self.request(token, About::Act, why)?.with("do", "delete_folder").with("folder", folder))
    }

    /* -------------------------------- versions ---------------------------- */

    /// Keeps the document as it is, as a version. Its id.
    pub(crate) fn keep_version(&self, doc: &Doc, document: &Document, why: Kept<'_>) -> Told<String> {
        let id = new_id().map_err(|error| said(&error))?;
        let texts = self.script().text(&document.blocks).map_err(|error| too_much(&error))?;
        let chars: usize = texts.iter().map(|(_, text)| text.encode_utf16().count()).sum();
        let mut about = json!({
            "createdBy": self.agent.name,
            "contributors": [],
            "createdAt": self.now,
            "stats": { "blocks": document.blocks.len(), "chars": chars },
            "kind": "auto",
        });
        match why {
            Kept::Before => about["trigger"] = "before-bulk".into(),
            Kept::Named { name, note } => {
                about["kind"] = "manual".into();
                about["name"] = name.into();
                if let Some(note) = note {
                    about["note"] = note.into();
                }
            }
        }
        let place = |mark: &crate::library::Mark| {
            let at = document.blocks.iter().position(|block| block["id"] == *mark.block)?;
            let start = [
                crate::vault::Step::Field("props".into()),
                crate::vault::Step::Field("blocks".into()),
                crate::vault::Step::At(at),
            ];
            Some((start.into_iter().chain(mark.path.iter().cloned()).collect(), mark.file.clone()))
        };
        let marks: Vec<_> = document.marks.iter().filter_map(place).collect();
        let block = json!({ "id": id, "type": "version", "props": { "about": about, "blocks": document.blocks } });
        let name = versions_of(doc.id());
        for _ in 0..TRIES {
            let stand = self.reader.library(|library| library.stand(&name))?;
            if self.writer(None, |writer| writer.block(&name, &stand, &block, &marks))?.is_some() {
                return Ok(id);
            }
        }
        Err(BUSY.into())
    }

    pub fn save_version(&self, doc: &Doc, name: &str, note: Option<&str>) -> Told<String> {
        match self.decide(Action::HistorySave, doc) {
            // It changes nothing that is there, so nobody has to look first.
            Decision::Auto | Decision::Review => {}
            _ => return Err(Self::refused(Action::HistorySave)),
        }
        self.count_write(doc.id(), true)?;
        self.keep_version(doc, &self.content(doc, None)?, Kept::Named { name, note })
    }

    /// The document as it was in a version, or only some of its blocks.
    pub fn restore(
        &self,
        doc: &Doc,
        version: &str,
        blocks: Option<&[&str]>,
        why: &str,
        token: Option<&str>,
    ) -> Told<Outcome> {
        let old = Body::of(&self.content(doc, Some(version))?);
        let current = self.content(doc, None)?;
        let whole = match blocks {
            None => old,
            Some(ids) => some_of(&old, &Body::of(&current), ids)?,
        };
        let wish = Wish {
            action: Action::HistoryRestore,
            edits: Vec::new(),
            whole: Some(whole),
            versions: Vec::new(),
            why,
            rev: Some(&current.rev),
            token,
        };
        self.change(doc, &wish)
    }

    /* --------------------------------- people ----------------------------- */

    pub fn ask_person(
        &self,
        question: &str,
        choices: &[&str],
        many: bool,
        about: Option<&str>,
        token: Option<&str>,
    ) -> Told<Deed> {
        let mut request = self.request(token, About::Question, "")?.with("question", question);
        if !choices.is_empty() {
            request = request.with("choices", choices).with("many", many);
        }
        if let Some(id) = about {
            request = request.with("item", self.document(id)?.id());
        }
        self.ask(request)
    }

    /// To see or to change more. What exists is not said: a person finds it.
    pub fn ask_for_more(&self, what: &str, change: bool, why: &str, token: Option<&str>) -> Told<Deed> {
        if self.agent.grant.outside(self.now) == Decision::No {
            return Err("This key cannot ask for more. The user can change that in the application.".into());
        }
        let request = self.request(token, About::Act, why)?.with("do", "access").with("what", what);
        self.ask(request.with("change", change))
    }

    /// Takes back what waits.
    pub fn withdraw(&self, id: &str) -> Told<()> {
        for _ in 0..TRIES {
            let own = self.requests()?;
            let request = own.iter().find(|it| it.id() == id).ok_or("You have no such request.")?;
            if !request.status(self.now).waits() {
                return Err(format!("It does not wait any more: {}.", request.status(self.now).as_str()));
            }
            if self.put_requests(&[request.clone().with("withdrawnAt", self.now)])? {
                return Ok(());
            }
        }
        Err(BUSY.into())
    }
}

/// `current` with these blocks as they are in `old`: in their place, or after
/// what is before them there.
fn some_of(old: &Body, current: &Body, ids: &[&str]) -> Told<Body> {
    let id_of = |block: &Json| block["id"].as_str().unwrap_or_default().to_owned();
    let mut order: Vec<String> = current.blocks.iter().map(id_of).collect();
    for id in ids {
        let at = old.blocks.iter().position(|block| block["id"] == **id);
        let at = at.ok_or_else(|| format!("There is no block {id} in this version."))?;
        if !order.iter().any(|it| it == id) {
            let before = old.blocks[..at].iter().rev().map(id_of);
            let place = before.into_iter().find_map(|it| order.iter().position(|other| *other == it));
            order.insert(place.map_or(0, |place| place + 1), (*id).to_owned());
        }
    }
    let mut next = Body::default();
    for id in &order {
        let from = if ids.contains(&id.as_str()) { old } else { current };
        if let Some(block) = from.blocks.iter().find(|block| block["id"] == **id) {
            next.push(block.clone(), from.marks_of(id));
        }
    }
    Ok(next)
}

/// About a request, for the agent.
pub fn told(request: &Request, now: i64) -> Json {
    let status = request.status(now);
    let mut said =
        json!({ "request": request.id(), "status": status.as_str(), "about": request.about().map(About::as_str) });
    if let Some(id) = request.document() {
        said["id"] = id.into();
    }
    if !request.why().is_empty() {
        said["why"] = request.why().into();
    }
    if !request.field("items").is_null() {
        said["ids"] = request.field("items").clone();
    }
    for name in ["do", "folder", "title", "set", "what", "question", "choices", "answer", "said"] {
        let value = request.field(name);
        if !value.is_null() {
            said[name] = value.clone();
        }
    }
    if request.about() == Some(About::Change) {
        let one = |change: &Json| {
            let mut one = brief(change);
            let decision = request.decision(change);
            let word = match decision["accepted"].as_bool() {
                Some(true) if decision["edited"] == true => "accepted_with_changes",
                Some(true) => "accepted",
                Some(false) => "rejected",
                // The word for all of it would say too much about this one.
                None if status == Status::Partly => Status::Pending.as_str(),
                None => status.as_str(),
            };
            one["status"] = word.into();
            one
        };
        said["changes"] = request.changes().iter().map(one).collect();
    }
    said
}
