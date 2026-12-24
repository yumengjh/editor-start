use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::value::RawValue;
use serde_json::Value;

use crate::blobs::Blobs;
use crate::cursor::{decode_cursor, encode_cursor, Page};
use crate::error::{Error, ErrorCode, Result};
use crate::order::key_between;
use crate::storage::DocStore;
use crate::types::*;
use crate::validate::{check_push, Change, Op};

/// Times a push starts over because another one was quicker.
const MAX_ATTEMPTS: usize = 8;
/// Blocks looked at in one step for the next one in order.
const NEIGHBOURS: usize = 16;

#[derive(Debug, Clone, Default)]
pub struct PullOptions {
    /// The cursor of the last pull or push; empty the first time.
    pub since: String,
    /// `next` of the page before.
    pub page: Option<String>,
    pub limit: Option<usize>,
}

/// The documents of a [`DocStore`], as a [`Host`] lets them be used. Every
/// call blocks for as long as the storage takes.
pub struct ServerCore<S, H> {
    pub(crate) storage: S,
    pub(crate) host: H,
    pub(crate) blobs: Option<Blobs>,
}

/* Answers are written as text: a block in them is the JSON that is stored, and
 * the storage's memory is copied once, into the answer. */

fn quoted(text: &str) -> String {
    Value::from(text).to_string()
}

/// One block's state as clients get it, in a list or as a field.
fn write_block(out: &mut String, row: BlockRow<'_>) {
    if out.ends_with('}') {
        out.push(',');
    }
    // With room for the end of the answer: to grow by a few bytes later would
    // take twice the memory.
    out.reserve(row.block.map_or(0, str::len) + 1024);
    out.push_str(&format!("{{\"id\":{}", quoted(row.id)));
    if let (Some(block), Some(hash)) = (row.block, row.hash) {
        out.push_str(&format!(",\"key\":{},\"hash\":{},\"block\":", quoted(row.key), quoted(hash)));
        out.push_str(block);
        out.push('}');
    } else {
        out.push_str(",\"deleted\":true}");
    }
}

/// The last fields of the answer to a push. `None`: the changes of others did
/// not fit, and the client has to pull from its old base.
fn finish_push(mut out: String, rev: i64, others: Option<&str>) -> String {
    out.push_str(&format!(",\"cursor\":{},\"changes\":", quoted(&encode_cursor(rev))));
    out.push_str(others.unwrap_or("[]"));
    out.push_str(if others.is_none() { ",\"pull\":true}" } else { "}" });
    out
}

fn check_doc_id(doc_id: &str) -> Result<()> {
    if doc_id.is_empty() || doc_id.encode_utf16().count() > 256 {
        return Err(Error::bad_request("docId must be a string of 1–256 characters"));
    }
    Ok(())
}

/// What a change meets on the server, if it cannot be made.
fn conflict_of(op: &Op, there: Option<&BlockState>) -> Option<&'static str> {
    let live = there.and_then(|block| block.hash.as_deref());
    match op {
        // New for the client: fine, unless there is another block of this id.
        Op::Put { base_hash: None, hash, .. } => live.is_some_and(|live| live != hash).then_some("edit-edit"),
        Op::Put { base_hash: Some(base), hash, .. } => match live {
            None => Some("edit-delete"),
            Some(live) => (live != base && live != hash).then_some("edit-edit"),
        },
        Op::Delete { base_hash } => live.is_some_and(|live| live != base_hash).then_some("delete-edit"),
        Op::Move { .. } => None,
    }
}

impl<S: DocStore, H: Host> ServerCore<S, H> {
    pub fn new(storage: S, host: H) -> Self {
        Self { storage, host, blobs: None }
    }

    pub fn storage(&self) -> &S {
        &self.storage
    }

    pub fn host(&self) -> &H {
        &self.host
    }

    fn require(&self, ctx: &H::Ctx, doc_id: &str, action: Action) -> Result<()> {
        if self.host.authorize(ctx, doc_id, action) {
            return Ok(());
        }
        let message = format!("Not allowed to {} this document", action.as_str());
        Err(Error::new(ErrorCode::Forbidden, message))
    }

