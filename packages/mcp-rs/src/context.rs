//! What is kept for all documents: the instructions of the user, what is
//! remembered of them, and skills. These are items of a library of their own,
//! that `createLibrarySync({ name: "agent" })` syncs with the devices; the
//! assistant in the editor uses the same.
//!
//! An agent writes memories, as far as its key goes. What it wants to have
//! changed in the instructions or in a skill is only ever a suggestion: a
//! device shows it, and does it once the user agrees.

use std::collections::HashSet;
use std::sync::Arc;

use serde_json::{json, Map};

use crate::change::BUSY;
use crate::http::Package;
use crate::library::{Index, Item};
use crate::policy::{format_date, parse_date, Action, Decision};
use crate::tools::limit;
use crate::view::{said, Told, View};
use crate::write::{new_id, NewItem};
use crate::Json;

/// The name of the library.
pub const LIBRARY: &str = "agent";

/// Every device writes into it, and what is done there is small.
const TRIES: usize = 8;
const DAY: i64 = 24 * 60 * 60 * 1000;
/// Bytes of a skill, with its files, as JSON.
const MOST_SKILL: usize = 400_000;
/// Files of a skill that clients have to take, SKILL.md among them.
const MOST_FILES: usize = 512;
/// The first one is that of a memory that does not say.
const KINDS: [&str; 4] = ["user", "preference", "project", "reference"];

const OFF: &str = "The user has turned memory off: nothing is remembered or told of it. Do not ask for it.";
const FULL: &str =
    "The memory is full. Use `replaces` for one that matters less, or tell the user to remove some in the application.";
const SECRET: &str =
    "This looks like a password or a key. Those are never remembered: leave it out, and do not try to write it in another way.";
/// Characters of the instructions that are told to one that connects: enough for
/// most, and not so much that every conversation begins with a book. Clients may
/// keep less without a word, Claude Code 2048 with all that is said before: so
/// where the rest is stands first.
const MOST_BEGUN: usize = 8000;
const BEGUN: &str = "The user has written down how they want things done, for all their work. Keep to it, unless they now say something else. If it is cut off below, `get_context` has all of it.";
const REST_BEGUN: &str = "\n[cut off here]";
const SECRET_SAID: &str = "This looks like it has a password or a key in it. Say it without.";
const NO_FEEDBACK: &str = "Nobody wants to hear this at the moment. Do not try again, and go on with your work.";
const NO_MEMORY: &str = "There is no such memory";

/* --------------------------------- records ------------------------------- */

/// The whole library. Whatever in it is of another version, or broken, is as
/// if it were not there.
struct Records(Arc<Index>);

impl Records {
    /// Those of a kind: their ids, and what they say.
    fn of<'a>(&'a self, kind: &'a str) -> impl Iterator<Item = (&'a str, &'a Json)> + 'a {
        self.0.items.iter().filter(move |item| item.kind == kind).filter_map(move |item| {
            let id = item.id.strip_prefix(kind)?.strip_prefix(':')?;
            Some((id, item.props.get("value")?))
        })
    }

    fn value<'a>(&'a self, kind: &'a str, id: &str) -> Option<&'a Json> {
        self.of(kind).find(|(its, _)| *its == id).map(|(_, value)| value)
    }

    fn instructions(&self) -> &str {
        self.value("guide", "agents").and_then(Json::as_str).unwrap_or_default()
    }

    fn remembers(&self) -> bool {
        self.value("options", "options").is_none_or(|options| options["remembers"] != false)
    }

    /// Whether the developer wants to hear how agents get on with the tools.
    fn wants_feedback(&self) -> bool {
        self.value("options", "options").is_none_or(|options| options["feedback"] != false)
    }

    /// Where the user is, as the device said that was used last.
    fn clock(&self) -> Option<Clock> {
        self.value("clock", "clock").and_then(Clock::of)
    }

    fn memories(&self) -> impl Iterator<Item = Memory> + '_ {
        self.of("memory").filter_map(|(id, value)| Memory::of(id, value))
    }

    /// By their names.
    fn skills(&self) -> Vec<Skill> {
        let mut skills: Vec<Skill> = self.of("skill").filter_map(|(id, value)| Skill::of(id, value)).collect();
        skills.sort_by(|a, b| a.name.cmp(&b.name));
        skills
    }

    /// What this agent suggested and nobody has decided about.
    fn suggestions<'a>(&'a self, agent: &'a str) -> impl Iterator<Item = (&'a str, &'a Json)> + 'a {
        self.of("suggestion").filter(move |(_, value)| {
            value["by"]["id"] == agent && matches!(value["what"].as_str(), Some("instructions" | "skill"))
        })
    }

    /// One with another value, or a new one. Its time is later than before for
    /// every device, whatever the clock here says.
    fn item(&self, kind: &str, id: &str, value: Json, now: i64) -> Item {
        let id = format!("{kind}:{id}");
        let was = self.0.items.iter().find(|item| item.id == id);
        let mut props = was.map(|item| item.props.clone()).unwrap_or_default();
        let before = props.get("updatedAt").and_then(Json::as_f64).unwrap_or_default() as i64;
        props.insert("value".into(), value);
        props.insert("updatedAt".into(), now.max(before.saturating_add(1)).into());
        Item { id, kind: kind.into(), props, doc: None }
    }
}

