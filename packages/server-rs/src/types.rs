use serde::Serialize;

pub const PROTOCOL_VERSION: u32 = 1;
pub const BLOCKS_MODEL: &str = "blocks/v1";

/* ------------------------------ on the wire ------------------------------ */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub max_push_bytes: usize,
    pub max_changes_per_push: usize,
    pub max_block_bytes: usize,
    pub max_pull_limit: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct InfoResponse {
    pub protocol: u32,
    pub model: &'static str,
    pub exists: bool,
    pub limits: InfoLimits,
    pub features: Features,
    pub can: Can,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InfoLimits {
    #[serde(flatten)]
    pub blocks: Limits,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_blob_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Features {
    pub versions: bool,
    pub restore: bool,
    pub events: bool,
    /// Left out if not, as the TypeScript core does not know it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub blobs: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Can {
    pub read: bool,
    pub write: bool,
    pub create: bool,
    pub version: bool,
    pub delete_version: bool,
}

/* -------------------------------- storage -------------------------------- */

/// A block as it is read: for as long as the storage shows it, so that a large
/// one is not copied on its way. A deleted one has neither `block` nor `hash`,
/// and keeps its key.
#[derive(Debug, Clone, Copy)]
pub struct BlockRow<'a> {
    pub id: &'a str,
    /// Fractional sort key; compares byte by byte.
    pub key: &'a str,
    /// The JSON the client sent, as it was.
    pub block: Option<&'a str>,
    pub hash: Option<&'a str>,
}

/// Where a block is and which one, without its content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockState {
    pub id: String,
    pub key: String,
    /// `None` for a deleted one.
    pub hash: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DocHead {
    /// The latest commit.
    pub rev: i64,
    /// Deleted blocks up to this commit may be forgotten.
    pub horizon: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone)]
pub struct PushRecord {
    pub push_id: String,
    /// Tells a retry from an id used twice.
    pub digest: String,
    /// The JSON that was answered.
    pub response: String,
}

#[derive(Debug, Clone)]
pub struct ScanQuery<'a> {
    /// Only blocks a later commit wrote; -1 for all.
    pub since_rev: i64,
    pub up_to_rev: i64,
    /// Only blocks after this `(key, id)`.
    pub after: Option<(&'a str, &'a str)>,
    pub include_deleted: bool,
    pub limit: usize,
    /// The JSON of all blocks together, unless the first one alone is larger.
    pub max_bytes: usize,
}

#[derive(Debug, Clone)]
pub struct Commit<'a> {
    /// Write only if this is still the head's `rev`; 0 for a new document.
    pub expect_rev: i64,
    pub rev: i64,
    /// Milliseconds since 1970.
    pub now: i64,
    pub blocks: Vec<Write<'a>>,
    pub push: &'a PushRecord,
}

#[derive(Debug, Clone)]
pub struct Write<'a> {
    pub id: &'a str,
    pub key: String,
    pub content: Content<'a>,
}

#[derive(Debug, Clone, Copy)]
pub enum Content<'a> {
    Block {
        json: &'a str,
        hash: &'a str,
    },
    /// Only its place changes. The block is there: `expect_rev` says so.
    Same,
    Deleted,
}

/// A file as the storage remembers it.
#[derive(Debug, Clone)]
pub struct BlobRow {
    pub name: String,
    /// The [`id`](crate::blobs::BlobStore::id) of the store that has it.
    pub store: String,
    /// `None` until it is known to have arrived.
    pub size: Option<u64>,
    /// Milliseconds since 1970; 0 once it is being deleted.
    pub used_at: i64,
}

/* --------------------------------- host ---------------------------------- */

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Read,
    Write,
    /// The first push of a document.
    Create,
}

impl Action {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Write => "write",
            Self::Create => "create",
        }
    }
}

const DAY: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone)]
pub struct Policy {
    pub limits: Limits,
    /// How much JSON of blocks one answer brings, unless a single block is
    /// larger; clients ask for the rest. It is held in memory until it is sent.
    pub max_pull_bytes: usize,
    /// How long a deleted block is remembered, in milliseconds. A client that
    /// was away longer loads the whole document again.
    pub tombstone_ms: i64,
    /// How long a push can be retried.
    pub push_record_ms: i64,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            limits: Limits {
                max_push_bytes: 4 << 20,
                max_changes_per_push: 5000,
                max_block_bytes: 512 << 10,
                max_pull_limit: 2000,
            },
            max_pull_bytes: 4 << 20,
            tombstone_ms: 30 * DAY,
            push_record_ms: 7 * DAY,
        }
    }
}

#[derive(Debug, Clone)]
pub struct BlobPolicy {
    /// The largest file.
    pub max_blob_bytes: u64,
    /// How long a file is kept, in milliseconds, after it was last sent or
    /// asked for with `check` and while no block names it. A file always
    /// comes before the block.
    pub unused_ms: i64,
}

impl Default for BlobPolicy {
    fn default() -> Self {
        Self { max_blob_bytes: 64 << 20, unused_ms: 7 * DAY }
    }
}

pub struct CommitEvent<'a, C> {
    pub doc_id: &'a str,
    pub cursor: &'a str,
    pub block_ids: &'a [&'a str],
    pub ctx: &'a C,
}

/// What the application around the core decides.
pub trait Host: Send + Sync + 'static {
    /// Who asks; made by the host from the request.
    type Ctx: Send + Sync + 'static;

    fn authorize(&self, ctx: &Self::Ctx, doc_id: &str, action: Action) -> bool;

    fn policy(&self, _doc_id: &str) -> Policy {
        Policy::default()
    }

    /// Whose files somebody may read or write: their own, or those of a group.
    /// `None`: nobody's. Only asked for hosts with files, see
    /// [`ServerCore::with_blobs`](crate::ServerCore::with_blobs).
    fn blob_owner(&self, _ctx: &Self::Ctx, _action: Action) -> Option<String> {
        None
    }

    /// Whose files the blocks of a document name; the same as `blob_owner` for
    /// those who write in it. As long as it is `None` for any document, no
    /// file is cleaned up.
    fn document_owner(&self, _doc_id: &str) -> Option<String> {
        None
    }

    fn blob_policy(&self, _owner: &str) -> BlobPolicy {
        BlobPolicy::default()
    }

    /// After each commit that changed something.
    fn on_commit(&self, _event: CommitEvent<'_, Self::Ctx>) {}

    /// Milliseconds since 1970.
    fn now(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |since| since.as_millis() as i64)
    }
}
