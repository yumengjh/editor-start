//! What the application around this decides.

use crate::library::Item;
use crate::policy::Grant;

/// Whoever has a key, as the application knows them.
pub struct Agent {
    /// Of the application's: for its records, and to keep agents apart.
    pub id: String,
    /// What people call it.
    pub name: String,
    /// What stands before the names of all documents that are the user's, with the `/`: `me/`.
    pub place: String,
    /// The keys of the content, that only the key of the agent opens: see `vault`.
    pub wrapped: Vec<u8>,
    pub grant: Grant,
}

/// What an item of the library is, in terms every application has.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Info {
    pub title: String,
    /// The folder or notebook it is in: an item as well.
    pub folder: Option<String>,
    /// Milliseconds since 1970.
    pub created: i64,
    pub updated: i64,
    pub pinned: bool,
    pub read_only: bool,
    /// Thrown away, but still there.
    pub trashed: bool,
}

/// What an item is for the tools.
#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    Document(Info),
    Folder(Info),
    /// Not for agents.
    Other,
}

/// One call, for the records of the application. Never what was in it.
pub struct Call<'a> {
    pub agent: &'a Agent,
    pub tool: &'a str,
    pub items: &'a [String],
    pub outcome: &'a str,
}

pub trait Host: Send + Sync + 'static {
    /// Asked anew for every request, with the SHA-256 of the key: what the
    /// user changes counts at once. `None`: no such key, or not any more.
    fn agent(&self, key_hash: &[u8; 32]) -> yueditor_server::Result<Option<Agent>>;

    fn kind(&self, item: &Item) -> Kind;

    fn called(&self, _call: Call<'_>) {}

    /// Milliseconds since 1970. With a clock that is before that, the end of
    /// time: at 0, every key that has expired would be good again.
    fn now(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(i64::MAX, |since| since.as_millis() as i64)
    }
}
