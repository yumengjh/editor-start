//! What an agent may do, and with which documents.
//!
//! The application stores a [`Grant`] as JSON for every key. Reading it is
//! strict: with anything in it that is not understood, all of it is refused,
//! and the key can do nothing. When in doubt, the answer is the stricter one.
//!
//! Not here yet: an agent may be freer with an item that it made itself and
//! that nobody has touched since. [`Place`] cannot say that of an item.

use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::fmt;
use std::net::IpAddr;
use std::sync::{Mutex, PoisonError};

use serde::de::{Deserialize, Deserializer, Error as _, MapAccess, SeqAccess, Visitor};
use serde_json::{json, Map};

use crate::Json;

const MAX_JSON: usize = 64 * 1024;
const MAX_RULES: usize = 200;
/// In one list.
const MAX_IDS: usize = 1000;
const MAX_NETWORKS: usize = 64;
/// As long as the server lets an id be.
const MAX_ID: usize = 128;

/* -------------------------------- actions -------------------------------- */

/// How something an agent wants is dealt with. In order: the later, the
/// stricter, so that `max` of two is the stricter one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Decision {
    /// Done at once.
    Auto,
    /// Kept as a change that a person accepts or not.
    Review,
    /// A question to a person.
    Ask,
    /// Refused.
    No,
}

impl Decision {
    const ALL: [Self; 4] = [Self::Auto, Self::Review, Self::Ask, Self::No];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Review => "review",
            Self::Ask => "ask",
            Self::No => "no",
        }
    }
}

/// What a grant starts from; its rules change that.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Preset {
    Read,
    Ask,
    Free,
}

impl Preset {
    const ALL: [Self; 3] = [Self::Read, Self::Ask, Self::Free];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Ask => "ask",
            Self::Free => "free",
        }
    }

    /// What a new key with this preset gets among its `rules`, so that it may
    /// use what is kept for all documents; none for `read`. Keys that are there
    /// already stay without it until their user wants it.
    pub fn context_rule(self) -> Option<Json> {
        let memory = match self {
            Self::Read => return None,
            Self::Ask => "ask",
            Self::Free => "auto",
        };
        Some(json!({ "set": { "context.read": "auto", "memory.write": memory, "context.write": "review" } }))
    }
}

/// A kind of thing an agent does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// List, search, read.
    Read,
    /// The versions, and the record of who changed what.
    HistoryRead,
    FilesRead,
    /// Decided for the folder: there is no item yet.
    ItemsCreate,
    /// Pinned, read-only and the like.
    ItemsFlags,
    /// Use [`Grant::decide_move`], which looks at both ends.
    ItemsMove,
    ItemsTrash,
    /// For good.
    ItemsErase,
    /// Create, name. To delete a folder throws away what is in it: that takes
    /// `ItemsTrash` for each of these as well, and the stricter answer counts.
    FoldersManage,
    BlocksAppend,
    /// Change, delete or move blocks that are there.
    BlocksEdit,
    BlocksReplaceAll,
    FilesAdd,
    HistorySave,
    HistoryRestore,
    HistoryDelete,
    /// The instructions of the user, what is remembered of them, and skills.
    /// This and the next two are about no document: [`Grant::decide_context`].
    ContextRead,
    MemoryWrite,
    /// The instructions and skills.
    ContextWrite,
    /// The instructions are told as soon as it connects, without being asked for.
    ContextStart,
    /// One of the application, by its name: see [`OwnAction`].
    Own(&'static str),
}

/// An action that only this application has: a list of these goes to
/// [`Grant::parse_with`]. Rules can name it like any other.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OwnAction {
    /// `todos.add`
    pub name: &'static str,
    /// With the presets `read`, `ask`, `free`.
    pub defaults: [Decision; 3],
}

