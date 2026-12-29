//! What the application around this decides.

use serde_json::Map;

use crate::library::Item;
use crate::policy::Grant;
use crate::Json;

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
    /// New to-dos go into this one.
    pub inbox: bool,
    /// The user does not want its to-dos in the lists; of a folder: of all in it.
    pub no_todos: bool,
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
    /// How long it took, in milliseconds; also what it waited for others.
    pub ms: u64,
    /// What kind of thing went wrong, in words of ours; empty if nothing did.
    /// What was quoted in them is left out, so nothing of a document is in it.
    pub wrong: &'a str,
}

pub trait Host: Send + Sync + 'static {
    /// Asked anew for every request, with the SHA-256 of the key: what the
    /// user changes counts at once. `None`: no such key, or not any more.
    fn agent(&self, key_hash: &[u8; 32]) -> yueditor_server::Result<Option<Agent>>;

    fn kind(&self, item: &Item) -> Kind;

    /// The other way round, for agents that write: the type and the properties
    /// an item has once this is true of it. `was`: the item as it is; without it,
    /// the item is new. `None`: this application has nothing like that.
    fn item(&self, _kind: &Kind, _was: Option<&Item>) -> Option<(String, Map<String, Json>)> {
        None
    }

    fn called(&self, _call: Call<'_>) {}

    /// Milliseconds since 1970. With a clock that is before that, the end of
    /// time: at 0, every key that has expired would be good again.
    fn now(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(i64::MAX, |since| since.as_millis() as i64)
    }
}