    pub fn info(&self, ctx: &H::Ctx, doc_id: &str) -> Result<InfoResponse> {
        check_doc_id(doc_id)?;
        self.require(ctx, doc_id, Action::Read)?;
        let max_blob_bytes = self.max_blob_bytes(ctx);
        Ok(InfoResponse {
            protocol: PROTOCOL_VERSION,
            model: BLOCKS_MODEL,
            exists: self.storage.head(doc_id)?.is_some(),
            limits: InfoLimits { blocks: self.host.policy(doc_id).limits, max_blob_bytes },
            features: Features { versions: false, restore: false, events: false, blobs: max_blob_bytes.is_some() },
            can: Can {
                read: true,
                write: self.host.authorize(ctx, doc_id, Action::Write),
                create: self.host.authorize(ctx, doc_id, Action::Create),
                version: false,
                delete_version: false,
            },
        })
    }

    /// What changed since a cursor, or a page of it, as JSON.
    pub fn pull(&self, ctx: &H::Ctx, doc_id: &str, options: &PullOptions) -> Result<String> {
        check_doc_id(doc_id)?;
        self.require(ctx, doc_id, Action::Read)?;
        let policy = self.host.policy(doc_id);
        let max = policy.limits.max_pull_limit;
        let limit = options.limit.unwrap_or(max).clamp(1, max.max(1));
        let page = options.page.as_deref().map(Page::decode).transpose()?;
        let since = decode_cursor(&options.since)?;
        let Some(head) = self.storage.head(doc_id)? else {
            return Ok(format!("{{\"exists\":false,\"cursor\":{},\"changes\":[]}}", quoted(&encode_cursor(0))));
        };
        let (reset, since, up_to, after) = match page {
            Some(page) => (page.reset, page.since, page.up_to, Some(page.after)),
            // The first time, or a cursor from before what is remembered, or
            // from another document of this name: everything.
            None => (since == 0 || since < head.horizon || since > head.rev, since, head.rev, None),
        };
        let query = ScanQuery {
            since_rev: if reset { -1 } else { since },
            up_to_rev: up_to,
            after: after.as_ref().map(|(key, id)| (key.as_str(), id.as_str())),
            include_deleted: !reset,
            limit,
            max_bytes: policy.max_pull_bytes,
        };
        let mut out = String::from("{\"exists\":true,\"changes\":[");
        let mut last = Default::default();
        let more = self.storage.scan(doc_id, &query, &mut |row| {
            write_block(&mut out, row);
            last = (row.key.to_string(), row.id.to_string());
        })?;
        out.push_str(if reset { "],\"reset\":true" } else { "]" });
        let (name, token) = if more {
            ("next", Page { reset, since, up_to, after: last }.encode())
        } else {
            ("cursor", encode_cursor(up_to))
        };
        out.push_str(&format!(",\"{name}\":\"{token}\"}}"));
        Ok(out)
    }

    /// Changes in `(since, up_to]` as a JSON list, or `None` if they are more
    /// than a page.
    fn changes_between(
        &self,
        doc_id: &str,
        since: i64,
        up_to: i64,
        policy: &Policy,
        skip: &HashSet<&str>,
    ) -> Result<Option<String>> {
        let mut out = String::from("[");
        if up_to > since {
            let query = ScanQuery {
                since_rev: since,
                up_to_rev: up_to,
                after: None,
                include_deleted: true,
                limit: policy.limits.max_pull_limit,
                max_bytes: policy.max_pull_bytes,
            };
            let more = self.storage.scan(doc_id, &query, &mut |row| {
                if !skip.contains(row.id) {
                    write_block(&mut out, row);
                }
            })?;
            // A single large block neither: the answer to a push is stored.
            if more || out.len() > policy.max_pull_bytes {
                return Ok(None);
            }
        }
        out.push(']');
        Ok(Some(out))
    }

    /// The first key after `prev` of a block that stays, or that this push
    /// placed. Where the ones it places were before says nothing any more.
    fn next_key(
        &self,
        doc_id: &str,
        prev: Option<&str>,
        placed: &HashMap<&str, String>,
    ) -> Result<Option<String>> {
        let later = |key: &str| prev.is_none_or(|prev| key > prev);
        let best = placed.values().filter(|key| later(key)).min().cloned();
        let mut after = prev.map(|key| (key.to_string(), String::new()));
        loop {
            let from = after.as_ref().map(|(key, id)| (key.as_str(), id.as_str()));
            let places = self.storage.places(doc_id, from, NEIGHBOURS)?;
            if let Some((key, _)) = places.iter().find(|(key, id)| later(key) && !placed.contains_key(id.as_str()))
            {
                return Ok(Some(best.filter(|best| best <= key).unwrap_or_else(|| key.clone())));
            }
            match places.last() {
                Some(last) if places.len() == NEIGHBOURS && best.as_ref().is_none_or(|best| last.0 < *best) => {
                    after = Some(last.clone());
                }
                _ => return Ok(best),
            }
        }
    }