/// What the presets say.
///
/// What is `No` in all three opens only to a rule that names it: `*` does not,
/// see [`Grant::ruled`]. One that is added later has to be like that, as a key
/// made before must not be able to do more after an update.
#[rustfmt::skip]
const PRESETS: [(Action, &str, [Decision; 3]); 20] = {
    use Action::*;
    use Decision::{Ask, Auto, No, Review};
    [
        //                                        read  ask     free
        (Read,             "read",              [ Auto, Auto,   Auto   ]),
        (HistoryRead,      "history.read",      [ Auto, Auto,   Auto   ]),
        (FilesRead,        "files.read",        [ Auto, Auto,   Auto   ]),
        (ItemsCreate,      "items.create",      [ No,   Auto,   Auto   ]),
        (BlocksAppend,     "blocks.append",     [ No,   Review, Auto   ]),
        (BlocksEdit,       "blocks.edit",       [ No,   Review, Auto   ]),
        (FilesAdd,         "files.add",         [ No,   Review, Auto   ]),
        (BlocksReplaceAll, "blocks.replaceAll", [ No,   Review, Review ]),
        (HistoryRestore,   "history.restore",   [ No,   Review, Review ]),
        (HistorySave,      "history.save",      [ No,   Auto,   Auto   ]),
        (ItemsFlags,       "items.flags",       [ No,   Ask,    Auto   ]),
        (ItemsMove,        "items.move",        [ No,   Ask,    Auto   ]),
        (FoldersManage,    "folders.manage",    [ No,   Ask,    Auto   ]),
        (ItemsTrash,       "items.trash",       [ No,   Ask,    Ask    ]),
        (HistoryDelete,    "history.delete",    [ No,   No,     No     ]),
        (ItemsErase,       "items.erase",       [ No,   No,     No     ]),
        (ContextRead,      "context.read",      [ No,   No,     No     ]),
        (MemoryWrite,      "memory.write",      [ No,   No,     No     ]),
        (ContextWrite,     "context.write",     [ No,   No,     No     ]),
        // With `context.read` it is `Auto`, unless a rule names it.
        (ContextStart,     "context.start",     [ No,   No,     No     ]),
    ]
};

/// To ask for what is outside of `where`: see [`Grant::outside`].
const OUTSIDE: [Decision; 3] = [Decision::No, Decision::Ask, Decision::Ask];

impl Action {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Own(name) => name,
            known => PRESETS.iter().find(|row| row.0 == known).map_or("", |row| row.1),
        }
    }

    /// It is about no document: see [`Grant::decide_context`].
    pub fn is_context(self) -> bool {
        matches!(self, Self::ContextRead | Self::MemoryWrite | Self::ContextWrite | Self::ContextStart)
    }

    fn find(name: &str, own: &'static [OwnAction]) -> Option<Self> {
        let known = PRESETS.iter().find(|row| row.1 == name).map(|row| row.0);
        known.or_else(|| own.iter().find(|it| it.name == name).map(|it| Self::Own(it.name)))
    }
}

/* --------------------------------- grant --------------------------------- */

/// Where something is to be done. A folder itself is `item: None` and its id
/// as `folder`; so is the place for something new.
///
/// Without a `folder`, nobody can say which rules hold, so it gets the
/// strictest of what it would get in any folder that a rule names, or in none;
/// and `where` shows it only if it names the item. An application that keeps
/// items outside of all folders had better give that place an id of its own,
/// which rules can then name as well. A folder that is known by its id but was
/// deleted is still that folder.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Place<'a> {
    pub item: Option<&'a str>,
    /// The one it is directly in.
    pub folder: Option<&'a str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// Calls. 1–600, or else 60.
    pub per_minute: u32,
    /// Changes, asked for or done. 0–10 000, or else 200.
    pub writes_per_day: u32,
    /// Requests that wait for a person at the same time. 0–100, or else 20.
    pub pending: u32,
}

const MAX_PER_MINUTE: u32 = 600;
const MAX_WRITES_PER_DAY: u32 = 10_000;
const MAX_PENDING: u32 = 100;