/* ----------------------------------- time -------------------------------- */

const MINUTE: i64 = 60 * 1000;
/// Of a day, and more than any place on earth is from UTC.
const FARTHEST: i64 = 15 * 60;
const DAYS: [&str; 7] = ["Thursday", "Friday", "Saturday", "Sunday", "Monday", "Tuesday", "Wednesday"];

/// The time where the user is. There are no time zones in here: a device says
/// how far it is from UTC, and when that changes next.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Clock {
    /// `Asia/Shanghai`
    zone: String,
    /// Minutes to add to UTC.
    offset: i64,
    /// From this time on it is that many.
    next: Option<(i64, i64)>,
}

impl Clock {
    fn of(value: &Json) -> Option<Self> {
        let minutes = |value: &Json| value.as_i64().filter(|it| it.abs() <= FARTHEST);
        let zone = value["zone"].as_str().filter(|zone| (1..=64).contains(&zone.len()))?;
        let next = &value["next"];
        Some(Self {
            zone: zone.into(),
            offset: minutes(&value["offset"])?,
            next: next["at"].as_i64().zip(minutes(&next["offset"])),
        })
    }

    fn offset(&self, now: i64) -> i64 {
        self.next.filter(|(at, _)| now >= *at).map_or(self.offset, |(_, offset)| offset)
    }

    /// `2026-12-29T16:40:12+08:00`
    fn local(&self, now: i64) -> String {
        let offset = self.offset(now);
        let time: String = format_date(now + offset * MINUTE).chars().take(19).collect();
        let (sign, away) = (if offset < 0 { '-' } else { '+' }, offset.abs());
        format!("{time}{sign}{:02}:{:02}", away / 60, away % 60)
    }
}

/// What an agent is told of the time.
fn time(clock: Option<&Clock>, now: i64) -> Json {
    let day = |ms: i64| DAYS[usize::try_from(ms.div_euclid(DAY).rem_euclid(7)).unwrap_or(0)];
    match clock {
        Some(clock) => json!({
            "now": clock.local(now),
            "weekday": day(now + clock.offset(now) * MINUTE),
            "zone": clock.zone,
        }),
        None => json!({ "now": format_date(now), "weekday": day(now), "zone": null }),
    }
}

/* --------------------------------- memories ------------------------------ */

#[derive(Debug, Clone, PartialEq, Eq)]
enum By {
    /// The one in the editor.
    Assistant,
    User,
    /// Its id.
    Agent(String),
}

/// One thing that is remembered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Memory {
    pub id: String,
    pub text: String,
    pub kind: &'static str,
    /// The only document it is for.
    pub doc: Option<String>,
    /// The user has not agreed to it yet.
    pub waits: bool,
    /// What the user said, that it is from.
    words: String,
    since: i64,
    used: i64,
    until: Option<String>,
    by: By,
}

impl Memory {
    fn of(id: &str, value: &Json) -> Option<Self> {
        let text = value["text"].as_str().filter(|text| !text.trim().is_empty())?;
        let doc = match &value["doc"] {
            Json::Null => None,
            Json::String(doc) => Some(doc.clone()),
            // For one document, and nobody can say for which.
            _ => return None,
        };
        let time = |name: &str| value[name].as_f64().unwrap_or_default() as i64;
        Some(Self {
            id: id.into(),
            text: text.into(),
            kind: KINDS.into_iter().find(|kind| value["kind"] == *kind).unwrap_or(KINDS[0]),
            doc,
            // In doubt it does, and the user wrote it: nobody touches it then.
            waits: !matches!(value["waits"], Json::Null | Json::Bool(false)),
            words: value["words"].as_str().unwrap_or_default().into(),
            since: time("since"),
            used: time("used"),
            until: value["until"].as_str().map(String::from),
            by: match &value["by"] {
                Json::Null => By::Assistant,
                by => by["id"].as_str().map_or(By::User, |id| By::Agent(id.into())),
            },
        })
    }

    fn newest(&self) -> i64 {
        self.since.max(self.used)
    }

    fn is_over(&self, now: i64) -> bool {
        self.until.as_deref().and_then(parse_date).is_some_and(|day| is_over(day, now))
    }

    /// Whether this is in it, in small letters.
    pub fn has(&self, word: &str) -> bool {
        self.text.to_lowercase().contains(word) || self.words.to_lowercase().contains(word)
    }