    /// Take a client's changes. `body` is the JSON of the request; the answer
    /// is JSON as well, and the same again when a push is retried.
    pub fn push(&self, ctx: &H::Ctx, doc_id: &str, body: &str) -> Result<String> {
        check_doc_id(doc_id)?;
        self.require(ctx, doc_id, Action::Write)?;
        let policy = self.host.policy(doc_id);
        let raw: &RawValue =
            serde_json::from_str(body).map_err(|_| Error::bad_request("The body is not valid JSON"))?;
        let request = check_push(raw, &policy.limits)?;
        let base = decode_cursor(&request.base)?;

        if let Some(recorded) = self.storage.get_push(doc_id, &request.push_id)? {
            if recorded.digest == request.digest {
                return Ok(recorded.response);
            }
            return Err(Error::new(ErrorCode::Conflict, "pushId was already used for a different push"));
        }

        let mut ids: Vec<&str> = request.changes.iter().map(|change| change.id.as_str()).collect();
        ids.extend(request.changes.iter().filter_map(|change| change.op.after()));
        ids.sort_unstable();
        ids.dedup();

        for _ in 0..MAX_ATTEMPTS {
            let head = self.storage.head(doc_id)?;
            if head.is_none() {
                self.require(ctx, doc_id, Action::Create)?;
            }
            let (head_rev, horizon) = head.map_or((0, 0), |head| (head.rev, head.horizon));

            // It never saw a document that is there, or was away for longer
            // than deleted blocks are remembered, or this is another document
            // of the same name: it has to load it first.
            if (base == 0 && head_rev > 0) || base > head_rev || (base > 0 && base < horizon) {
                return Ok(finish_push("{\"status\":\"conflict\",\"conflicts\":[]".into(), head_rev, None));
            }

            let states = self.storage.states(doc_id, &ids)?;
            let states: HashMap<&str, &BlockState> =
                states.iter().map(|state| (state.id.as_str(), state)).collect();
            let conflicts: Vec<(&str, &str)> = request
                .changes
                .iter()
                .filter_map(|change| {
                    Some((&*change.id, conflict_of(&change.op, states.get(&*change.id).copied())?))
                })
                .collect();
            if !conflicts.is_empty() {
                let mut out = String::from("{\"status\":\"conflict\",\"conflicts\":[");
                for (i, (id, kind)) in conflicts.into_iter().enumerate() {
                    let comma = if i > 0 { "," } else { "" };
                    out.push_str(&format!("{comma}{{\"id\":{},\"kind\":\"{kind}\",\"server\":", quoted(id)));
                    let there = out.len();
                    self.storage.block(doc_id, id, &mut |row| write_block(&mut out, row))?;
                    if out.len() == there {
                        write_block(&mut out, BlockRow { id, key: "", block: None, hash: None });
                    }
                    out.push('}');
                }
                out.push(']');
                let others = self.changes_between(doc_id, base, head_rev, &policy, &HashSet::new())?;
                // Read one after the other: all of it has to be of one commit.
                if self.storage.head(doc_id)? != head {
                    continue;
                }
                return Ok(finish_push(out, head_rev, others.as_deref()));
            }

            let rev = head_rev + 1;
            let writes = self.writes(doc_id, &request.changes, &states)?;
            // A moved block keeps the server's content, which the client may
            // not have; what it sent itself need not come back.
            let supplied: HashSet<&str> = writes
                .iter()
                .filter(|write| !matches!(write.content, Content::Same))
                .map(|write| write.id)
                .collect();
            let others = self.changes_between(doc_id, base, head_rev, &policy, &supplied)?;
            let keys: BTreeMap<&str, &str> = writes
                .iter()
                .filter(|write| !matches!(write.content, Content::Deleted))
                .map(|write| (write.id, write.key.as_str()))
                .collect();
            let keys = serde_json::to_string(&keys).map_err(Error::internal)?;
            let response = finish_push(
                format!("{{\"status\":\"ok\",\"keys\":{keys}"),
                if writes.is_empty() { head_rev } else { rev },
                others.as_deref(),
            );
            if writes.is_empty() {
                return Ok(response);
            }
            let block_ids: Vec<&str> = writes.iter().map(|write| write.id).collect();
            let push = PushRecord { push_id: request.push_id.clone(), digest: request.digest.clone(), response };
            // Before the blocks: from here on the files they name are in use.
            self.use_blobs(doc_id, &writes)?;
            let commit = Commit { expect_rev: head_rev, rev, now: self.host.now(), blocks: writes, push: &push };
            if !self.storage.commit(doc_id, &commit)? {
                continue;
            }
            self.host.on_commit(CommitEvent { doc_id, cursor: &encode_cursor(rev), block_ids: &block_ids, ctx });
            return Ok(push.response);
        }
        Err(Error::new(ErrorCode::Conflict, "The document is busy; retry the push"))
    }