impl Default for Limits {
    fn default() -> Self {
        Self { per_minute: 60, writes_per_day: 200, pending: 20 }
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
struct Places {
    folders: BTreeSet<String>,
    items: BTreeSet<String>,
}

#[derive(Debug, Clone, PartialEq)]
struct Rule {
    /// `None`: everything.
    places: Option<Places>,
    /// The action `None` is `*`.
    set: Vec<(Option<Action>, Decision)>,
    until: Option<i64>,
}

/// Read from the JSON that the application stores for a key. The default is
/// [`Grant::none`].
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Grant {
    /// `None`: this allows nothing, whatever else it says.
    preset: Option<Preset>,
    /// `None`: everything.
    shown: Option<Places>,
    rules: Vec<Rule>,
    limits: Limits,
    /// `None`: from everywhere.
    from: Option<Vec<Network>>,
    expires: Option<i64>,
    own: &'static [OwnAction],
}

impl Grant {
    /// Allows nothing: for what is stored but cannot be read any more.
    pub fn none() -> Self {
        Self::default()
    }

    /// The message says where it is wrong, and does not repeat what is there.
    pub fn parse(json: &str) -> Result<Self, String> {
        Self::parse_with(json, &[])
    }

    /// With the actions that only this application has.
    pub fn parse_with(json: &str, own: &'static [OwnAction]) -> Result<Self, String> {
        for (at, it) in own.iter().enumerate() {
            if it.name.is_empty() || it.name == "*" || Action::find(it.name, &own[..at]).is_some() {
                return Err("an action of the application has a name that is taken".into());
            }
        }
        if json.len() > MAX_JSON {
            return Err(format!("longer than {MAX_JSON} bytes"));
        }
        // `Json` keeps the last of two fields with the same name.
        serde_json::from_str::<NoTwins>(json).map_err(|cause| {
            let what = if cause.is_data() { "a field is there twice" } else { "not JSON" };
            format!("{what}, at line {}, column {}", cause.line(), cause.column())
        })?;
        let json: Json = serde_json::from_str(json).map_err(|_| "not JSON")?;

        let fields = fields(&json, "the grant", &["preset", "where", "rules", "limits", "from", "expires"])?;
        let preset = text(fields.get("preset"), "preset")?;
        let preset = Preset::ALL.into_iter().find(|it| it.as_str() == preset);
        Ok(Self {
            preset: Some(preset.ok_or("preset: must be read, ask or free")?),
            shown: fields.get("where").map(|json| places(json, "where")).transpose()?,
            rules: match fields.get("rules") {
                None => Vec::new(),
                Some(json) => each(json, "rules", MAX_RULES, |json, at| rule(json, at, own))?,
            },
            limits: fields.get("limits").map(limits).transpose()?.unwrap_or_default(),
            from: fields.get("from").map(networks).transpose()?,
            expires: fields.get("expires").map(|json| date(json, "expires")).transpose()?,
            own,
        })
    }

    /// What [`Grant::parse_with`] reads as the same grant, with the limits that
    /// hold and with rules that are over. `null` for [`Grant::none`], which
    /// cannot be read.
    pub fn to_json(&self) -> Json {
        let Some(preset) = self.preset else { return Json::Null };
        let mut json = Map::new();
        json.insert("preset".into(), preset.as_str().into());
        if let Some(shown) = &self.shown {
            json.insert("where".into(), shown.to_json());
        }
        if !self.rules.is_empty() {
            json.insert("rules".into(), self.rules.iter().map(Rule::to_json).collect());
        }
        let Limits { per_minute, writes_per_day, pending } = self.limits;
        let limits = json!({ "perMinute": per_minute, "writesPerDay": writes_per_day, "pending": pending });
        json.insert("limits".into(), limits);
        if let Some(from) = &self.from {
            json.insert("from".into(), from.iter().map(Network::to_string).collect());
        }
        if let Some(expires) = self.expires {
            json.insert("expires".into(), format_date(expires).into());
        }
        Json::Object(json)
    }

    pub fn preset(&self) -> Option<Preset> {
        self.preset
    }

    pub fn limits(&self) -> Limits {
        self.limits
    }

    /// Milliseconds since 1970.
    pub fn expires(&self) -> Option<i64> {
        self.expires
    }

    /// It is over, or never allowed anything.
    pub fn expired(&self, now: i64) -> bool {
        self.preset.is_none() || self.expires.is_some_and(|end| now >= end)
    }

    /// `now` in milliseconds since 1970, here and below.
    ///
    /// Nothing is freer than to read it: what may not be read may not be
    /// changed either, or the answer would tell that it is there.
    pub fn decide(&self, action: Action, place: &Place<'_>, now: i64) -> Decision {
        if action.is_context() {
            return self.decide_context(action, now);
        }
        if self.expired(now) || !self.shows(place) {
            return Decision::No;
        }
        self.ruled(action, place, now).max(self.ruled(Action::Read, place, now))
    }

    /// For what is about no document: `context.read`, `memory.write` and
    /// `context.write`. Only a rule without `in` that names the action says
    /// something about it; `where`, `*` and rules for some places do not.
    ///
    /// What may not be read may not be written either. And what is written into
    /// the instructions or a skill is followed by every agent from then on, so
    /// a person always sees it first, whatever a rule says.
    ///
    /// Whoever may read it is told the instructions when it connects, unless a
    /// rule says otherwise of `context.start`.
    pub fn decide_context(&self, action: Action, now: i64) -> Decision {
        let named = |action| self.everywhere(Rule::names, action, now).unwrap_or(Decision::No);
        if self.expired(now) || !action.is_context() || named(Action::ContextRead) != Decision::Auto {
            return Decision::No;
        }
        match action {
            Action::ContextWrite => named(action).max(Decision::Review),
            Action::ContextStart => self.everywhere(Rule::names, action, now).unwrap_or(Decision::Auto),
            _ => named(action),
        }
    }

    /// For one of the application's own that is about no document, such as its
    /// stickers. Only a rule without `in` that names it says something about it,
    /// and else the preset.
    pub fn decide_own(&self, action: Action, now: i64) -> Decision {
        if self.expired(now) || !matches!(action, Action::Own(_)) {
            return Decision::No;
        }
        self.everywhere(Rule::names, action, now).unwrap_or_else(|| self.preset_for(action))
    }

    /// The three about the context, by their names, to be told to the agent. `None`:
    /// it may do nothing of that.
    pub fn context(&self, now: i64) -> Option<Json> {
        let all = [Action::ContextRead, Action::MemoryWrite, Action::ContextWrite];
        let say =
            |action: Action| (action.as_str().to_owned(), Json::from(self.decide_context(action, now).as_str()));
        (self.decide_context(Action::ContextRead, now) == Decision::Auto)
            .then(|| Json::Object(all.into_iter().map(say).collect()))
    }

    /// Whether it is there at all for this agent. What it would have to ask to
    /// read is not.
    pub fn sees(&self, place: &Place<'_>, now: i64) -> bool {
        self.decide(Action::Read, place, now) == Decision::Auto
    }

    /// To move the item of `from` into the folder of `to`; an item in `to` does
    /// not matter. The stricter of the two ends. And if there is something that
    /// `to` is less strict about, then at least what `from` says about that:
    /// else an agent moves a document first, and then changes it at will.
    pub fn decide_move(&self, from: &Place<'_>, to: &Place<'_>, now: i64) -> Decision {
        // The item may be shown by itself, wherever it is; the folder is not by that.
        if !self.sees(from, now) || !self.sees(&Place { item: None, ..*to }, now) {
            return Decision::No;
        }
        let to = Place { item: from.item, ..*to };
        let ends = |action| (self.decide(action, from, now), self.decide(action, &to, now));
        let (here, there) = ends(Action::ItemsMove);
        let actions = PRESETS.iter().map(|row| row.0).chain(self.own.iter().map(|it| Action::Own(it.name)));
        actions
            .map(ends)
            .filter(|(before, after)| after < before)
            .fold(here.max(there), |strictest, (before, _)| strictest.max(before))
    }

    /// Whether there may be a place where this is not refused: for which tools
    /// to offer. That a tool is offered allows nothing.
    pub fn might(&self, action: Action, now: i64) -> bool {
        if action.is_context() {
            return self.decide_context(action, now) != Decision::No;
        }
        let refused = |says: Says, action| self.everywhere(says, action, now) == Some(Decision::No);
        if self.expired(now) || refused(Rule::says, Action::Read) || refused(Rule::says, action) {
            return false;
        }
        let says: Says = if self.defaults(action) == [Decision::No; 3] { Rule::names } else { Rule::says };
        self.preset_for(action) != Decision::No
            || self.live(now).any(|rule| says(rule, action).is_some_and(|to| to != Decision::No))
    }

    /// Whether it is bound to addresses at all.
    pub fn bound(&self) -> bool {
        self.from.is_some()
    }

    /// To ask a person for more than `where` shows. The same for everything,
    /// there or not: the answer must not tell which.
    pub fn outside(&self, now: i64) -> Decision {
        let Some(preset) = self.preset.filter(|_| !self.expired(now)) else { return Decision::No };
        match self.everywhere(Rule::says, Action::Read, now) {
            Some(Decision::No) => Decision::No,
            _ => OUTSIDE[preset as usize],
        }
    }

    /// Whether requests from this address are taken. An IPv4 address that is
    /// written as IPv6 (`::ffff:203.0.113.1`) is that IPv4 address.
    pub fn allows_from(&self, ip: IpAddr) -> bool {
        self.preset.is_some() && self.from.as_ref().is_none_or(|from| from.iter().any(|it| it.has(ip)))
    }

    fn shows(&self, place: &Place<'_>) -> bool {
        self.shown.as_ref().is_none_or(|shown| shown.has_item(place) || shown.has_folder(place))
    }

    fn live(&self, now: i64) -> impl Iterator<Item = &Rule> {
        self.rules.iter().filter(move |rule| rule.until.is_none_or(|end| now < end))
    }

    /// By the rules, and the preset below them.
    fn ruled(&self, action: Action, place: &Place<'_>, now: i64) -> Decision {
        let decision = self.ruled_by(Rule::says, action, place, now);
        if self.defaults(action) != [Decision::No; 3] {
            return decision;
        }
        // No preset allows it, so somebody has to have named it. A `*` can still
        // be stricter than the rule that did.
        decision.max(self.ruled_by(Rule::names, action, place, now))
    }

    fn ruled_by(&self, says: Says, action: Action, place: &Place<'_>, now: i64) -> Decision {
        // The whole of a level, as the rules stand in any order.
        let level = |on: fn(&Places, &Place<'_>) -> bool| {
            let rules = self.live(now).filter(|rule| rule.places.as_ref().is_some_and(|it| on(it, place)));
            rules.filter_map(|rule| says(rule, action)).max()
        };
        let everything = self.everywhere(says, action, now);
        let item = level(Places::has_item);
        let folder = match place.folder {
            Some(_) => level(Places::has_folder),
            // Any of them may be the one: see `Place`.
            None => level(|it, _| !it.folders.is_empty()),
        };
        // Of a rule, that is: what the preset refuses, a rule can allow.
        if [everything, folder, item].contains(&Some(Decision::No)) {
            return Decision::No;
        }
        let base = everything.unwrap_or_else(|| self.preset_for(action));
        let folder = folder.map(|to| if place.folder.is_none() { to.max(base) } else { to });
        item.or(folder).unwrap_or(base)
    }

    /// What the rules without `in` say.
    fn everywhere(&self, says: Says, action: Action, now: i64) -> Option<Decision> {
        self.live(now).filter(|rule| rule.places.is_none()).filter_map(|rule| says(rule, action)).max()
    }

    fn preset_for(&self, action: Action) -> Decision {
        self.preset.map_or(Decision::No, |preset| self.defaults(action)[preset as usize])
    }

    /// Of an action that this grant was not told about: `No`.
    fn defaults(&self, action: Action) -> [Decision; 3] {
        let defaults = match action {
            Action::Own(name) => self.own.iter().find(|it| it.name == name).map(|it| it.defaults),
            known => PRESETS.iter().find(|row| row.0 == known).map(|row| row.2),
        };
        defaults.unwrap_or([Decision::No; 3])
    }
}

/// [`Rule::says`] or [`Rule::names`].
type Says = fn(&Rule, Action) -> Option<Decision>;

impl Places {
    fn has_item(&self, place: &Place<'_>) -> bool {
        place.item.is_some_and(|id| self.items.contains(id))
    }

    fn has_folder(&self, place: &Place<'_>) -> bool {
        place.folder.is_some_and(|id| self.folders.contains(id))
    }

    fn to_json(&self) -> Json {
        let mut json = Map::new();
        for (name, ids) in [("folders", &self.folders), ("items", &self.items)] {
            if !ids.is_empty() {
                json.insert(name.into(), json!(ids));
            }
        }
        Json::Object(json)
    }
}

impl Rule {
    /// By name or by `*`, the stricter of the two.
    fn says(&self, action: Action) -> Option<Decision> {
        self.set.iter().filter(|(which, _)| which.is_none_or(|it| it == action)).map(|(_, to)| *to).max()
    }

    fn names(&self, action: Action) -> Option<Decision> {
        self.set.iter().find(|(which, _)| *which == Some(action)).map(|(_, to)| *to)
    }

    fn to_json(&self) -> Json {
        let mut json = Map::new();
        if let Some(places) = &self.places {
            json.insert("in".into(), places.to_json());
        }
        let name = |action: &Option<Action>| action.map_or("*", Action::as_str);
        let set: BTreeMap<_, _> = self.set.iter().map(|(action, to)| (name(action), to.as_str())).collect();
        json.insert("set".into(), json!(set));
        if let Some(until) = self.until {
            json.insert("until".into(), format_date(until).into());
        }
        Json::Object(json)
    }
}

/* -------------------------------- reading -------------------------------- */

/// Any JSON in which no object has the same field twice.
struct NoTwins;

impl<'de> Deserialize<'de> for NoTwins {
    fn deserialize<D: Deserializer<'de>>(json: D) -> Result<Self, D::Error> {
        json.deserialize_any(Self)
    }
}

impl<'de> Visitor<'de> for NoTwins {
    type Value = Self;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("JSON")
    }