    /// For the agent. Other agents are not named.
    pub fn told(&self) -> Json {
        let since: String = format_date(self.since).chars().take(10).collect();
        let mut said = json!({ "id": self.id, "text": self.text, "kind": self.kind, "since": since });
        if let Some(until) = &self.until {
            said["until"] = until.as_str().into();
        }
        if let Some(doc) = &self.doc {
            said["document"] = doc.as_str().into();
        }
        if self.by == By::User {
            said["by"] = "the user".into();
        }
        if self.waits {
            said["waits"] = true.into();
        }
        said
    }
}

/// The last day it holds is over everywhere on earth. Which day the user has is
/// not known here, so it holds one more in UTC.
fn is_over(day: i64, now: i64) -> bool {
    now >= day.saturating_add(2 * DAY)
}

/// Something to be remembered.
pub struct NewMemory<'a> {
    pub text: &'a str,
    pub kind: &'a str,
    pub words: Option<&'a str>,
    pub until: Option<&'a str>,
    /// The id of the one it takes the place of.
    pub replaces: Option<&'a str>,
    pub document: Option<&'a str>,
}

/// What came of it.
pub struct Remembered {
    pub id: String,
    /// The user has to agree first.
    pub waits: bool,
    /// It was there before, and nothing was written.
    pub already: bool,
}

/* ---------------------------------- skills ------------------------------- */

/// A package in the format of <https://agentskills.io/specification>.
#[derive(Debug, Clone, PartialEq)]
pub struct Skill {
    pub name: String,
    pub description: String,
    /// Of SKILL.md, below its fields.
    pub body: String,
    /// Paths and texts of the others.
    pub files: Vec<(String, String)>,
    /// A model may take it by itself.
    pub auto: bool,
    /// The other fields: words, or one more level of them.
    more: Map<String, Json>,
}

impl Skill {
    fn of(id: &str, value: &Json) -> Option<Self> {
        let word = |name: &str| value[name].as_str().filter(|text| !text.trim().is_empty());
        let file = |file: &Json| Some((file["path"].as_str()?.to_owned(), file["text"].as_str()?.to_owned()));
        let name = word("name").filter(|name| *name == id && is_name(name))?;
        let mut more = Map::new();
        for (field, of) in
            [("license", "license"), ("compatibility", "compatibility"), ("allowed-tools", "allowedTools")]
        {
            more.extend(word(of).map(|text| (field.to_owned(), text.into())));
        }
        let mut metadata = value["metadata"].as_object().cloned().unwrap_or_default();
        metadata.retain(|_, value| value.is_string());
        if !metadata.is_empty() {
            more.insert("metadata".into(), metadata.into());
        }
        Some(Self {
            name: name.into(),
            description: word("description")?.into(),
            body: value["body"].as_str()?.into(),
            files: value["files"].as_array()?.iter().map(file).collect::<Option<_>>()?,
            auto: value["auto"] == true,
            more,
        })
    }

    /// SKILL.md, as it is outside of here.
    fn markdown(&self) -> String {
        let mut head = format!("name: {}\ndescription: {}\n", quoted(&self.name), quoted(&self.description));
        for (name, value) in &self.more {
            match value {
                Json::String(text) => head += &format!("{name}: {}\n", quoted(text)),
                Json::Object(fields) => {
                    head += &format!("{name}:\n");
                    for (name, value) in fields {
                        head += &format!("  {}: {}\n", quoted(name), quoted(value.as_str().unwrap_or_default()));
                    }
                }
                _ => {}
            }
        }
        format!("---\n{head}---\n\n{}\n", self.body)
    }

    /// For clients that read skills as resources. `None`: it is more than they
    /// have to take.
    fn package(&self) -> Option<Package> {
        let mut files = vec![("SKILL.md".to_owned(), self.markdown())];
        for (path, text) in &self.files {
            let inside = path.split('/').all(|part| !matches!(part, "" | "." | ".."));
            if inside && !files.iter().any(|(other, _)| other == path) {
                files.push((path.clone(), text.clone()));
            }
        }
        (files.len() <= MOST_FILES).then(|| Package {
            name: self.name.clone(),
            description: self.description.clone(),
            more: self.more.clone(),
            files,
        })
    }
}

/// Small letters and digits, with single hyphens between them.
fn is_name(name: &str) -> bool {
    let part = |part: &str| {
        !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
    };
    name.len() <= 64 && name.split('-').all(part)
}