    /// The blocks a push without conflicts writes, each in its place.
    fn writes<'a>(
        &self,
        doc_id: &str,
        changes: &'a [Change<'a>],
        states: &HashMap<&str, &BlockState>,
    ) -> Result<Vec<Write<'a>>> {
        let mut placed: HashMap<&str, String> = HashMap::new();
        let mut writes = Vec::with_capacity(changes.len());
        for change in changes {
            let state = states.get(&*change.id);
            let live = state.and_then(|state| state.hash.as_deref());
            let moves = match &change.op {
                Op::Move { .. } => live.is_some(),
                Op::Put { after, .. } => after.is_some() || live.is_none(),
                Op::Delete { .. } => false,
            };
            let mut key = state.map(|state| state.key.clone());
            if moves {
                let prev = change
                    .op
                    .after()
                    .and_then(|after| placed.get(after).or_else(|| states.get(after).map(|state| &state.key)))
                    .cloned();
                let next = self.next_key(doc_id, prev.as_deref(), &placed)?;
                let between = key_between(prev.as_deref(), next.as_deref()).map_err(Error::internal)?;
                placed.insert(&change.id, between.clone());
                key = Some(between);
            }
            let Some(key) = key else { continue };
            let content = match &change.op {
                Op::Put { block, hash, .. } => {
                    if live == Some(hash) && state.is_some_and(|state| state.key == key) {
                        continue;
                    }
                    Content::Block { json: block.get(), hash }
                }
                _ if live.is_none() => continue,
                Op::Move { .. } => Content::Same,
                Op::Delete { .. } => Content::Deleted,
            };
            writes.push(Write { id: &change.id, key, content });
        }
        Ok(writes)
    }

    pub fn delete_document(&self, doc_id: &str) -> Result<()> {
        check_doc_id(doc_id)?;
        self.storage.delete_document(doc_id)
    }

    /// Forget deleted blocks and pushes past their time. Nothing calls it by
    /// itself: do so once a day or so.
    pub fn maintenance(&self, doc_id: &str) -> Result<()> {
        check_doc_id(doc_id)?;
        let policy = self.host.policy(doc_id);
        let now = self.host.now();
        self.storage.purge(doc_id, now - policy.tombstone_ms, now - policy.push_record_ms)?;
        Ok(())
    }
}