    fn visit_bool<E>(self, _: bool) -> Result<Self, E> {
        Ok(self)
    }

    fn visit_i64<E>(self, _: i64) -> Result<Self, E> {
        Ok(self)
    }

    fn visit_u64<E>(self, _: u64) -> Result<Self, E> {
        Ok(self)
    }

    fn visit_f64<E>(self, _: f64) -> Result<Self, E> {
        Ok(self)
    }

    fn visit_str<E>(self, _: &str) -> Result<Self, E> {
        Ok(self)
    }

    fn visit_unit<E>(self) -> Result<Self, E> {
        Ok(self)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self, A::Error> {
        while seq.next_element::<Self>()?.is_some() {}
        Ok(self)
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self, A::Error> {
        let mut seen = BTreeSet::new();
        while let Some(name) = map.next_key::<String>()? {
            if !seen.insert(name) {
                return Err(A::Error::custom("twice"));
            }
            map.next_value::<Self>()?;
        }
        Ok(self)
    }
}

/// An object with no other fields than these. A field that is `null` is there:
/// `"where": null` must not mean the same as no `where`, which is everything.
fn fields<'a>(json: &'a Json, at: &str, known: &[&str]) -> Result<&'a Map<String, Json>, String> {
    let fields = json.as_object().ok_or_else(|| format!("{at}: must be an object"))?;
    match fields.keys().find(|name| !known.contains(&name.as_str())) {
        Some(name) => Err(format!("{at}: {} is not a field of it", named(name))),
        None => Ok(fields),
    }
}