/// A string of YAML, on one line, that stays a string: `true` and `1.0` too.
fn quoted(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' | '\\' => out.extend(['\\', c]),
            '\n' => out += "\\n",
            // What YAML takes for the end of a line, or not at all.
            c if c.is_control() || matches!(c, '\u{2028}' | '\u{2029}' | '\u{feff}' | '\u{fffe}' | '\u{ffff}') => {
                out += &format!("\\u{:04X}", u32::from(c));
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/* ------------------------------ what is allowed -------------------------- */

/// How keys of well-known services begin, and how long they are at least.
const KEYS: [(&str, usize); 18] = [
    ("sk-", 20),
    ("sk_", 20),
    ("rk_", 20),
    ("pk_", 20),
    ("ghp_", 24),
    ("gho_", 24),
    ("ghu_", 24),
    ("ghs_", 24),
    ("ghr_", 24),
    ("github_pat_", 30),
    ("glpat-", 20),
    ("xoxb-", 15),
    ("xoxp-", 15),
    ("AIza", 34),
    // The first part of a JSON Web Token.
    ("eyJ", 20),
    // Of this server.
    ("ym_", 20),
    ("yc_", 20),
    ("npm_", 30),
];
const LABELS: [&str; 15] = [
    "password",
    "passwd",
    "passcode",
    "pwd",
    "token",
    "api key",
    "api_key",
    "api-key",
    "apikey",
    "secret",
    "密码",
    "口令",
    "密钥",
    "令牌",
    "验证码",
];

/// Whether there is a password or a key in it, by how they look. Rather one
/// too few than something that is none.
fn has_secret(text: &str) -> bool {
    let is_key = |word: &str| {
        let digits = word.bytes().any(|byte| byte.is_ascii_digit());
        let known = KEYS.iter().any(|(start, least)| word.len() >= *least && word.starts_with(start));
        let amazon = word.len() == 20
            && (word.starts_with("AKIA") || word.starts_with("ASIA"))
            && word.bytes().all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit());
        (known && digits) || amazon
    };
    let private = |rest: &str| {
        let head: String = rest.chars().take_while(|c| c.is_ascii_uppercase() || *c == ' ').collect();
        head.contains("KEY")
    };
    let small = text.to_lowercase();
    let labelled = |label: &str| small.match_indices(label).any(|(at, _)| is_given(&small[at + label.len()..]));
    text.split("-----BEGIN ").skip(1).any(private)
        || text.split(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))).any(is_key)
        || LABELS.into_iter().any(labelled)
}

/// `: hunter2`, after what it is.
fn is_given(rest: &str) -> bool {
    let rest = rest.trim_start();
    let after = [":", "：", "=", "is ", "是", "为"].into_iter().find_map(|sign| rest.strip_prefix(sign));
    let Some(after) = after else { return false };
    let value: String = after.trim_start().chars().take_while(char::is_ascii_graphic).collect();
    // `password: ask Anna` is none.
    value.len() >= 4 && value.bytes().any(|byte| byte.is_ascii_digit() || b"!@#$%^&*".contains(&byte))
}

/// As JavaScript counts: devices have the same limits.
fn too_long(text: &str, name: &str) -> bool {
    text.encode_utf16().count() > limit(name)
}

/// The instructions with this change, the same way as a device makes it.
fn changed(now: &str, old: Option<&str>, new: &str) -> Told<String> {
    let next = match old.filter(|old| !old.is_empty()) {
        Some(old) => {
            let at = now.find(old).ok_or(
                "The words in `old` are not in the instructions like that. `get_context` has them as they are now: copy them exactly.",
            )?;
            // From the next letter on, as the two may overlap.
            let beside = at + old.chars().next().map_or(0, char::len_utf8);
            if now[beside..].contains(old) {
                return Err(
                    "The words in `old` are there more than once. Give more of what stands around them.".into()
                );
            }
            format!("{}{new}{}", &now[..at], &now[at + old.len()..])
        }
        None => {
            let parts = [now.trim_end(), new.trim()];
            parts.into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join("\n")
        }
    };
    if too_long(&next, "instructions") {
        return Err(format!(
            "The instructions would be longer than {} characters. Say it shorter, or take the place of something with `old`.",
            limit("instructions")
        ));
    }
    if next == now {
        return Err("This changes nothing.".into());
    }
    Ok(next)
}

/* ----------------------------------- view -------------------------------- */

