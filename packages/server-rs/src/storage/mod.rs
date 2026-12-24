//! Where documents are kept.

mod memory;
#[cfg(feature = "sqlite")]
mod sqlite;

pub use memory::MemoryStore;
#[cfg(feature = "sqlite")]
pub use sqlite::SqliteStore;

use crate::error::Result;
use crate::types::{BlobRow, BlockRow, BlockState, Commit, DocHead, PushRecord, ScanQuery};

/// Everything is per document; one exists once its first commit is written.
pub trait DocStore: Send + Sync + 'static {
    fn head(&self, doc_id: &str) -> Result<Option<DocHead>>;
    /// The blocks of these ids that there are, deleted ones too, in any order.
    fn states(&self, doc_id: &str, ids: &[&str]) -> Result<Vec<BlockState>>;
    /// Shows a block to `read`, if there is one.
    fn block(&self, doc_id: &str, id: &str, read: &mut dyn FnMut(BlockRow<'_>)) -> Result<()>;
    /// Shows blocks to `read` one by one, in the order of `(key, id)`, byte by
    /// byte. Whether the limits left some out; those are better not loaded.
    fn scan(&self, doc_id: &str, query: &ScanQuery<'_>, read: &mut dyn FnMut(BlockRow<'_>)) -> Result<bool>;
    /// `(key, id)` of blocks that are not deleted, in the same order, and only
    /// those after the one given.
    fn places(&self, doc_id: &str, after: Option<(&str, &str)>, limit: usize) -> Result<Vec<(String, String)>>;
    fn get_push(&self, doc_id: &str, push_id: &str) -> Result<Option<PushRecord>>;
    /// All of it or nothing: check `expect_rev`, write the blocks and the push,
    /// and set the head. `false`, and nothing written, if the check fails.
    fn commit(&self, doc_id: &str, commit: &Commit<'_>) -> Result<bool>;
    /// Forget blocks deleted, and pushes made, before these times. Raises the
    /// head's horizon to the last commit forgotten.
    fn purge(&self, doc_id: &str, deleted_before: i64, pushed_before: i64) -> Result<()>;
    fn delete_document(&self, doc_id: &str) -> Result<()>;

    /// For hosts with files: the storage remembers them as well.
    fn blob_table(&self) -> Option<&dyn BlobTable> {
        None
    }
}

/// Which files there are, and where. A file is known by its owner, its name
/// and its store: the same one may be in two of them.
pub trait BlobTable: Send + Sync {
    /// Those of these names that are there, in any order. With a time, they
    /// are used then, in the same step: none is retired meanwhile. The rows are
    /// as before that.
    fn find_blobs(&self, owner: &str, names: &[String], used_at: Option<i64>) -> Result<Vec<BlobRow>>;
    /// Add a file or bring it up to date. Without a size it is only expected,
    /// which changes nothing about one that is there.
    fn put_blob(&self, owner: &str, blob: &BlobRow) -> Result<()>;
    /// Up to `limit` files last used before a time, expected and retired ones
    /// too, by name and store and only after those given.
    fn unused_blobs(&self, owner: &str, before: i64, after: (&str, &str), limit: usize) -> Result<Vec<BlobRow>>;
    /// The file is no longer there, if it was not used since `before`.
    fn retire_blob(&self, owner: &str, name: &str, store: &str, before: i64) -> Result<bool>;
    /// A retired one is deleted.
    fn forget_blob(&self, owner: &str, name: &str, store: &str) -> Result<()>;
    fn blob_owners(&self) -> Result<Vec<String>>;
    /// The stores that have files.
    fn blob_stores(&self) -> Result<Vec<String>>;
    fn documents(&self) -> Result<Vec<String>>;
}