/// A name, if it looks like one: whatever else may have ended up here does not
/// belong into a log.
fn named(name: &str) -> String {
    let plain = !name.is_empty() && name.len() <= 24 && name.bytes().all(|b| b.is_ascii_alphabetic() || b == b'.');
    if plain {
        format!("“{name}”")
    } else {
        "something".into()
    }
}

fn text<'a>(json: Option<&'a Json>, at: &str) -> Result<&'a str, String> {
    json.and_then(Json::as_str).ok_or_else(|| format!("{at}: must be a string"))
}

fn each<T>(
    json: &Json,
    at: &str,
    max: usize,
    mut read: impl FnMut(&Json, &str) -> Result<T, String>,
) -> Result<Vec<T>, String> {
    let list = json.as_array().ok_or_else(|| format!("{at}: must be a list"))?;
    if list.len() > max {
        return Err(format!("{at}: more than {max}"));
    }
    list.iter().enumerate().map(|(i, json)| read(json, &format!("{at}[{i}]"))).collect()
}

fn places(json: &Json, at: &str) -> Result<Places, String> {
    let fields = fields(json, at, &["folders", "items"])?;
    let ids = |name: &str| {
        let mut ids = BTreeSet::new();
        if let Some(json) = fields.get(name) {
            each(json, &format!("{at}.{name}"), MAX_IDS, |json, at| {
                let id = text(Some(json), at)?;
                if id.trim().is_empty() || id.encode_utf16().count() > MAX_ID {
                    return Err(format!("{at}: must have 1–{MAX_ID} characters"));
                }
                if !ids.insert(id.to_owned()) {
                    return Err(format!("{at}: is there twice"));
                }
                Ok(())
            })?;
        }
        Ok::<_, String>(ids)
    };
    Ok(Places { folders: ids("folders")?, items: ids("items")? })
}