impl View<'_> {
    fn records(&self) -> Told<Records> {
        self.reader.context().map(Records)
    }

    /// How this is dealt with; fails when it is refused.
    fn in_context(&self, action: Action) -> Told<Decision> {
        match self.agent.grant.decide_context(action, self.now) {
            Decision::No => Err(format!("This key may not do that (`{}`).", action.as_str())),
            decision => Ok(decision),
        }
    }

    /// What may be read.
    fn readable(&self) -> Told<Records> {
        self.in_context(Action::ContextRead)?;
        self.records()
    }

    /// Writes one record, and removes others by the ids of their items.
    /// `false`: a device was first.
    fn put_record(&self, records: &Records, new: Option<&Item>, gone: &[String]) -> Told<bool> {
        let new: Vec<_> = new.into_iter().map(|item| NewItem { item, cursor: None, marks: &[] }).collect();
        Ok(self.writer(Some(LIBRARY), |writer| writer.exchange(&records.0, &new, gone))?.is_some())
    }

    /// How much of what this agent wrote here waits for the user.
    pub(crate) fn waiting_in_context(&self) -> usize {
        // That this cannot be opened is no reason to refuse something else.
        self.records().map_or(0, |records| {
            let own = |it: &Memory| it.waits && self.is_by_agent(it);
            records.memories().filter(own).count() + records.suggestions(&self.agent.id).count()
        })
    }

    fn is_by_agent(&self, memory: &Memory) -> bool {
        matches!(&memory.by, By::Agent(id) if *id == self.agent.id)
    }

    /* --------------------------------- reading ---------------------------- */

    pub fn instructions(&self) -> Told<String> {
        Ok(self.readable()?.instructions().to_owned())
    }

    /// The instructions for one that connects, if it is to hear them right away.
    pub(crate) fn begins(&self) -> Told<Option<String>> {
        if self.agent.grant.decide_context(Action::ContextStart, self.now) != Decision::Auto {
            return Ok(None);
        }
        let all = self.instructions()?;
        let all = all.trim();
        if all.is_empty() {
            return Ok(None);
        }
        let told: String = all.chars().take(MOST_BEGUN).collect();
        let more = if told.len() < all.len() { REST_BEGUN } else { "" };
        Ok(Some(format!("{BEGUN}\n<instructions>\n{told}{more}\n</instructions>")))
    }

    /// The time where the user is, or in UTC as long as nobody has said where.
    /// That is in the library, but no secret from an agent that may do anything.
    pub fn time(&self) -> Told<Json> {
        Ok(time(self.records()?.clock().as_ref(), self.now))
    }

    /// The day it is for the user. Not worth failing for.
    /// `false`: nobody knows where that is, and it is the one in UTC.
    pub(crate) fn today(&self) -> (String, bool) {
        let clock = self.records().ok().and_then(|records| records.clock());
        let now = clock.as_ref().map_or_else(|| format_date(self.now), |clock| clock.local(self.now));
        (now.chars().take(10).collect(), clock.is_some())
    }

    /// What matters most of all that is remembered, as a device wrote it.
    pub fn summary(&self) -> Told<String> {
        let records = self.readable()?;
        Ok(records.value("summary", "memory").and_then(Json::as_str).unwrap_or_default().to_owned())
    }

    /// Whether the user wants anything to be remembered.
    pub fn remembers(&self) -> Told<bool> {
        Ok(self.readable()?.remembers())
    }

    /// Those that this agent may know of, the newest first. The others are as
    /// if they were not there.
    pub fn memories(&self) -> Told<Vec<Memory>> {
        self.memories_in(&self.readable()?)
    }

    fn memories_in(&self, records: &Records) -> Told<Vec<Memory>> {
        if !records.remembers() {
            return Err(OFF.into());
        }
        let holds = |it: &Memory| !it.is_over(self.now) && (!it.waits || self.is_by_agent(it));
        let mut found: Vec<Memory> = records.memories().filter(holds).collect();
        if found.iter().any(|it| it.doc.is_some()) {
            let shown: HashSet<String> = self.documents()?.into_iter().map(|doc| doc.item.id).collect();
            found.retain(|it| it.doc.as_ref().is_none_or(|doc| shown.contains(doc)));
        }
        found.sort_by(|a, b| (b.newest(), &a.id).cmp(&(a.newest(), &b.id)));
        Ok(found)
    }

    pub fn skills(&self) -> Told<Vec<Skill>> {
        Ok(self.readable()?.skills())
    }

    pub fn skill(&self, name: &str) -> Told<Skill> {
        let mut skills = self.skills()?;
        if let Some(at) = skills.iter().position(|it| it.name == name.trim()) {
            return Ok(skills.swap_remove(at));
        }
        let names: Vec<&str> = skills.iter().filter(|it| it.auto).map(|it| it.name.as_str()).collect();
        Err(match names.as_slice() {
            [] => "There is no such skill, and no other one.".into(),
            names => format!("There is no such skill. There are: {}.", names.join(", ")),
        })
    }

    /// Those that a model may take by itself, as files.
    pub(crate) fn packages(&self) -> Told<Vec<Package>> {
        Ok(self.skills()?.iter().filter(|it| it.auto).filter_map(Skill::package).collect())
    }

    /// What this agent suggested and still waits, the oldest first.
    pub fn suggested(&self) -> Told<Vec<Json>> {
        let records = self.readable()?;
        let mut own: Vec<&Json> = records.suggestions(&self.agent.id).map(|(_, value)| value).collect();
        own.sort_by_key(|value| value["at"].as_f64().unwrap_or_default() as i64);
        let told = |value: &Json| {
            let mut said = json!({ "what": value["what"], "why": value["why"] });
            for name in ["old", "new", "name", "description"] {
                if let Some(text) = value[name].as_str() {
                    said[name] = text.chars().take(300).collect::<String>().into();
                }
            }
            said
        };
        Ok(own.into_iter().map(told).collect())
    }

    /* --------------------------------- writing ---------------------------- */

    /// Remembers it, or keeps it until the user agrees.
    ///
    /// Only what this agent may change by itself is changed in its place.
    /// Everything else stays as it is, and the new one says what it replaces.
    pub fn remember(&self, new: &NewMemory<'_>) -> Told<Remembered> {
        let decision = self.in_context(Action::MemoryWrite)?;
        let text = new.text.trim();
        if text.is_empty() {
            return Err("`text` is empty.".into());
        }
        if too_long(text, "memory") {
            return Err(format!("`text` can have {} characters at most: one sentence.", limit("memory")));
        }
        if has_secret(text) || new.words.is_some_and(has_secret) {
            return Err(SECRET.into());
        }
        if let Some(until) = new.until {
            let day = parse_date(until).filter(|_| until.len() == 10);
            if is_over(day.ok_or("`until` has to be a day like 2027-01-04.")?, self.now) {
                return Err("The day in `until` is over already: this does not have to be remembered.".into());
            }
        }
        if let Some(id) = new.document {
            self.document(id)?;
        }
        let id = new_id().map_err(|error| said(&error))?;
        let mut counted = false;
        for _ in 0..TRIES {
            self.go_on()?;
            let records = self.records()?;
            let known = self.memories_in(&records)?;
            let old = match new.replaces {
                Some(id) => Some(known.iter().find(|it| it.id == id).ok_or_else(|| format!("{NO_MEMORY}."))?),
                None => None,
            };
            // It does not become one for all documents by being corrected.
            let doc = new.document.or(old.and_then(|it| it.doc.as_deref()));
            let same = |it: &&Memory| it.text == text && it.doc.as_deref() == doc;
            if let Some(there) = known.iter().filter(|it| Some(it.id.as_str()) != new.replaces).find(same) {
                return Ok(Remembered { id: there.id.clone(), waits: there.waits, already: true });
            }

            // One that waits and is told of is this agent's own.
            let here = old.filter(|it| it.waits || (decision == Decision::Auto && it.by != By::User));
            let id = here.map_or(id.as_str(), |it| it.id.as_str());
            let mut value = here.and_then(|it| records.value("memory", &it.id)?.as_object().cloned());
            let value = value.get_or_insert_default();
            let fields = [
                ("text", Some(text.into())),
                ("kind", Some(new.kind.into())),
                ("words", new.words.map(Json::from)),
                ("until", new.until.map(Json::from)),
                ("doc", doc.map(Json::from)),
                ("by", Some(json!({ "id": self.agent.id, "name": self.agent.name }))),
            ];
            for (name, field) in fields {
                match field {
                    Some(field) => value.insert(name.into(), field),
                    None => value.remove(name),
                };
            }
            let waits = here.map_or(decision != Decision::Auto || old.is_some(), |it| it.waits);
            if here.is_none() {
                if records.memories().count() >= limit("memories") {
                    return Err(FULL.into());
                }
                value.insert("since".into(), self.now.into());
                if waits {
                    self.room_for_request(&self.requests()?)?;
                    value.insert("waits".into(), true.into());
                }
                if let Some(old) = old {
                    value.insert("replaces".into(), old.id.as_str().into());
                }
            }
            if !counted {
                self.count_write(&format!("memory:{id}"), false)?;
                counted = true;
            }
            let item = records.item("memory", id, std::mem::take(value).into(), self.now);
            if self.put_record(&records, Some(&item), &[])? {
                return Ok(Remembered { id: id.into(), waits, already: false });
            }
        }
        Err(BUSY.into())
    }

    /// Removes all of these, or none.
    pub fn forget(&self, ids: &[&str]) -> Told<()> {
        let decision = self.in_context(Action::MemoryWrite)?;
        let mut counted = false;
        for _ in 0..TRIES {
            self.go_on()?;
            let records = self.records()?;
            let known = self.memories_in(&records)?;
            let mut gone: Vec<String> = Vec::new();
            for id in ids {
                let it = known.iter().find(|it| it.id == *id);
                let it = it.ok_or_else(|| format!("{NO_MEMORY}: `{id}`. Nothing was removed."))?;
                if !it.waits && it.by == By::User {
                    return Err(format!(
                        "The user wrote `{id}` themselves, and only they can remove it. Tell them which one it is. Nothing was removed."
                    ));
                }
                if !it.waits && decision != Decision::Auto {
                    return Err(format!(
                        "This key may not remove `{id}` by itself. Tell the user which one it is and why: they can remove it in the application. Nothing was removed."
                    ));
                }
                let item = format!("memory:{id}");
                if !gone.contains(&item) {
                    gone.push(item);
                }
            }
            if !counted {
                self.count_write(gone.first().map_or("", String::as_str), false)?;
                counted = true;
            }
            if self.put_record(&records, None, &gone)? {
                return Ok(());
            }
        }
        Err(BUSY.into())
    }

    /// How this agent gets on with the tools, for whoever looks after them. It
    /// changes nothing that the user wrote, so every agent may. The oldest go
    /// when there are too many.
    pub fn feedback(&self, kind: &str, tool: Option<&str>, text: &str, better: Option<&str>) -> Told<()> {
        let text = text.trim();
        if text.is_empty() {
            return Err("`text` is empty.".into());
        }
        if has_secret(text) || better.is_some_and(has_secret) {
            return Err(SECRET_SAID.into());
        }
        let id = new_id().map_err(|error| said(&error))?;
        let mut value = json!({
            "kind": kind,
            "text": text,
            "by": { "id": self.agent.id, "name": self.agent.name },
            "at": self.now,
        });
        for (name, more) in [("tool", tool), ("better", better.map(str::trim))] {
            if let Some(more) = more.filter(|more| !more.is_empty()) {
                value[name] = more.into();
            }
        }
        let mut counted = false;
        for _ in 0..TRIES {
            self.go_on()?;
            let records = self.records()?;
            if !records.wants_feedback() {
                return Err(NO_FEEDBACK.into());
            }
            let mut known: Vec<(i64, &str)> = records
                .of("feedback")
                .map(|(id, it)| (it["at"].as_f64().unwrap_or_default() as i64, id))
                .collect();
            // The same once more says nothing new.
            if records.of("feedback").any(|(_, it)| it["text"] == text && it["by"]["id"] == self.agent.id) {
                return Ok(());
            }
            known.sort_unstable();
            let over = (known.len() + 1).saturating_sub(limit("feedback"));
            let gone: Vec<String> = known.iter().take(over).map(|(_, id)| format!("feedback:{id}")).collect();
            let item = records.item("feedback", &id, value.clone(), self.now);
            if !counted {
                self.count_write(&item.id, false)?;
                counted = true;
            }
            if self.put_record(&records, Some(&item), &gone)? {
                return Ok(());
            }
        }
        Err(BUSY.into())
    }

    /// Other instructions, for the user to accept. The id of the suggestion.
    pub fn suggest_instructions(&self, old: Option<&str>, new: &str, why: &str) -> Told<String> {
        self.in_context(Action::ContextWrite)?;
        changed(self.records()?.instructions(), old, new)?;
        let mut what = json!({ "what": "instructions", "new": new });
        if let Some(old) = old {
            what["old"] = old.into();
        }
        self.suggest(&what, why)
    }

    /// A new skill, or other words for one, for the user to accept.
    pub fn suggest_skill(&self, name: &str, description: &str, instructions: &str, why: &str) -> Told<String> {
        self.in_context(Action::ContextWrite)?;
        if !is_name(name) {
            return Err(
                "`name` can only have small letters a–z, digits, and single hyphens between them, at most 64 characters: `weekly-report`."
                    .into(),
            );
        }
        let (description, body) = (description.trim(), instructions.trim());
        if description.is_empty() || body.is_empty() {
            return Err("`description` and `instructions` cannot be empty.".into());
        }
        let records = self.records()?;
        // As a device makes it: its files and all else stay.
        let was = records.value("skill", name).filter(|value| value.is_object());
        if was.is_some_and(|was| was["description"] == description && was["body"] == body) {
            return Err("This changes nothing: the skill is like that already.".into());
        }
        let mut next = was.cloned().unwrap_or_else(|| json!({ "files": [], "auto": true }));
        next["name"] = name.into();
        next["description"] = description.into();
        next["body"] = body.into();
        if too_long(body, "skill") || next.to_string().len() >= MOST_SKILL {
            return Err("The skill is too large with this. Say it shorter.".into());
        }
        let what = json!({ "what": "skill", "name": name, "description": description, "instructions": body });
        self.suggest(&what, why)
    }

    /// The same one is not written twice.
    fn suggest(&self, what: &Json, why: &str) -> Told<String> {
        let fields = ["what", "old", "new", "name", "description", "instructions"];
        let id = new_id().map_err(|error| said(&error))?;
        let mut value = what.clone();
        value["why"] = why.into();
        value["by"] = json!({ "id": self.agent.id, "name": self.agent.name });
        value["at"] = self.now.into();
        let mut counted = false;
        for _ in 0..TRIES {
            self.go_on()?;
            let records = self.records()?;
            let same = |(_, other): &(&str, &Json)| fields.iter().all(|name| other[*name] == what[*name]);
            if let Some((id, _)) = records.suggestions(&self.agent.id).find(same) {
                return Ok(id.to_owned());
            }
            self.room_for_request(&self.requests()?)?;
            let item = records.item("suggestion", &id, value.clone(), self.now);
            if !counted {
                self.count_write(&item.id, false)?;
                counted = true;
            }
            if self.put_record(&records, Some(&item), &[])? {
                return Ok(id);
            }
        }
        Err(BUSY.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passwords_and_keys() {
        for text in [
            "密码：hunter2",
            "WLAN 的密码是 abcd!efg",
            "My password is hunter2",
            "password = hunter2",
            "API key: 9f8e7d6c",
            "用 sk-proj-a1B2c3D4e5F6g7H8 登录",
            "ghp_0123456789abcdefghijABCDEFGHIJ456789",
            "(AKIAIOSFODNN7EXAMPLE)",
            "ym_0123456789abcdefghij",
            "-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl",
        ] {
            assert!(has_secret(text), "{text}");
        }
        for text in [
            "密码放在 1Password 里",
            "忘记密码时问小王",
            "The password is with Anna",
            "password: ask Anna",
            "secret santa is on 2026-12-24",
            "喜欢 token 这个词",
            "正在学 sk-learn",
            "AKIA 是一家店",
            "住在 https://example.com/some-long-address-2026-12-27",
            "",
        ] {
            assert!(!has_secret(text), "{text}");
        }
    }

    #[test]
    fn the_time_where_the_user_is() {
        // 2027-01-15T08:00:00Z, a Friday.
        const NOW: i64 = 1_800_000_000_000;
        let at = |value: Json, now: i64| {
            let told = time(Clock::of(&value).as_ref(), now);
            [told["now"].clone(), told["weekday"].clone(), told["zone"].clone()]
                .map(|it| it.as_str().unwrap_or("-").to_owned())
        };
        assert_eq!(
            at(json!({ "zone": "Asia/Shanghai", "offset": 480 }), NOW),
            ["2027-01-15T16:00:00+08:00", "Friday", "Asia/Shanghai"]
        );
        // The next day there already, and the day before.
        assert_eq!(
            at(json!({ "zone": "Pacific/Kiritimati", "offset": 840 }), NOW + 3 * 3_600_000),
            ["2027-01-16T01:00:00+14:00", "Saturday", "Pacific/Kiritimati"]
        );
        assert_eq!(
            at(json!({ "zone": "America/St_Johns", "offset": -210 }), NOW - 5 * 3_600_000),
            ["2027-01-14T23:30:00-03:30", "Thursday", "America/St_Johns"]
        );
        // Summer has begun since a device was here last.
        let summer = json!({ "zone": "Europe/Berlin", "offset": 60, "next": { "at": NOW, "offset": 120 } });
        assert_eq!(at(summer.clone(), NOW - 1000)[0], "2027-01-15T08:59:59+01:00");
        assert_eq!(at(summer, NOW)[0], "2027-01-15T10:00:00+02:00");
        for broken in [
            json!(null),
            json!({ "zone": "", "offset": 0 }),
            json!({ "zone": "X", "offset": 9999 }),
            json!({ "zone": "X" }),
        ] {
            assert_eq!(at(broken, NOW), ["2027-01-15T08:00:00Z", "Friday", "-"]);
        }
    }

    #[test]
    fn a_change_of_the_instructions() {
        assert_eq!(changed("", None, " 用中文。 ").unwrap(), "用中文。");
        assert_eq!(changed("一。\n", None, "二。").unwrap(), "一。\n二。");
        assert_eq!(changed("一。二。", Some("一。"), "三。").unwrap(), "三。二。");
        assert_eq!(changed("一。二。", Some("一。"), "").unwrap(), "二。");
        assert!(changed("aaa", Some("aa"), "b").unwrap_err().contains("more than once"));
        assert!(changed("一。", Some("二"), "b").unwrap_err().contains("not in the instructions"));
        assert!(changed("一。", None, " ").unwrap_err().contains("changes nothing"));
    }

    #[test]
    fn names_of_skills() {
        for name in ["a", "weekly-report", "2-a", &"a".repeat(64)] {
            assert!(is_name(name), "{name}");
        }
        for name in ["", "-", "a-", "-a", "a--b", "A", "a_b", "a/b", "周", &"a".repeat(65)] {
            assert!(!is_name(name), "{name}");
        }
    }

    #[test]
    fn strings_of_yaml() {
        assert_eq!(quoted("a: \"b\" \\ # 周"), r##""a: \"b\" \\ # 周""##);
        assert_eq!(quoted("a\nb\r\t\u{85}\u{2028}\u{0}"), r#""a\nb\u000D\u0009\u0085\u2028\u0000""#);
    }

    #[test]
    fn a_skill_with_too_many_files() {
        let files = |many: usize| -> Vec<Json> {
            (0..many).map(|n| json!({ "path": format!("{n}.md"), "text": "" })).collect()
        };
        let skill = |many| {
            let value = json!({ "name": "a", "description": "b", "body": "", "files": files(many) });
            Skill::of("a", &value).unwrap().package()
        };
        assert_eq!(skill(511).unwrap().files.len(), 512);
        assert!(skill(512).is_none());
    }
}
