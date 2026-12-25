//! What agents want and people decide: items of a library of their own, that
//! `createLibrarySync({ name: "requests" })` syncs with the devices.
//!
//! The server writes what is wanted, a device what was decided. Neither
//! touches the fields of the other, so both can write at the same time.

use crate::library::{Item, Mark};
use crate::vault::{Place, Step};
use crate::Json;

/// The name of the library.
pub const LIBRARY: &str = "requests";
/// The type of its items.
pub const KIND: &str = "request";
/// How long one waits, in milliseconds.
pub const LASTS: i64 = 14 * 24 * 60 * 60 * 1000;

/// What a request is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum About {
    /// `changes` to the blocks of `item`, as the review shows them.
    Change,
    /// Something else is to be done: `act`.
    Act,
    /// A `question`.
    Question,
    /// Nothing is to be decided: it was done, and people can see what.
    Done,
}

impl About {
    const ALL: [(Self, &'static str); 4] =
        [(Self::Change, "change"), (Self::Act, "act"), (Self::Question, "question"), (Self::Done, "done")];

    pub fn as_str(self) -> &'static str {
        Self::ALL.iter().find(|it| it.0 == self).map_or("", |it| it.1)
    }
}

/// How it stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Pending,
    /// Of some changes; the others still wait.
    Partly,
    /// All of it; with changes, each may be decided another way.
    Decided,
    Withdrawn,
    Expired,
    /// Nobody had to be asked.
    Done,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Partly => "partly_decided",
            Self::Decided => "decided",
            Self::Withdrawn => "withdrawn",
            Self::Expired => "expired",
            Self::Done => "done",
        }
    }

    pub fn waits(self) -> bool {
        matches!(self, Self::Pending | Self::Partly)
    }
}

/// One request, as it is stored.
#[derive(Debug, Clone, PartialEq)]
pub struct Request {
    pub item: Item,
    /// The files in its blocks, that are left out of them.
    pub marks: Vec<Mark>,
}

impl Request {
    /// `None`: not one this version knows.
    pub fn of(item: &Item, marks: &[Mark]) -> Option<Self> {
        (item.kind == KIND).then(|| Self {
            marks: marks.iter().filter(|mark| mark.block == item.id).cloned().collect(),
            item: item.clone(),
        })
    }

    pub fn new(id: String, about: About, agent: (&str, &str), why: &str, now: i64) -> Self {
        let props = [
            ("about", about.as_str().into()),
            ("agent", agent.0.into()),
            ("by", agent.1.into()),
            ("why", why.into()),
            ("createdAt", Json::from(now)),
        ];
        let props = props.into_iter().map(|(name, value)| (name.to_owned(), value)).collect();
        Self { item: Item { id, kind: KIND.into(), props, doc: None }, marks: Vec::new() }
    }

    pub fn with(mut self, name: &str, value: impl Into<Json>) -> Self {
        self.item.props.insert(name.into(), value.into());
        self
    }

    /// With changes, and the files that are left out in them: which change,
    /// which side, and the way from the block.
    pub fn with_changes(mut self, changes: Vec<Json>, marks: Vec<(usize, &'static str, Place)>) -> Self {
        let id = self.item.id.clone();
        let mark = |(at, side, (path, file)): (usize, &str, Place)| {
            let start = ["props", "item", "changes"].map(|name| Step::Field(name.into()));
            let to = [Step::At(at), Step::Field(side.into())];
            Mark { block: id.clone(), path: start.into_iter().chain(to).chain(path).collect(), file }
        };
        self.marks = marks.into_iter().map(mark).collect();
        self.with("changes", changes)
    }

    pub fn id(&self) -> &str {
        &self.item.id
    }

    fn text(&self, name: &str) -> &str {
        self.item.props.get(name).and_then(Json::as_str).unwrap_or_default()
    }

    fn time(&self, name: &str) -> i64 {
        self.item.props.get(name).and_then(Json::as_f64).unwrap_or_default() as i64
    }

    pub fn about(&self) -> Option<About> {
        About::ALL.iter().find(|it| it.1 == self.text("about")).map(|it| it.0)
    }

    pub fn agent(&self) -> &str {
        self.text("agent")
    }

    pub fn why(&self) -> &str {
        self.text("why")
    }

    /// The document it is about.
    pub fn document(&self) -> Option<&str> {
        Some(self.text("item")).filter(|id| !id.is_empty())
    }

    pub fn created(&self) -> i64 {
        self.time("createdAt")
    }

    /// When a person last decided something in it, or answered.
    pub fn decided(&self) -> Option<i64> {
        Some(self.time("decidedAt")).filter(|at| *at > 0)
    }

    pub fn field(&self, name: &str) -> &Json {
        self.item.props.get(name).unwrap_or(&Json::Null)
    }

    pub fn changes(&self) -> &[Json] {
        self.field("changes").as_array().map_or(&[], Vec::as_slice)
    }

    /// What was decided about a change, or null.
    pub fn decision(&self, change: &Json) -> &Json {
        let id = change["id"].as_str().unwrap_or_default();
        self.field("decisions").get(id).unwrap_or(&Json::Null)
    }

    pub fn status(&self, now: i64) -> Status {
        if self.about() == Some(About::Done) {
            return Status::Done;
        }
        if self.time("withdrawnAt") > 0 {
            return Status::Withdrawn;
        }
        // Those of something else to be done only show what it is.
        let changes = if self.about() == Some(About::Change) { self.changes() } else { &[] };
        let left = changes.iter().filter(|it| self.decision(it).is_null()).count();
        let whole = if changes.is_empty() { self.field("answer").is_object() } else { left == 0 };
        if whole {
            return Status::Decided;
        }
        if now >= self.created().saturating_add(LASTS) {
            return Status::Expired;
        }
        if left < changes.len() {
            Status::Partly
        } else {
            Status::Pending
        }
    }

    /// The files left out in one side of a change, with the way from the block.
    pub fn files(&self, change: usize, side: &str) -> impl Iterator<Item = Place> + '_ {
        let side = Step::Field(side.to_owned());
        self.marks.iter().filter_map(move |mark| match mark.path.as_slice() {
            [_, _, changes, Step::At(at), its, rest @ ..]
                if changes.is("changes") && *at == change && *its == side =>
            {
                Some((rest.to_vec(), mark.file.clone()))
            }
            _ => None,
        })
    }