fn rule(json: &Json, at: &str, own: &'static [OwnAction]) -> Result<Rule, String> {
    let fields = fields(json, at, &["in", "set", "until"])?;
    let within = fields.get("in").map(|json| places(json, &format!("{at}.in"))).transpose()?;
    // Holds nowhere: whoever wrote a `no` like this meant something else.
    if within.as_ref().is_some_and(|it| it.folders.is_empty() && it.items.is_empty()) {
        return Err(format!("{at}.in: names nothing"));
    }
    let at_set = format!("{at}.set");
    let set = fields.get("set").and_then(Json::as_object).ok_or_else(|| format!("{at_set}: must be an object"))?;
    if set.is_empty() {
        return Err(format!("{at_set}: says nothing"));
    }
    let set = set.iter().map(|(name, to)| {
        let action = match name.as_str() {
            "*" => None,
            name => Some(
                Action::find(name, own)
                    .ok_or_else(|| format!("{at_set}: {} is not a known action", named(name)))?,
            ),
        };
        let to = Decision::ALL.into_iter().find(|it| Some(it.as_str()) == to.as_str());
        let to = to.ok_or_else(|| {
            format!("{at_set}, {}: must be auto, review, ask or no", action.map_or("*", Action::as_str))
        })?;
        Ok((action, to))
    });
    Ok(Rule {
        places: within,
        set: set.collect::<Result<_, String>>()?,
        until: fields.get("until").map(|json| date(json, &format!("{at}.until"))).transpose()?,
    })
}

fn limits(json: &Json) -> Result<Limits, String> {
    let fields = fields(json, "limits", &["perMinute", "writesPerDay", "pending"])?;
    let number = |name: &str, or: u32, min: u32, max: u32| match fields.get(name) {
        None => Ok(or),
        Some(json) => json
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| (min..=max).contains(n))
            .ok_or_else(|| format!("limits.{name}: must be a whole number from {min} to {max}")),
    };
    let or = Limits::default();
    Ok(Limits {
        per_minute: number("perMinute", or.per_minute, 1, MAX_PER_MINUTE)?,
        writes_per_day: number("writesPerDay", or.writes_per_day, 0, MAX_WRITES_PER_DAY)?,
        pending: number("pending", or.pending, 0, MAX_PENDING)?,
    })
}

