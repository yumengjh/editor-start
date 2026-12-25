//! Files that are too large for a block, kept beside the documents: `blobs/v1`.
//!
//! A file has an owner and a name of 64 hex digits, which mean nothing here.
//! A device asks which files are missing, sends those, and then pushes the
//! blocks that name them in `props.blobs`. What no block names any more is
//! deleted after a while, see [`ServerCore::clean_blobs`].

mod disk;
#[cfg(feature = "s3")]
mod s3;
#[cfg(all(test, feature = "axum", feature = "sqlite"))]
mod tests;

use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use serde_json::json;

pub use disk::DiskStore;
#[cfg(feature = "s3")]
pub use s3::{S3Options, S3Store};

use crate::core::ServerCore;
use crate::error::{Error, ErrorCode, Result};
use crate::storage::{BlobTable, DocStore};
use crate::types::{Action, BlobRow, Content, Host, ScanQuery, Write as BlockWrite};
use crate::validate::fields;

/// Names in one request.
const MAX_NAMES: usize = 1000;
/// Files looked at in one step of the cleaning, and blocks.
const STEP: usize = 500;
/// Questions to a remote store at the same time.
const PARALLEL: usize = 8;

/// Where files are kept. Every call may wait for a disk or a network.
pub trait BlobStore: Send + Sync + 'static {
    /// Remembered with each file, and to stay the same for the same place: a
    /// host can take another store for new files, and the old ones are found.
    fn id(&self) -> &str;

    /// How large the file is; `None` if there is none.
    fn size(&self, owner: &str, name: &str) -> Result<Option<u64>>;

    /// Nothing to do is fine as well.
    fn delete(&self, owner: &str, name: &str) -> Result<()>;

    /// Whether devices send and get files there by themselves, at the
    /// addresses of `url`. If not, `size` has to be quick, and the files go
    /// through this server, by `create` and `open`.
    fn remote(&self) -> bool {
        false
    }

    /// Where to `PUT` or `GET` a file. Not a whole address: under the mount
    /// point of the routes.
    fn url(&self, _method: &str, _owner: &str, name: &str) -> String {
        format!("blobs/{name}")
    }

    fn create(&self, _owner: &str, _name: &str) -> Result<Box<dyn Upload>> {
        Err(elsewhere())
    }

    fn open(&self, _owner: &str, _name: &str) -> Result<Option<Box<dyn Read + Send>>> {
        Err(elsewhere())
    }

    /// For this server itself, also where devices get their files elsewhere.
    fn fetch(&self, owner: &str, name: &str) -> Result<Option<Box<dyn Read + Send>>> {
        self.open(owner, name)
    }

    /// The other way round: a whole file that this server made.
    fn store(&self, owner: &str, name: &str, bytes: &[u8]) -> Result<()> {
        let mut upload = self.create(owner, name)?;
        upload.write_all(bytes).and_then(|()| upload.finish()).map_err(Error::internal)
    }
}

/// A file on its way in. Dropped before it is finished, it leaves nothing.
pub trait Upload: Write + Send {
    /// The file is there from now on, as a whole.
    fn finish(self: Box<Self>) -> std::io::Result<()>;
}

fn elsewhere() -> Error {
    Error::new(ErrorCode::Unsupported, "This file does not go through here; ask for its address")
}

/// The stores of a host, for [`ServerCore::with_blobs`].
pub struct Blobs {
    /// The first one takes new files.
    stores: Vec<Box<dyn BlobStore>>,
    /// Files that are being deleted or taken in at the moment: not both.
    busy: Mutex<HashSet<(String, String)>>,
}

impl Blobs {
    pub fn new(store: impl BlobStore) -> Self {
        Self { stores: vec![Box::new(store)], busy: Mutex::default() }
    }

    /// Files that were put into this store before are still found.
    pub fn and_from(mut self, store: impl BlobStore) -> Self {
        self.stores.push(Box::new(store));
        self
    }