    /// Takes changes out that something else is asked for instead.
    pub fn without(&self, gone: &dyn Fn(&Json) -> bool, now: i64) -> Self {
        let mut changes = Vec::new();
        let mut marks = Vec::new();
        for (at, change) in self.changes().iter().enumerate() {
            if gone(change) {
                continue;
            }
            for side in ["before", "after"] {
                marks.extend(self.files(at, side).map(|place| (changes.len(), side, place)));
            }
            changes.push(change.clone());
        }
        let left = changes.iter().any(|change| self.decision(change).is_null());
        let request = Self { item: self.item.clone(), marks: Vec::new() }.with_changes(changes, marks);
        if left {
            request
        } else {
            request.with("withdrawnAt", now)
        }
    }
}

/// The id of the block a change is about.
pub fn block_of(change: &Json) -> &str {
    ["before", "after"].iter().find_map(|side| change[side]["id"].as_str()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn request() -> Request {
        let change = |id: &str, block: &str| json!({ "id": id, "group": id, "after": { "id": block, "type": "image", "props": { "src": "f" } }, "place": [null] });
        let src = || vec![Step::Field("props".into()), Step::Field("src".into())];
        Request::new("r".into(), About::Change, ("a", "Claude"), "why", 1000).with("item", "n").with_changes(
            vec![change("c1", "x"), change("c2", "y")],
            vec![(0, "after", (src(), "one".into())), (1, "after", (src(), "two".into()))],
        )
    }

    #[test]
    fn how_it_stands() {
        let request = request();
        assert_eq!(request.status(1000), Status::Pending);
        assert_eq!(request.status(1000 + LASTS), Status::Expired);
        let one = request.clone().with("decisions", json!({ "c1": { "accepted": true } }));
        assert_eq!(one.status(1000), Status::Partly);
        let both =
            request.clone().with("decisions", json!({ "c1": { "accepted": true }, "c2": { "accepted": false } }));
        assert_eq!(both.status(1000 + LASTS), Status::Decided);
        assert_eq!(request.with("withdrawnAt", 5).status(1000), Status::Withdrawn);
        let question = Request::new("q".into(), About::Question, ("a", "A"), "", 1000);
        assert_eq!(question.status(1000), Status::Pending);
        assert_eq!(question.with("answer", json!({ "text": "ok" })).status(1000), Status::Decided);
        assert_eq!(Request::new("d".into(), About::Done, ("a", "A"), "", 1).status(i64::MAX), Status::Done);
    }

    #[test]
    fn without_some_the_files_of_the_others_stay() {
        let less = request().without(&|change| change["id"] == "c1", 2000);
        assert_eq!(less.changes().len(), 1);
        assert_eq!(less.files(0, "after").map(|(_, file)| file).collect::<Vec<_>>(), ["two"]);
        assert_eq!(less.status(2000), Status::Pending);
        assert_eq!(request().without(&|_| true, 2000).status(2000), Status::Withdrawn);
    }
}