/* -------------------------------- networks ------------------------------- */

#[derive(Debug, Clone, Copy, PartialEq)]
struct Network {
    /// Never an IPv4 address written as IPv6.
    base: IpAddr,
    prefix: u8,
}

/// The first bits, and how many there are of them.
fn bits(ip: IpAddr) -> (u128, u8) {
    match ip {
        IpAddr::V4(ip) => (u128::from(u32::from(ip)) << 96, 32),
        IpAddr::V6(ip) => (u128::from(ip), 128),
    }
}

/// `prefix` is at most 128; all of 128 bits cannot be shifted out at once.
fn head(bits: u128, prefix: u8) -> u128 {
    if prefix == 0 {
        0
    } else {
        bits >> (128 - u32::from(prefix.min(128)))
    }
}

impl Network {
    /// `203.0.113.0/24`, or one address without the `/`.
    fn parse(text: &str) -> Option<Self> {
        let (address, prefix) = match text.split_once('/') {
            Some((address, prefix)) => (address, Some(prefix)),
            None => (text, None),
        };
        let written: IpAddr = address.parse().ok()?;
        let (_, longest) = bits(written);
        let mut prefix = match prefix {
            None => longest,
            Some(digits) => {
                let plain =
                    digits.bytes().all(|b| b.is_ascii_digit()) && (digits == "0" || !digits.starts_with('0'));
                digits.parse().ok().filter(|n| plain && *n <= longest)?
            }
        };
        let base = written.to_canonical();
        if base != written {
            prefix = prefix.checked_sub(96)?;
        }
        // Bits after the prefix: one of the two is a mistake.
        let (all, _) = bits(base);
        let rest = if prefix == 128 { 0 } else { all << prefix };
        (rest == 0).then_some(Self { base, prefix })
    }

    fn has(&self, ip: IpAddr) -> bool {
        let ip = ip.to_canonical();
        ip.is_ipv4() == self.base.is_ipv4()
            && head(bits(ip).0, self.prefix) == head(bits(self.base).0, self.prefix)
    }
}

impl fmt::Display for Network {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{}", self.base, self.prefix)
    }
}

fn networks(json: &Json) -> Result<Vec<Network>, String> {
    let mut seen: Vec<Network> = Vec::new();
    each(json, "from", MAX_NETWORKS, |json, at| {
        let network = Network::parse(text(Some(json), at)?)
            .ok_or_else(|| format!("{at}: must be a network such as 203.0.113.0/24"))?;
        if seen.contains(&network) {
            return Err(format!("{at}: is there twice"));
        }
        seen.push(network);
        Ok(())
    })?;
    Ok(seen)
}

/* --------------------------------- dates --------------------------------- */

const DAY: i64 = 24 * 60 * 60 * 1000;

fn date(json: &Json, at: &str) -> Result<i64, String> {
    parse_date(text(Some(json), at)?)
        .ok_or_else(|| format!("{at}: must be a date such as 2027-03-25 or 2027-03-25T18:00:00Z, in UTC"))
}

/// Milliseconds since 1970 of an RFC 3339 time in UTC (`Z` or `+00:00`). A day
/// alone is its start in UTC: something that ends on a day is over when that
/// day begins. From 1970 to 9999, and without leap seconds.
pub fn parse_date(text: &str) -> Option<i64> {
    let (day, time) = match text.split_once('T') {
        Some((day, time)) => (day, Some(time)),
        None => (text, None),
    };
    let [year, month, day] = numbers(day, '-', [4, 2, 2])?;
    if year < 1970 || !(1..=12).contains(&month) || !(1..=days_in(year, month)).contains(&day) {
        return None;
    }
    let start = days_before(year, month, day) * DAY;
    let Some(time) = time else { return Some(start) };

    let time = time.strip_suffix('Z').or_else(|| time.strip_suffix("+00:00"))?;
    let (time, fraction) = match time.split_once('.') {
        Some((time, fraction)) => (time, Some(fraction)),
        None => (time, None),
    };
    let [hour, minute, second] = numbers(time, ':', [2, 2, 2])?;
    if hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let millis = match fraction {
        None => 0,
        Some(digits) if (1..=9).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit()) => {
            // What is finer is cut off.
            digits.bytes().chain(*b"00").take(3).fold(0, |n, b| n * 10 + i64::from(b - b'0'))
        }
        Some(_) => return None,
    };
    Some(start + ((hour * 60 + minute) * 60 + second) * 1000 + millis)
}

