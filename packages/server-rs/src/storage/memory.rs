use std::collections::{BTreeMap, HashMap};
use std::sync::{Mutex, MutexGuard, PoisonError};

use super::DocStore;
use crate::error::Result;
use crate::types::{BlockRow, BlockState, Commit, Content, DocHead, PushRecord, ScanQuery};

struct Block {
    key: String,
    /// JSON and hash; `None` for a deleted one.
    content: Option<(String, String)>,
    rev: i64,
    updated_at: i64,
}

struct Doc {
    head: DocHead,
    blocks: HashMap<String, Block>,
    /// The ids by `(key, id)`.
    order: BTreeMap<(String, String), ()>,
    /// And when each was made.
    pushes: HashMap<String, (i64, PushRecord)>,
}

impl Block {
    fn row<'a>(&'a self, id: &'a str) -> BlockRow<'a> {
        let (block, hash) = self.content.as_ref().map(|(json, hash)| (json.as_str(), hash.as_str())).unzip();
        BlockRow { id, key: &self.key, block, hash }
    }
}

/// Documents for as long as the program runs: for tests.
#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, Doc>>);

impl MemoryStore {
    fn docs(&self) -> MutexGuard<'_, HashMap<String, Doc>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl DocStore for MemoryStore {
    fn head(&self, doc_id: &str) -> Result<Option<DocHead>> {
        Ok(self.docs().get(doc_id).map(|doc| doc.head))
    }

    fn states(&self, doc_id: &str, ids: &[&str]) -> Result<Vec<BlockState>> {
        let docs = self.docs();
        let Some(doc) = docs.get(doc_id) else { return Ok(Vec::new()) };
        let state = |id: &&str| {
            let block = doc.blocks.get(*id)?;
            let hash = block.content.as_ref().map(|(_, hash)| hash.clone());
            Some(BlockState { id: id.to_string(), key: block.key.clone(), hash })
        };
        Ok(ids.iter().filter_map(state).collect())
    }

    fn block(&self, doc_id: &str, id: &str, read: &mut dyn FnMut(BlockRow<'_>)) -> Result<()> {
        if let Some(block) = self.docs().get(doc_id).and_then(|doc| doc.blocks.get(id)) {
            read(block.row(id));
        }
        Ok(())
    }

    fn scan(&self, doc_id: &str, query: &ScanQuery<'_>, read: &mut dyn FnMut(BlockRow<'_>)) -> Result<bool> {
        let docs = self.docs();
        let Some(doc) = docs.get(doc_id) else { return Ok(false) };
        let (mut count, mut bytes) = (0, 0);
        for (key, id) in doc.order.keys() {
            let block = &doc.blocks[id];
            let wanted = query.after.is_none_or(|after| (key.as_str(), id.as_str()) > after)
                && block.rev > query.since_rev
                && block.rev <= query.up_to_rev
                && (query.include_deleted || block.content.is_some());
            if !wanted {
                continue;
            }
            bytes += block.content.as_ref().map_or(0, |(json, _)| json.len());
            if count == query.limit || (count > 0 && bytes > query.max_bytes) {
                return Ok(true);
            }
            count += 1;
            read(block.row(id));
        }
        Ok(false)
    }

    fn places(&self, doc_id: &str, after: Option<(&str, &str)>, limit: usize) -> Result<Vec<(String, String)>> {
        let docs = self.docs();
        let Some(doc) = docs.get(doc_id) else { return Ok(Vec::new()) };
        let places = doc.order.keys().filter(|(key, id)| {
            after.is_none_or(|after| (key.as_str(), id.as_str()) > after) && doc.blocks[id].content.is_some()
        });
        Ok(places.take(limit).cloned().collect())
    }

    fn get_push(&self, doc_id: &str, push_id: &str) -> Result<Option<PushRecord>> {
        Ok(self.docs().get(doc_id).and_then(|doc| doc.pushes.get(push_id)).map(|(_, push)| push.clone()))
    }

    fn commit(&self, doc_id: &str, commit: &Commit<'_>) -> Result<bool> {
        let mut docs = self.docs();
        if docs.get(doc_id).map_or(0, |doc| doc.head.rev) != commit.expect_rev {
            return Ok(false);
        }
        let doc = docs.entry(doc_id.into()).or_insert_with(|| Doc {
            head: DocHead { rev: 0, horizon: 0, updated_at: 0 },
            blocks: HashMap::new(),
            order: BTreeMap::new(),
            pushes: HashMap::new(),
        });
        let Commit { rev, now, .. } = *commit;
        for write in &commit.blocks {
            let id = write.id.to_string();
            let old = doc.blocks.remove(&id);
            if let Some(old) = &old {
                doc.order.remove(&(old.key.clone(), id.clone()));
            }
            let content = match write.content {
                Content::Block { json, hash } => Some((json.into(), hash.into())),
                Content::Same => old.and_then(|old| old.content),
                Content::Deleted => None,
            };
            doc.order.insert((write.key.clone(), id.clone()), ());
            doc.blocks.insert(id, Block { key: write.key.clone(), content, rev, updated_at: now });
        }
        doc.pushes.insert(commit.push.push_id.clone(), (now, commit.push.clone()));
        doc.head = DocHead { rev, updated_at: now, ..doc.head };
        Ok(true)
    }

    fn purge(&self, doc_id: &str, deleted_before: i64, pushed_before: i64) -> Result<()> {
        let mut docs = self.docs();
        let Some(doc) = docs.get_mut(doc_id) else { return Ok(()) };
        doc.pushes.retain(|_, (at, _)| *at >= pushed_before);
        let old = |block: &Block| block.content.is_none() && block.updated_at < deleted_before;
        for (id, block) in doc.blocks.iter().filter(|(_, block)| old(block)) {
            doc.head.horizon = doc.head.horizon.max(block.rev);
            doc.order.remove(&(block.key.clone(), id.clone()));
        }
        doc.blocks.retain(|_, block| !old(block));
        Ok(())
    }

    fn delete_document(&self, doc_id: &str) -> Result<()> {
        self.docs().remove(doc_id);
        Ok(())
    }
}