#[cfg(all(test, feature = "sqlite"))]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::storage::{MemoryStore, SqliteStore};

    /// What a page brings here, less than one of the large blocks.
    const PAGE: usize = 1000;

    struct Open;

    impl Host for Open {
        type Ctx = ();

        fn authorize(&self, (): &(), _doc_id: &str, _action: Action) -> bool {
            true
        }

        fn policy(&self, _doc_id: &str) -> Policy {
            Policy { max_pull_bytes: PAGE, ..Policy::default() }
        }
    }

    type Core<S> = ServerCore<S, Open>;

    fn put(id: &str, after: Option<&str>, bytes: usize) -> Value {
        let block = json!({ "id": id, "type": "paragraph", "props": { "text": "鱼".repeat(bytes / 3) } });
        json!({ "op": "put", "id": id, "baseHash": null, "after": after, "block": block })
    }

    fn push<S: DocStore>(core: &Core<S>, push_id: &str, base: &str, changes: &[Value]) -> Value {
        let body = json!({ "v": 1, "model": "blocks/v1", "pushId": push_id, "base": base, "changes": changes });
        serde_json::from_str(&core.push(&(), "d", &body.to_string()).unwrap()).unwrap()
    }

    /// All changes since a cursor, the cursor after them, and the blocks of
    /// each page.
    fn load<S: DocStore>(core: &Core<S>, since: &str) -> (Vec<Value>, String, Vec<usize>) {
        let mut options = PullOptions { since: since.into(), ..PullOptions::default() };
        let (mut changes, mut pages) = (Vec::new(), Vec::new());
        loop {
            let text = core.pull(&(), "d", &options).unwrap();
            let page: Value = serde_json::from_str(&text).unwrap();
            let blocks = page["changes"].as_array().unwrap();
            assert!(blocks.len() == 1 || text.len() < PAGE * 2, "{} bytes in a page", text.len());
            pages.push(blocks.len());
            changes.extend(blocks.iter().cloned());
            match page["next"].as_str() {
                Some(next) => options.page = Some(next.into()),
                None => return (changes, page["cursor"].as_str().unwrap().into(), pages),
            }
        }
    }

    fn ids(changes: &[Value]) -> Vec<&str> {
        changes.iter().map(|change| change["id"].as_str().unwrap()).collect()
    }

    fn pages_by_bytes<S: DocStore>(storage: S) {
        let core = ServerCore::new(storage, Open);
        // Some alone too large for a page, at the start, together, at the end.
        let sizes = [3000, 30, 30, 700, 700, 30, 3000, 5000, 30, 30, 30, 3000];
        let names: Vec<String> = (0..sizes.len()).map(|i| format!("b{i}")).collect();
        let changes: Vec<Value> = (0..sizes.len())
            .map(|i| put(&names[i], i.checked_sub(1).map(|i| names[i].as_str()), sizes[i]))
            .collect();
        push(&core, "all", "", &changes);

        let (all, cursor, pages) = load(&core, "");
        assert_eq!(ids(&all), names);
        for (change, sent) in all.iter().zip(&changes) {
            assert_eq!(change["block"], sent["block"]);
        }
        assert_eq!(pages, [1, 3, 2, 1, 1, 3, 1]);

        // The same for what changed since, deleted blocks included.
        let delete = json!({ "op": "delete", "id": "b7", "baseHash": all[7]["hash"] });
        let edit = json!({ "op": "put", "id": "b0", "baseHash": all[0]["hash"], "block": put("b0", None, 6000)["block"] });
        let done =
            push(&core, "some", &cursor, &[delete, edit, json!({ "op": "move", "id": "b11", "after": "b0" })]);
        let (since, last, pages) = load(&core, &cursor);
        assert_eq!(ids(&since), ["b0", "b11", "b7"]);
        assert_eq!(since[1]["block"], changes[11]["block"], "a moved block keeps its content");
        assert_eq!(since[2]["deleted"], true);
        assert_eq!((pages, json!(last)), (vec![1, 1, 1], done["cursor"].clone()));
    }

    fn pushes_say_when_to_pull<S: DocStore>(storage: S) {
        let core = ServerCore::new(storage, Open);
        let old = push(&core, "1", "", &[put("a", None, 30), put("z", Some("a"), 30)]);
        let old = old["cursor"].as_str().unwrap();
        push(&core, "2", old, &[put("b", Some("a"), 300)]);
        let some = push(&core, "3", old, &[put("c", Some("z"), 30)]);
        assert_eq!((ids(some["changes"].as_array().unwrap()), &some["pull"]), (vec!["b"], &Value::Null));

        let now = some["cursor"].as_str().unwrap();
        push(&core, "4", now, &[put("large", Some("a"), 3000)]);
        let much = push(&core, "5", old, &[put("d", Some("z"), 30)]);
        assert_eq!((&much["status"], &much["pull"], &much["changes"]), (&json!("ok"), &json!(true), &json!([])));
        // A conflict comes with the block, however large, and the same.
        let refused = push(&core, "6", old, &[put("large", None, 30)]);
        assert_eq!((&refused["status"], &refused["pull"]), (&json!("conflict"), &json!(true)));
        let conflict = &refused["conflicts"][0];
        assert_eq!((&conflict["id"], &conflict["kind"]), (&json!("large"), &json!("edit-edit")));
        assert_eq!(conflict["server"]["block"], put("large", None, 3000)["block"]);
        assert_eq!(ids(&load(&core, "").0), ["a", "large", "b", "z", "d", "c"]);
    }

    #[test]
    fn a_page_has_its_bytes_and_all_pages_the_document() {
        pages_by_bytes(MemoryStore::default());
        pages_by_bytes(SqliteStore::open(":memory:").unwrap());
    }

    #[test]
    fn a_push_does_not_bring_more_than_a_page_of_others() {
        pushes_say_when_to_pull(MemoryStore::default());
        pushes_say_when_to_pull(SqliteStore::open(":memory:").unwrap());
    }
}