/// Three numbers with exactly so many digits.
fn numbers(text: &str, between: char, digits: [usize; 3]) -> Option<[i64; 3]> {
    let mut parts = text.split(between);
    let mut found = [0; 3];
    for (number, digits) in found.iter_mut().zip(digits) {
        let part = parts.next().filter(|it| it.len() == digits && it.bytes().all(|b| b.is_ascii_digit()))?;
        *number = part.parse().ok()?;
    }
    parts.next().is_none().then_some(found)
}

fn is_leap(year: i64) -> bool {
    year % 4 == 0 && (year % 100 != 0 || year % 400 == 0)
}

fn days_in(year: i64, month: i64) -> i64 {
    match month {
        2 if is_leap(year) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days between 1970-01-01 and this one, which is not before it.
fn days_before(year: i64, month: i64, day: i64) -> i64 {
    let leaps = |year: i64| year / 4 - year / 100 + year / 400;
    let years = (year - 1970) * 365 + leaps(year - 1) - leaps(1969);
    years + (1..month).map(|month| days_in(year, month)).sum::<i64>() + day - 1
}

/// The other way round; what is not between 1970 and 9999 is the nearest that is.
pub fn format_date(ms: i64) -> String {
    let ms = ms.clamp(0, 253_402_300_799_999);
    let (mut days, rest) = (ms.div_euclid(DAY), ms.rem_euclid(DAY));
    let mut year = 1970;
    while days >= 365 + i64::from(is_leap(year)) {
        days -= 365 + i64::from(is_leap(year));
        year += 1;
    }
    let mut month = 1;
    while days >= days_in(year, month) {
        days -= days_in(year, month);
        month += 1;
    }
    let (seconds, millis) = (rest / 1000, rest % 1000);
    let fraction = if millis == 0 { String::new() } else { format!(".{millis:03}") };
    let (hour, minute, second) = (seconds / 3600, seconds / 60 % 60, seconds % 60);
    format!("{year:04}-{month:02}-{:02}T{hour:02}:{minute:02}:{second:02}{fraction}Z", days + 1)
}

/* --------------------------------- limiter ------------------------------- */

const MINUTE: i64 = 60 * 1000;
/// Agents with calls in the last minute. With every one at the most calls a
/// grant can have, this is about 5 MB.
const MAX_AGENTS: usize = 1024;

/// Counts the calls of each agent, for [`Limits::per_minute`]: in no 60 seconds
/// are there more. Only for agents that are known: whoever can make up names
/// could fill it, and then new ones are refused.
#[derive(Debug, Default)]
pub struct Limiter {
    /// When their calls were, the oldest first.
    calls: Mutex<HashMap<String, VecDeque<i64>>>,
}

impl Limiter {
    pub fn new() -> Self {
        Self::default()
    }

    /// How many are left, without counting one.
    pub fn left(&self, agent: &str, per_minute: u32, now: i64) -> u32 {
        let mut agents = self.calls.lock().unwrap_or_else(PoisonError::into_inner);
        let used = agents.get_mut(agent).map_or(0, |calls| {
            not_later(calls, now);
            calls.iter().filter(|at| now.saturating_sub(**at) < MINUTE).count()
        });
        per_minute.min(MAX_PER_MINUTE).saturating_sub(u32::try_from(used).unwrap_or(u32::MAX))
    }

    /// Counts a call, or says in how many seconds (1–60) to try again. One that
    /// is refused does not count.
    pub fn take(&self, agent: &str, per_minute: u32, now: i64) -> Result<(), u32> {
        let most = per_minute.min(MAX_PER_MINUTE) as usize;
        if most == 0 {
            return Err(60);
        }
        let over = |at: i64| now.saturating_sub(at) >= MINUTE;
        let mut agents = self.calls.lock().unwrap_or_else(PoisonError::into_inner);
        if !agents.contains_key(agent) && agents.len() >= MAX_AGENTS {
            agents.retain(|_, calls| {
                not_later(calls, now);
                calls.back().is_some_and(|at| !over(*at))
            });
            if agents.len() >= MAX_AGENTS {
                return Err(60);
            }
        }
        let calls = agents.entry(agent.to_owned()).or_default();
        not_later(calls, now);
        while calls.front().is_some_and(|at| over(*at)) {
            calls.pop_front();
        }
        // Fewer may be allowed now than when these were counted.
        if let Some(first) = calls.len().checked_sub(most).and_then(|i| calls.get(i)) {
            let wait = MINUTE - now.saturating_sub(*first);
            return Err(((wait + 999) / 1000).clamp(1, 60) as u32);
        }
        calls.push_back(now);
        Ok(())
    }
}

/// After the clock was set back, or an agent would wait until it is there again.
fn not_later(calls: &mut VecDeque<i64>, now: i64) {
    for at in calls {
        *at = now.min(*at);
    }
}