    fn current(&self) -> &dyn BlobStore {
        &*self.stores[0]
    }

    fn store(&self, id: &str) -> Option<&dyn BlobStore> {
        self.stores.iter().find(|store| store.id() == id).map(|store| &**store)
    }

    fn hold(&self, owner: &str, name: &str) -> Option<Held<'_>> {
        let key = (owner.to_string(), name.to_string());
        let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        // Not `then_some`: a second guard, made and dropped, would let go of it.
        busy.insert(key.clone()).then(|| Held { busy: &self.busy, key })
    }
}

struct Held<'a> {
    busy: &'a Mutex<HashSet<(String, String)>>,
    key: (String, String),
}

impl Drop for Held<'_> {
    fn drop(&mut self) {
        self.busy.lock().unwrap_or_else(PoisonError::into_inner).remove(&self.key);
    }
}

fn is_name(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

/// Names become names of files: nothing else gets through.
fn check_name(name: &str) -> Result<()> {
    is_name(name).then_some(()).ok_or_else(|| Error::bad_request("A file name must be 64 lowercase hex digits"))
}

/// The names of a request, each once.
fn check_names(body: &str) -> Result<Vec<String>> {
    #[derive(Deserialize)]
    struct Body {
        names: Vec<String>,
    }
    let Body { mut names } =
        serde_json::from_str(body).map_err(|_| Error::bad_request("names must be an array of file names"))?;
    if names.len() > MAX_NAMES {
        return Err(Error::new(ErrorCode::TooLarge, format!("{} names; the limit is {MAX_NAMES}", names.len())));
    }
    names.iter().try_for_each(|name| check_name(name))?;
    let mut seen = HashSet::new();
    names.retain(|name| seen.insert(name.clone()));
    Ok(names)
}

/// The files a block names. Anything else in `props.blobs` is not a file.
fn named(block: &str) -> Result<Vec<String>> {
    let read = || -> Result<Option<Vec<serde_json::Value>>> {
        let block = fields(serde_json::from_str(block).map_err(Error::internal)?, "Not a block")?;
        let Some(props) = block.get("props") else { return Ok(None) };
        let props = fields(props, "Not a block")?;
        Ok(props.get("blobs").and_then(|names| serde_json::from_str(names.get()).ok()))
    };
    let names = read().map_err(|error| Error::internal(error.message))?.unwrap_or_default();
    Ok(names.iter().filter_map(|name| name.as_str()).filter(|name| is_name(name)).map(Into::into).collect())
}

struct Found<'a> {
    store: &'a dyn BlobStore,
    /// Before this request.
    used_at: i64,
}

#[derive(Serialize)]
struct Link<'a> {
    name: &'a str,
    url: String,
}

/// A file a device sends, see [`ServerCore::start_blob`].
pub struct BlobUpload {
    owner: String,
    name: String,
    size: u64,
    max: u64,
    upload: Box<dyn Upload>,
}

impl BlobUpload {
    pub fn write(&mut self, part: &[u8]) -> Result<()> {
        self.size += part.len() as u64;
        if self.size > self.max {
            return Err(too_large(self.max));
        }
        self.upload.write_all(part).map_err(Error::internal)
    }
}

fn too_large(max: u64) -> Error {
    Error::new(ErrorCode::TooLarge, format!("The file is over {max} bytes"))
}

impl<S: DocStore, H: Host> ServerCore<S, H> {
    /// Keep files as well. The host has to say whose they are, with
    /// [`Host::blob_owner`] and [`Host::document_owner`].
    pub fn with_blobs(mut self, blobs: Blobs) -> Result<Self> {
        if self.storage.blob_table().is_none() {
            return Err(Error::internal("This storage cannot remember files"));
        }
        self.blobs = Some(blobs);
        Ok(self)
    }

    /// Stores that have files and were not given to [`with_blobs`](Self::with_blobs):
    /// nobody gets these files, and they are not cleaned up.
    pub fn unknown_stores(&self) -> Result<Vec<String>> {
        let (blobs, table) = self.files()?;
        let mut stores = table.blob_stores()?;
        stores.retain(|id| blobs.store(id).is_none());
        Ok(stores)
    }

    fn files(&self) -> Result<(&Blobs, &dyn BlobTable)> {
        let both = self.blobs.as_ref().zip(self.storage.blob_table());
        both.ok_or_else(|| Error::new(ErrorCode::NotFound, "No such route"))
    }

    fn owner(&self, ctx: &H::Ctx, action: Action) -> Result<String> {
        self.files()?;
        let refused = || Error::new(ErrorCode::Forbidden, format!("Not allowed to {} files", action.as_str()));
        self.host.blob_owner(ctx, action).ok_or_else(refused)
    }

    /// `None` if there are no files here, or not for them.
    pub(crate) fn max_blob_bytes(&self, ctx: &H::Ctx) -> Option<u64> {
        self.blobs.as_ref()?;
        Some(self.host.blob_policy(&self.host.blob_owner(ctx, Action::Read)?).max_blob_bytes)
    }

    /// Those of these files that can be read, and where. With a time, they are
    /// used then.
    fn there(&self, owner: &str, names: &[String], used_at: Option<i64>) -> Result<HashMap<String, Found<'_>>> {
        let (blobs, table) = self.files()?;
        let mut there = HashMap::new();
        for row in table.find_blobs(owner, names, used_at)? {
            let Some(store) = blobs.store(&row.store) else { continue };
            // A disk may have lost it, or have been put back from a backup.
            // Then a device that has it can send it again.
            if store.remote() || store.size(owner, &row.name)? == row.size {
                there.insert(row.name, Found { store, used_at: row.used_at });
            }
        }
        Ok(there)
    }

    /// Ask remote stores about files, and forget those that are not there:
    /// their names are the answer.
    fn absent(&self, owner: &str, files: &[(&str, &dyn BlobStore)]) -> Result<HashSet<String>> {
        let next = AtomicUsize::new(0);
        let ask = || {
            let mut absent = Vec::new();
            while let Some((name, store)) = files.get(next.fetch_add(1, Ordering::Relaxed)) {
                if !self.has_arrived(owner, name, *store)? {
                    absent.push(name.to_string());
                }
            }
            Ok(absent)
        };
        std::thread::scope(|scope| {
            let all: Vec<_> = (0..PARALLEL.min(files.len())).map(|_| scope.spawn(ask)).collect();
            let answers: Vec<_> = all.into_iter().map(|one| one.join()).collect();
            let answers =
                answers.into_iter().map(|answer| answer.map_err(|_| Error::internal("A thread broke"))?);
            Ok(answers.collect::<Result<Vec<_>>>()?.into_iter().flatten().collect())
        })
    }

    /// `POST blobs/check`: which files are to be sent, and where to. Those that
    /// are there count as used now, and stay until the block comes.
    pub fn check_blobs(&self, ctx: &H::Ctx, body: &str) -> Result<String> {
        let owner = self.owner(ctx, Action::Write)?;
        let names = check_names(body)?;
        let now = self.host.now();
        let mut there = self.there(&owner, &names, Some(now))?;
        // Only these can have been deleted by a cleaning that the database, put
        // back from a backup, does not know of.
        let before = now - self.host.blob_policy(&owner).unused_ms;
        let doubtful = there.iter().filter(|(_, found)| found.store.remote() && found.used_at < before);
        let doubtful: Vec<_> = doubtful.map(|(name, found)| (name.as_str(), found.store)).collect();
        for name in self.absent(&owner, &doubtful)? {
            there.remove(&name);
        }
        let (blobs, table) = self.files()?;
        let store = blobs.current();
        let mut missing = Vec::new();
        for name in names.iter().filter(|name| !there.contains_key(*name)) {
            if store.remote() {
                // It may arrive and nobody tell: then it is cleaned up.
                let row = BlobRow { name: name.clone(), store: store.id().into(), size: None, used_at: now };
                table.put_blob(&owner, &row)?;
            }
            missing.push(Link { name, url: store.url("PUT", &owner, name) });
        }
        Ok(json!({ "missing": missing }).to_string())
    }

    /// `POST blobs/links`: where to get files.
    pub fn link_blobs(&self, ctx: &H::Ctx, body: &str) -> Result<String> {
        let owner = self.owner(ctx, Action::Read)?;
        let names = check_names(body)?;
        let there = self.there(&owner, &names, None)?;
        let link = |name: &String| {
            there.get(name).map(|found| json!({ "name": name, "url": found.store.url("GET", &owner, name) }))
        };
        let links: Vec<_> = names.iter().filter_map(link).collect();
        let missing: Vec<_> = names.iter().filter(|name| !there.contains_key(*name)).collect();
        Ok(json!({ "links": links, "missing": missing }).to_string())
    }

    /// `POST blobs/stored`: a device sent files somewhere else. Which of them
    /// did not arrive? A remote store is asked each time: also for a device
    /// that found nothing at an address, for the file to be sent again.
    pub fn confirm_blobs(&self, ctx: &H::Ctx, body: &str) -> Result<String> {
        let owner = self.owner(ctx, Action::Write)?;
        let names = check_names(body)?;
        let there = self.there(&owner, &names, Some(self.host.now()))?;
        let current = self.files()?.0.current();
        let stores =
            names.iter().map(|name| (name.as_str(), there.get(name).map_or(current, |found| found.store)));
        let (remote, here): (Vec<_>, Vec<_>) = stores.partition(|(_, store)| store.remote());
        let mut missing = self.absent(&owner, &remote)?;
        missing
            .extend(here.iter().filter(|(name, _)| !there.contains_key(*name)).map(|(name, _)| name.to_string()));
        Ok(json!({ "missing": missing }).to_string())
    }

    fn has_arrived(&self, owner: &str, name: &str, store: &dyn BlobStore) -> Result<bool> {
        let (blobs, table) = self.files()?;
        let _held = blobs.hold(owner, name).ok_or_else(busy)?;
        let Some(size) = store.size(owner, name)? else {
            if table.retire_blob(owner, name, store.id(), i64::MAX)? {
                table.forget_blob(owner, name, store.id())?;
            }
            return Ok(false);
        };
        let max = self.host.blob_policy(owner).max_blob_bytes;
        if size > max {
            // Nobody stood in between to refuse it.
            store.delete(owner, name)?;
            return Err(too_large(max));
        }
        let row =
            BlobRow { name: name.into(), store: store.id().into(), size: Some(size), used_at: self.host.now() };
        table.put_blob(owner, &row)?;
        Ok(true)
    }

    /// `PUT blobs/{name}`: take a file, part by part.
    pub fn start_blob(&self, ctx: &H::Ctx, name: &str) -> Result<BlobUpload> {
        let owner = self.owner(ctx, Action::Write)?;
        check_name(name)?;
        let (blobs, _) = self.files()?;
        let upload = blobs.current().create(&owner, name)?;
        let max = self.host.blob_policy(&owner).max_blob_bytes;
        Ok(BlobUpload { owner, name: name.into(), size: 0, max, upload })
    }

    pub fn finish_blob(&self, blob: BlobUpload) -> Result<()> {
        let BlobUpload { owner, name, size, upload, .. } = blob;
        let (blobs, table) = self.files()?;
        let _held = blobs.hold(&owner, &name).ok_or_else(busy)?;
        // First remembered, so that no file is left that nobody knows. One
        // that is remembered and not there is found out by its size.
        let store = blobs.current().id().into();
        table.put_blob(&owner, &BlobRow { name, store, size: Some(size), used_at: self.host.now() })?;
        upload.finish().map_err(Error::internal)
    }

    /// `GET blobs/{name}`: the file and its size.
    pub fn open_blob(&self, ctx: &H::Ctx, name: &str) -> Result<(Box<dyn Read + Send>, u64)> {
        let owner = self.owner(ctx, Action::Read)?;
        check_name(name)?;
        let missing = || Error::new(ErrorCode::NotFound, "No such file");
        let there = self.there(&owner, &[name.into()], None)?;
        let store = there.get(name).ok_or_else(missing)?.store;
        let file = store.open(&owner, name)?.ok_or_else(missing)?;
        Ok((file, store.size(&owner, name)?.ok_or_else(missing)?))
    }

    /// A whole file, for the server itself: to open it for an agent, say. The
    /// host has decided that already. Fails when it is larger than `max` bytes.
    pub fn read_blob(&self, owner: &str, name: &str, max: u64) -> Result<Vec<u8>> {
        check_name(name)?;
        let missing = || Error::new(ErrorCode::NotFound, "No such file");
        let store = self.there(owner, &[name.into()], None)?.get(name).ok_or_else(missing)?.store;
        let mut bytes = Vec::new();
        let file = store.fetch(owner, name)?.ok_or_else(missing)?;
        file.take(max.saturating_add(1)).read_to_end(&mut bytes).map_err(Error::internal)?;
        if bytes.len() as u64 > max {
            return Err(Error::new(ErrorCode::TooLarge, "The file is too large to be read"));
        }
        Ok(bytes)
    }

    /// Keeps a file that this server made itself, for a block it is about to
    /// [`push`](Self::push). One that is there stays.
    pub fn write_blob(&self, owner: &str, name: &str, bytes: &[u8]) -> Result<()> {
        check_name(name)?;
        let max = self.host.blob_policy(owner).max_blob_bytes;
        if bytes.len() as u64 > max {
            return Err(too_large(max));
        }
        if !self.there(owner, &[name.into()], Some(self.host.now()))?.is_empty() {
            return Ok(());
        }
        let (blobs, table) = self.files()?;
        let _held = blobs.hold(owner, name).ok_or_else(busy)?;
        let store = blobs.current();
        let size = Some(bytes.len() as u64);
        // Remembered first, as in `finish_blob`; but nobody asks a remote store
        // for its size, so there it has to be true already.
        let row = BlobRow { name: name.into(), store: store.id().into(), size, used_at: self.host.now() };
        if store.remote() {
            store.store(owner, name, bytes)?;
            return table.put_blob(owner, &row);
        }
        table.put_blob(owner, &row)?;
        store.store(owner, name, bytes)
    }

    /// The files these blocks name are in use from now on: the cleaning may
    /// have looked at the document already.
    pub(crate) fn use_blobs(&self, doc_id: &str, writes: &[BlockWrite<'_>]) -> Result<()> {
        let (Ok((_, table)), Some(owner)) = (self.files(), self.host.document_owner(doc_id)) else {
            return Ok(());
        };
        let mut names = Vec::new();
        for write in writes {
            if let Content::Block { json, .. } = write.content {
                names.extend(named(json)?);
            }
        }
        if !names.is_empty() {
            table.find_blobs(&owner, &names, Some(self.host.now()))?;
        }
        Ok(())
    }

    /// Delete the files that no block of their owner names and that were not
    /// used for as long as [`BlobPolicy`](crate::BlobPolicy) says, and say how
    /// many. Like [`maintenance`](Self::maintenance), to be called once a day.
    /// What cannot be deleted now is tried again the next time.
    pub fn clean_blobs(&self) -> Result<usize> {
        let (blobs, table) = self.files()?;
        let mut documents: HashMap<String, Vec<String>> = HashMap::new();
        for doc_id in table.documents()? {
            let owner = self.host.document_owner(&doc_id);
            // Its files would look like nobody's.
            let owner =
                owner.ok_or_else(|| Error::internal("Files are not cleaned up: a document has no owner"))?;
            documents.entry(owner).or_default().push(doc_id);
        }
        let mut deleted = 0;
        let mut failures: HashMap<String, Error> = HashMap::new();
        for owner in table.blob_owners()? {
            let before = self.host.now() - self.host.blob_policy(&owner).unused_ms;
            let mut last = (String::new(), String::new());
            let mut named = None;
            loop {
                let old = table.unused_blobs(&owner, before, (&last.0, &last.1), STEP)?;
                let Some(end) = old.last() else { break };
                last = (end.name.clone(), end.store.clone());
                let named = match &mut named {
                    Some(named) => named,
                    none => none.insert(self.named_in(documents.get(&owner).map_or(&[], Vec::as_slice))?),
                };
                for blob in old {
                    // One that is half deleted is gone, whoever names it.
                    if blob.used_at > 0 && named.contains(&digits(&blob.name)) {
                        continue;
                    }
                    let Some(store) = blobs.store(&blob.store) else { continue };
                    if failures.contains_key(store.id()) {
                        continue;
                    }
                    match self.delete_blob(&owner, &blob.name, store, before) {
                        Ok(done) => deleted += usize::from(done),
                        Err(error) => drop(failures.insert(blob.store, error)),
                    }
                }
            }
        }
        failures.into_values().next().map_or(Ok(deleted), Err)
    }

    /// A block that names the file may come at any moment. If it does before
    /// `retire_blob`, the file counts as used and stays. After that nobody is
    /// told any more that it is there, and a device that has it sends it again.
    fn delete_blob(&self, owner: &str, name: &str, store: &dyn BlobStore, before: i64) -> Result<bool> {
        let (blobs, table) = self.files()?;
        let Some(_held) = blobs.hold(owner, name) else { return Ok(false) };
        if !table.retire_blob(owner, name, store.id(), before)? {
            return Ok(false);
        }
        store.delete(owner, name)?;
        table.forget_blob(owner, name, store.id())?;
        Ok(true)
    }

    /// All files that the blocks of these documents name.
    fn named_in(&self, doc_ids: &[String]) -> Result<HashSet<[u8; 32]>> {
        let mut all = HashSet::new();
        for doc_id in doc_ids {
            let max_bytes = self.host.policy(doc_id).max_pull_bytes;
            let mut since = -1;
            // Until nothing changed meanwhile: a block that was moved may have
            // been behind and in front, and not seen.
            while let Some(head) = self.storage.head(doc_id)?.filter(|head| head.rev != since) {
                let mut after: Option<(String, String)> = None;
                loop {
                    let query = ScanQuery {
                        since_rev: since,
                        up_to_rev: i64::MAX,
                        after: after.as_ref().map(|(key, id)| (key.as_str(), id.as_str())),
                        include_deleted: false,
                        limit: STEP,
                        max_bytes,
                    };
                    let mut read = Ok(());
                    let mut last = None;
                    let more = self.storage.scan(doc_id, &query, &mut |row| {
                        last = Some((row.key.to_string(), row.id.to_string()));
                        match row.block.map_or(Ok(Vec::new()), named) {
                            Ok(names) => all.extend(names.iter().map(|name| digits(name))),
                            Err(error) => read = Err(error),
                        }
                    })?;
                    // One that cannot be read may name anything.
                    read?;
                    if !more {
                        break;
                    }
                    after = last;
                }
                since = head.rev;
            }
        }
        Ok(all)
    }
}

/// A name in half the memory: there can be very many.
fn digits(name: &str) -> [u8; 32] {
    let digit = |byte: u8| char::from(byte).to_digit(16).unwrap_or(0) as u8;
    let mut digits = [0; 32];
    for (to, pair) in digits.iter_mut().zip(name.as_bytes().chunks(2)) {
        *to = pair.iter().fold(0, |sum, byte| sum << 4 | digit(*byte));
    }
    digits
}

fn busy() -> Error {
    Error::new(ErrorCode::Conflict, "This file is being stored or cleaned up; try again")
}
