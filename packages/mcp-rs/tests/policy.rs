use std::collections::BTreeSet;

use serde_json::{json, Value as Json};
use yueditor_mcp::policy::{parse_date, Action, Decision, Grant, Limiter, Limits, OwnAction, Place, Preset};
use Action::*;
use Decision::{Ask, Auto, No, Review};

/// As an application adds them.
const OWN: &[OwnAction] = &[
    OwnAction { name: "todos.add", defaults: [No, Auto, Auto] },
    OwnAction { name: "todos.change", defaults: [No, Review, Auto] },
    OwnAction { name: "todos.erase", defaults: [No, No, No] },
];
const TODOS_ADD: Action = Own("todos.add");
const TODOS_CHANGE: Action = Own("todos.change");
const TODOS_ERASE: Action = Own("todos.erase");
/// Only for those who name them, for some documents or for all.
const LOCKED: [(Action, &str); 3] =
    [(ItemsErase, "items.erase"), (HistoryDelete, "history.delete"), (TODOS_ERASE, "todos.erase")];

/// 2026-12-25T18:00:00Z
const NOW: i64 = 1_798_221_600_000;

/// Written again on purpose. An action that is new must be `No` in all three:
/// the keys that exist must not be able to do more after an update.
#[rustfmt::skip]
const EXPECTED: [(Action, &str, [Decision; 3]); 23] = [
    (Read,             "read",              [Auto, Auto,   Auto]),
    (HistoryRead,      "history.read",      [Auto, Auto,   Auto]),
    (FilesRead,        "files.read",        [Auto, Auto,   Auto]),
    (ItemsCreate,      "items.create",      [No,   Auto,   Auto]),
    (BlocksAppend,     "blocks.append",     [No,   Review, Auto]),
    (BlocksEdit,       "blocks.edit",       [No,   Review, Auto]),
    (BlocksReplaceAll, "blocks.replaceAll", [No,   Review, Review]),
    (HistoryRestore,   "history.restore",   [No,   Review, Review]),
    (TODOS_ADD,        "todos.add",         [No,   Auto,   Auto]),
    (TODOS_CHANGE,     "todos.change",      [No,   Review, Auto]),
    (FilesAdd,         "files.add",         [No,   Review, Auto]),
    (HistorySave,      "history.save",      [No,   Auto,   Auto]),
    (ItemsFlags,       "items.flags",       [No,   Ask,    Auto]),
    (ItemsMove,        "items.move",        [No,   Ask,    Auto]),
    (FoldersManage,    "folders.manage",    [No,   Ask,    Auto]),
    (ItemsTrash,       "items.trash",       [No,   Ask,    Ask]),
    (HistoryDelete,    "history.delete",    [No,   No,     No]),
    (ItemsErase,       "items.erase",       [No,   No,     No]),
    (TODOS_ERASE,      "todos.erase",       [No,   No,     No]),
    (ContextRead,      "context.read",      [No,   No,     No]),
    (MemoryWrite,      "memory.write",      [No,   No,     No]),
    (ContextWrite,     "context.write",     [No,   No,     No]),
    (ContextStart,     "context.start",     [No,   No,     No]),
];
const NAMES: [&str; 3] = ["read", "ask", "free"];

/// No preset allows it, so a `*` does not open it.
fn is_locked(name: &str) -> bool {
    EXPECTED.iter().any(|row| row.1 == name && row.2 == [No; 3])
}

fn grant(json: Json) -> Grant {
    Grant::parse_with(&json.to_string(), OWN).unwrap_or_else(|why| panic!("{why}: {json}"))
}

fn refused(json: Json) -> String {
    Grant::parse_with(&json.to_string(), OWN).err().unwrap_or_else(|| panic!("taken: {json}"))
}

fn at<'a>(item: impl Into<Option<&'a str>>, folder: impl Into<Option<&'a str>>) -> Place<'a> {
    Place { item: item.into(), folder: folder.into() }
}

fn allows_nothing(grant: &Grant, now: i64) {
    for place in [at(None, None), at("i0", "f0"), at("i0", None), at(None, "f0")] {
        assert!(!grant.sees(&place, now));
        assert_eq!(grant.decide_move(&place, &at(None, "f1"), now), No);
        for (action, ..) in EXPECTED {
            assert_eq!(grant.decide(action, &place, now), No);
        }
    }
    assert_eq!(grant.outside(now), No);
    assert!(grant.expired(now));
}

/* -------------------------------- presets -------------------------------- */

#[test]
fn each_preset_and_each_action() {
    for (i, preset) in NAMES.into_iter().enumerate() {
        let grant = grant(json!({ "preset": preset }));
        assert_eq!(grant.preset().map(Preset::as_str), Some(preset));
        for (action, name, expected) in EXPECTED {
            assert_eq!(action.as_str(), name);
            for place in [at("i", "f"), at(None, "f"), at("i", None), at(None, None)] {
                assert_eq!(grant.decide(action, &place, NOW), expected[i], "{preset}, {name}");
            }
        }
        assert_eq!(grant.outside(NOW), [No, Ask, Ask][i]);
        assert_eq!(grant.limits(), Limits { per_minute: 60, writes_per_day: 200, pending: 20 });
        assert!(grant.allows_from("198.51.100.1".parse().unwrap()));
    }
}

#[test]
fn star_is_every_action_that_a_preset_allows() {
    for value in [Auto, Review, Ask, No] {
        for preset in NAMES {
            let grant = grant(json!({ "preset": preset, "rules": [{ "set": { "*": value.as_str() } }] }));
            for (action, name, _) in EXPECTED {
                let expected = if is_locked(name) { No } else { value };
                assert_eq!(grant.decide(action, &at("i", "f"), NOW), expected, "{name}");
            }
        }
    }
}

#[test]
fn star_does_not_open_what_no_preset_allows() {
    for (action, name) in LOCKED {
        let decide = |rules: Json| {
            let first = grant(json!({ "preset": "free", "rules": rules }));
            let again = grant(first.to_json());
            let decision = first.decide(action, &at("i", "f"), NOW);
            assert_eq!(again.decide(action, &at("i", "f"), NOW), decision, "the same when written and read");
            decision
        };
        let (item, folder) = (json!({ "items": ["i"] }), json!({ "folders": ["f"] }));
        assert_eq!(decide(json!([{ "set": { "*": "auto" } }, { "in": folder, "set": { "*": "auto" } }])), No);
        assert_eq!(decide(json!([{ "in": item, "set": { "*": "auto" } }])), No);
        assert_eq!(decide(json!([{ "in": item, "set": { name: "auto" } }])), Auto);
        assert_eq!(decide(json!([{ "set": { "*": "auto", name: "ask" } }])), Ask);
        // Named for everything: a `*` nearer by can only be stricter.
        assert_eq!(decide(json!([{ "set": { name: "ask" } }, { "in": item, "set": { "*": "auto" } }])), Ask);
        assert_eq!(decide(json!([{ "set": { name: "auto" } }, { "in": item, "set": { "*": "ask" } }])), Ask);
        assert_eq!(decide(json!([{ "set": { "*": "review", name: "auto" } }])), Review);
        assert_eq!(decide(json!([{ "in": item, "set": { name: "auto" } }, { "set": { "*": "no" } }])), No);
        assert_eq!(
            decide(json!([{ "in": { "items": ["j"] }, "set": { name: "auto" } }, { "set": { "*": "auto" } }])),
            No
        );
    }
}

#[test]
fn actions_of_the_application() {
    let own = r#"{ "preset": "free", "rules": [{ "set": { "todos.add": "ask" } }] }"#;
    assert!(Grant::parse(own).unwrap_err().contains("todos.add"));
    let known = Grant::parse_with(own, OWN).unwrap();
    assert_eq!(known.decide(TODOS_ADD, &at("i", "f"), NOW), Ask);
    // One that nobody told the grant about, also where everything is allowed.
    let free = Grant::parse(r#"{ "preset": "free" }"#).unwrap();
    assert_eq!(free.decide(TODOS_ADD, &at("i", "f"), NOW), No);
    assert_eq!(free.decide(Own("read"), &at("i", "f"), NOW), No);

    const TAKEN: &[OwnAction] = &[OwnAction { name: "read", defaults: [Auto; 3] }];
    const TWICE: &[OwnAction] = &[OWN[0], OWN[0]];
    const STAR: &[OwnAction] = &[OwnAction { name: "*", defaults: [Auto; 3] }];
    for own in [TAKEN, TWICE, STAR] {
        assert!(Grant::parse_with(r#"{ "preset": "free" }"#, own).is_err());
    }
}

/* ------------------------------- precedence ------------------------------ */

#[test]
fn item_over_folder_over_everything() {
    let grant = grant(json!({ "preset": "ask", "rules": [
        { "in": { "items": ["i"] }, "set": { "blocks.edit": "auto" } },
        { "in": { "folders": ["f"] }, "set": { "blocks.edit": "ask", "items.move": "auto" } },
        { "in": { "folders": ["f", "g"] }, "set": { "blocks.edit": "review" } },
        { "set": { "blocks.edit": "auto", "items.trash": "no" } },
        { "in": { "items": ["i"], "folders": ["f"] }, "set": { "items.trash": "auto" } },
    ] }));
    assert_eq!(grant.decide(BlocksEdit, &at("i", "f"), NOW), Auto);
    // The stricter of the two for the folder.
    assert_eq!(grant.decide(BlocksEdit, &at("j", "f"), NOW), Ask);
    assert_eq!(grant.decide(BlocksEdit, &at("j", "g"), NOW), Review);
    assert_eq!(grant.decide(BlocksEdit, &at("j", "h"), NOW), Auto);
    assert_eq!(grant.decide(ItemsMove, &at("j", "f"), NOW), Auto);
    // `no` holds from any level.
    assert_eq!(grant.decide(ItemsTrash, &at("i", "f"), NOW), No);
}

#[test]
fn nothing_is_freer_than_to_read() {
    let grant = grant(json!({ "preset": "free", "rules": [
        { "in": { "items": ["hidden"] }, "set": { "read": "no" } },
        { "in": { "items": ["asked"] }, "set": { "read": "ask" } },
    ] }));
    for (action, ..) in EXPECTED {
        assert_eq!(grant.decide(action, &at("hidden", "f"), NOW), No);
        assert!(grant.decide(action, &at("asked", "f"), NOW) >= Ask);
    }
    assert!(!grant.sees(&at("hidden", "f"), NOW));
    assert!(!grant.sees(&at("asked", "f"), NOW));
    assert!(grant.sees(&at("other", "f"), NOW));
}

#[test]
fn a_folder_that_is_not_known_gets_the_strictest() {
    let grant = grant(json!({ "preset": "free", "rules": [
        { "in": { "folders": ["f"] }, "set": { "blocks.edit": "ask", "items.trash": "auto" } },
        { "in": { "folders": ["g"] }, "set": { "items.move": "no" } },
        { "in": { "items": ["i"] }, "set": { "blocks.edit": "auto", "items.move": "auto" } },
    ] }));
    assert_eq!(grant.decide(BlocksEdit, &at("j", None), NOW), Ask);
    assert_eq!(grant.decide(ItemsTrash, &at("j", None), NOW), Ask, "loosened for f only");
    assert_eq!(grant.decide(BlocksEdit, &at("i", None), NOW), Auto, "said for the item");
    assert_eq!(grant.decide(ItemsMove, &at("i", None), NOW), No);
    assert_eq!(grant.decide(BlocksAppend, &at("j", None), NOW), Auto, "no rule about it");
    let read = self::grant(json!({ "preset": "read", "rules": [
        { "in": { "items": ["i"], "folders": ["f"] }, "set": { "blocks.edit": "ask" } },
    ] }));
    assert_eq!(read.decide(BlocksEdit, &at("i", None), NOW), Ask, "a preset is not a rule that says no");
    assert_eq!(read.decide(BlocksEdit, &at("j", None), NOW), No);
    // And one with an id that no rule has is in none of them.
    assert_eq!(grant.decide(BlocksEdit, &at("j", "elsewhere"), NOW), Auto);
}

#[test]
fn what_is_shown() {
    let some = grant(json!({ "preset": "free", "where": { "folders": ["f"], "items": ["i"] } }));
    let shown = [at("j", "f"), at(None, "f"), at("i", "g"), at("i", None)];
    let hidden = [at("j", "g"), at("j", None), at(None, "g"), at(None, None), at("f", "g"), at("j", "i")];
    assert!(shown.iter().all(|place| some.sees(place, NOW)));
    for place in &hidden {
        assert!(!some.sees(place, NOW));
        for (action, ..) in EXPECTED {
            assert_eq!(some.decide(action, place, NOW), No);
        }
    }
    // Written, but empty.
    for empty in [json!({}), json!({ "folders": [] }), json!({ "folders": [], "items": [] })] {
        let none = grant(json!({ "preset": "free", "where": empty, "rules": [{ "set": { "*": "auto" } }] }));
        assert!(shown.iter().chain(&hidden).all(|place| !none.sees(place, NOW)));
    }
    // No rule opens what is outside.
    let rule = grant(json!({ "preset": "free", "where": { "folders": ["f"] },
        "rules": [{ "in": { "folders": ["g"] }, "set": { "*": "auto" } }] }));
    assert!(!rule.sees(&at("j", "g"), NOW));
}

#[test]
fn rules_and_keys_that_are_over() {
    let end = "2026-12-25T18:00:00Z";
    let rule = grant(json!({ "preset": "ask", "rules": [{ "set": { "blocks.edit": "auto" }, "until": end }] }));
    assert_eq!(rule.decide(BlocksEdit, &at("i", "f"), NOW - 1), Auto);
    assert_eq!(rule.decide(BlocksEdit, &at("i", "f"), NOW), Review);

    let key = grant(json!({ "preset": "free", "expires": end }));
    assert_eq!(key.expires(), Some(NOW));
    assert!(key.sees(&at("i", "f"), NOW - 1) && !key.expired(NOW - 1));
    allows_nothing(&key, NOW);
    allows_nothing(&key, i64::MAX);
}

#[test]
fn none_allows_nothing() {
    for none in [Grant::none(), Grant::default(), Grant::parse("what").unwrap_or_default()] {
        allows_nothing(&none, NOW);
        allows_nothing(&none, i64::MIN);
        assert!(!none.allows_from("127.0.0.1".parse().unwrap()));
        assert_eq!(none.to_json(), Json::Null);
    }
    assert!(Grant::parse("null").is_err());
}

#[test]
fn moves() {
    let grant =
        grant(json!({ "preset": "free", "where": { "folders": ["a", "b", "c", "d", "e"], "items": ["alone"] },
        "rules": [
            { "in": { "folders": ["b"] }, "set": { "items.move": "ask" } },
            { "in": { "folders": ["c"] }, "set": { "blocks.edit": "review" } },
            { "in": { "folders": ["d"] }, "set": { "history.read": "no" } },
            { "in": { "folders": ["e"] }, "set": { "read": "ask" } },
            { "in": { "items": ["free"] }, "set": { "blocks.edit": "auto" } },
        ] }));
    let go = |item, from, to| grant.decide_move(&at(item, from), &at(None, to), NOW);
    assert_eq!(go("i", "a", "a"), Auto);
    assert_eq!(go("i", "a", "b"), Ask);
    assert_eq!(go("i", "b", "a"), Ask);
    // Into a stricter folder is fine; out of it would make `blocks.edit` free.
    assert_eq!(go("i", "a", "c"), Auto);
    assert_eq!(go("i", "c", "a"), Review);
    assert_eq!(go("free", "c", "a"), Auto, "it was free before");
    assert_eq!(go("i", "d", "a"), No);
    // Out of what is shown, or from there, or to where one has to ask.
    assert_eq!(go("i", "a", "elsewhere"), No);
    assert_eq!(go("i", "elsewhere", "a"), No);
    assert_eq!(go("i", "a", "e"), No);
    assert_eq!(go("alone", "elsewhere", "a"), Auto);
    // It stays shown there, but the agent does not know of that folder.
    assert_eq!(go("alone", "a", "elsewhere"), No);
    assert_eq!(grant.decide_move(&at("alone", "a"), &at("alone", None), NOW), No);
}

#[test]
fn asking_for_more() {
    let asks = |rules: Json| grant(json!({ "preset": "ask", "where": {}, "rules": rules })).outside(NOW);
    assert_eq!(asks(json!([])), Ask);
    assert_eq!(asks(json!([{ "set": { "*": "auto" } }])), Ask, "nobody lets themselves in");
    assert_eq!(asks(json!([{ "set": { "read": "no" } }])), No);
    assert_eq!(asks(json!([{ "set": { "read": "no" }, "until": "2026-12-25" }])), Ask);
    assert_eq!(asks(json!([{ "in": { "items": ["i"] }, "set": { "*": "no" } }])), Ask);
}

/* ------------------------- what is about no document --------------------- */

#[test]
fn what_is_kept_for_all_documents() {
    let all = |grant: &Grant| [ContextRead, MemoryWrite, ContextWrite].map(|it| grant.decide_context(it, NOW));
    let set = |set: Json| all(&grant(json!({ "preset": "read", "rules": [{ "set": set }] })));
    assert_eq!(set(json!({ "context.read": "auto" })), [Auto, No, No]);
    assert_eq!(set(json!({ "context.read": "auto", "memory.write": "ask" })), [Auto, Ask, No]);
    // A person always sees it first.
    assert_eq!(set(json!({ "context.read": "auto", "context.write": "auto" })), [Auto, No, Review]);
    assert_eq!(set(json!({ "context.read": "auto", "context.write": "ask" })), [Auto, No, Ask]);
    // Nothing without reading, and there is nobody to ask for that.
    for read in ["review", "ask", "no"] {
        assert_eq!(set(json!({ "context.read": read, "memory.write": "auto", "context.write": "auto" })), [No; 3]);
    }
    assert_eq!(set(json!({ "*": "auto", "memory.write": "auto" })), [No; 3]);

    // The stricter of two, and one that is over says nothing.
    let rules = |more: Json| {
        let named = json!({ "set": { "context.read": "auto", "memory.write": "auto" } });
        all(&grant(json!({ "preset": "free", "where": {}, "rules": [named, more] })))
    };
    assert_eq!(rules(json!({ "set": { "memory.write": "ask" } })), [Auto, Ask, No]);
    assert_eq!(rules(json!({ "set": { "memory.write": "no" }, "until": "2026-12-25" })), [Auto, Auto, No]);
    assert_eq!(rules(json!({ "in": { "items": ["i"] }, "set": { "context.read": "no" } })), [Auto, Auto, No]);

    // Whichever way one asks.
    let named = grant(json!({ "preset": "read", "where": {}, "rules": [Preset::Free.context_rule()] }));
    assert_eq!(named.decide(MemoryWrite, &at("i", "f"), NOW), Auto);
    assert!(named.might(ContextWrite, NOW) && !named.might(BlocksEdit, NOW));
    assert_eq!(named.decide_context(Read, NOW), No, "that is about documents");
    let said = json!({ "context.read": "auto", "memory.write": "auto", "context.write": "review" });
    assert_eq!((named.context(NOW), Grant::none().context(NOW)), (Some(said), None));
    let over = json!({ "preset": "free", "expires": "2026-12-25", "rules": [Preset::Free.context_rule()] });
    assert_eq!(all(&grant(over)), [No; 3]);
}

/* -------------------------------- compared ------------------------------- */

/// SplitMix64: the same numbers every time.
struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }

    fn pick<T: Copy>(&mut self, from: &[T]) -> T {
        from[self.below(from.len())]
    }

    fn some(&mut self, from: &[&'static str]) -> Vec<&'static str> {
        from.iter().copied().filter(|_| self.below(3) == 0).collect()
    }
}

const FOLDERS: [&str; 3] = ["f0", "f1", "f2"];
const ITEMS: [&str; 3] = ["i0", "i1", "i2"];
const BEFORE: &str = "2026-12-25T17:59:59.999Z";
const AFTER: &str = "2026-12-25T18:00:00.001Z";

/// A grant as a test writes it.
#[derive(Clone, Debug)]
struct Model {
    preset: usize,
    shown: Option<(Vec<&'static str>, Vec<&'static str>)>,
    rules: Vec<ModelRule>,
    expires: Option<&'static str>,
}

#[derive(Clone, Debug)]
struct ModelRule {
    /// Folders and items; `None` is everything.
    places: Option<(Vec<&'static str>, Vec<&'static str>)>,
    set: Vec<(&'static str, Decision)>,
    until: Option<&'static str>,
}

fn random_rule(random: &mut Random) -> ModelRule {
    let places = match random.below(4) {
        0 => None,
        1 => Some((vec![random.pick(&FOLDERS)], random.some(&ITEMS))),
        2 => Some((random.some(&FOLDERS), vec![random.pick(&ITEMS)])),
        _ => Some((vec![random.pick(&FOLDERS)], vec![])),
    };
    // Few names, so that rules meet.
    let names = ["*", "*", "read", "blocks.edit", "items.move", "todos.add", "items.erase", "todos.erase"];
    let mut set: Vec<(&str, Decision)> = Vec::new();
    for _ in 0..=random.below(2) {
        let name = random.pick(&names);
        if set.iter().all(|it| it.0 != name) {
            set.push((name, random.pick(&[Auto, Auto, Auto, Review, Ask, No])));
        }
    }
    ModelRule { places, set, until: random.pick(&[None, None, Some(BEFORE), Some(AFTER)]) }
}

fn random_model(random: &mut Random) -> Model {
    Model {
        preset: random.below(3),
        shown: (random.below(3) == 0).then(|| (random.some(&FOLDERS), random.some(&ITEMS))),
        rules: (0..random.below(6)).map(|_| random_rule(random)).collect(),
        expires: random.pick(&[None, None, None, Some(AFTER), Some(BEFORE)]),
    }
}

impl Model {
    fn json(&self) -> Json {
        let places = |(folders, items): &(Vec<&str>, Vec<&str>)| json!({ "folders": folders, "items": items });
        let mut json = json!({ "preset": NAMES[self.preset] });
        if let Some(shown) = &self.shown {
            json["where"] = places(shown);
        }
        if let Some(expires) = self.expires {
            json["expires"] = expires.into();
        }
        let rules = self.rules.iter().map(|rule| {
            let set: serde_json::Map<_, _> =
                rule.set.iter().map(|(name, to)| (name.to_string(), to.as_str().into())).collect();
            let mut json = json!({ "set": set });
            if let Some(it) = &rule.places {
                json["in"] = places(it);
            }
            if let Some(until) = rule.until {
                json["until"] = until.into();
            }
            json
        });
        json["rules"] = rules.collect();
        json
    }

    fn grant(&self) -> Grant {
        grant(self.json())
    }

    /// The rules as DESIGN.md words them, one sentence after the other, and as
    /// slow as that is.
    fn naive(&self, action: &str, item: Option<&str>, folder: Option<&str>) -> Decision {
        if self.expires == Some(BEFORE) {
            return No;
        }
        if let Some((folders, items)) = &self.shown {
            let by_folder = folder.is_some_and(|id| folders.contains(&id));
            let by_item = item.is_some_and(|id| items.contains(&id));
            if !by_folder && !by_item {
                return No;
            }
        }
        // In no folder that is known: try them all.
        let tried = if folder.is_some() { vec![folder] } else { vec![None, Some("f0"), Some("f1"), Some("f2")] };
        let mut worst = Auto;
        for folder in tried {
            for action in [action, "read"] {
                worst = worst.max(self.naive_in(action, item, folder, true));
                // As if nobody had written a `*`.
                if is_locked(action) {
                    worst = worst.max(self.naive_in(action, item, folder, false));
                }
            }
        }
        worst
    }

    fn naive_in(&self, action: &str, item: Option<&str>, folder: Option<&str>, star: bool) -> Decision {
        let mut said: Vec<(u8, Decision)> = Vec::new();
        for rule in self.rules.iter().filter(|rule| rule.until != Some(BEFORE)) {
            for (_, to) in rule.set.iter().filter(|(name, _)| (star && *name == "*") || *name == action) {
                match &rule.places {
                    None => said.push((1, *to)),
                    Some((folders, items)) => {
                        if folders.iter().any(|id| Some(*id) == folder) {
                            said.push((2, *to));
                        }
                        if items.iter().any(|id| Some(*id) == item) {
                            said.push((3, *to));
                        }
                    }
                }
            }
        }
        if said.iter().any(|(_, to)| *to == No) {
            return No;
        }
        said.sort();
        match said.last() {
            Some((_, to)) => *to,
            None => EXPECTED.iter().find(|row| row.1 == action).unwrap().2[self.preset],
        }
    }
}

fn everywhere() -> Vec<Place<'static>> {
    let folders = [None, Some("f0"), Some("f1"), Some("f2"), Some("other")];
    let items = [None, Some("i0"), Some("i1"), Some("i2"), Some("other")];
    folders.into_iter().flat_map(|folder| items.map(|item| Place { item, folder })).collect()
}

#[test]
fn a_second_implementation_agrees() {
    let mut random = Random(1);
    let mut seen = [0; 4];
    for _ in 0..4000 {
        let model = random_model(&mut random);
        let grant = model.grant();
        for place in everywhere() {
            for (action, name, _) in EXPECTED {
                let expected = model.naive(name, place.item, place.folder);
                assert_eq!(grant.decide(action, &place, NOW), expected, "{name}, {place:?}, {model:?}");
                seen[expected as usize] += 1;
            }
            assert_eq!(grant.sees(&place, NOW), model.naive("read", place.item, place.folder) == Auto);
        }
    }
    // Else this compares nothing.
    assert!(seen.iter().all(|n| *n > 10_000), "{seen:?}");
}

#[test]
fn a_rule_that_says_no_never_allows_more() {
    let mut random = Random(2);
    for _ in 0..3000 {
        let model = random_model(&mut random);
        let mut stricter = model.clone();
        let mut rule = random_rule(&mut random);
        rule.set.iter_mut().for_each(|it| it.1 = No);
        stricter.rules.insert(random.below(model.rules.len() + 1), rule);
        never_more(&model.grant(), &stricter.grant());
    }
}

/// However many there are, and wherever: never freer than the names alone, and
/// nothing without a name.
#[test]
fn star_never_opens_what_no_preset_allows() {
    let mut random = Random(9);
    let mut open = 0;
    for _ in 0..3000 {
        let model = random_model(&mut random);
        let without = |gone: &dyn Fn(&str) -> bool| {
            let mut model = model.clone();
            model.rules.retain_mut(|rule| {
                rule.set.retain(|(name, _)| !gone(name));
                !rule.set.is_empty()
            });
            model.grant()
        };
        let grant = model.grant();
        let only_named = without(&|name| name == "*");
        let not_named = without(&|name| LOCKED.iter().any(|it| it.1 == name));
        for place in everywhere() {
            for (action, _) in LOCKED {
                assert_eq!(not_named.decide(action, &place, NOW), No);
                // A `*` may let it be read, and so a rule count that was there.
                if only_named.sees(&place, NOW) {
                    assert!(grant.decide(action, &place, NOW) >= only_named.decide(action, &place, NOW));
                }
                open += usize::from(grant.decide(action, &place, NOW) != No);
            }
        }
    }
    assert!(open > 1000, "{open}");
}

#[test]
fn a_narrower_where_never_shows_more() {
    let mut random = Random(3);
    for _ in 0..3000 {
        let model = random_model(&mut random);
        let mut narrower = model.clone();
        let (folders, items) = narrower.shown.get_or_insert((FOLDERS.to_vec(), ITEMS.to_vec()));
        folders.retain(|_| random.below(2) == 0);
        items.retain(|_| random.below(2) == 0);
        never_more(&model.grant(), &narrower.grant());
    }
}

fn never_more(before: &Grant, after: &Grant) {
    for place in everywhere() {
        assert!(before.sees(&place, NOW) || !after.sees(&place, NOW), "{place:?}, {before:?}, {after:?}");
        for (action, ..) in EXPECTED {
            let (before, after) = (before.decide(action, &place, NOW), after.decide(action, &place, NOW));
            assert!(after >= before, "{action:?}, {place:?}");
        }
    }
    assert!(after.outside(NOW) >= before.outside(NOW));
}

#[test]
fn a_move_never_frees_anything() {
    let mut random = Random(4);
    let mut free = 0;
    for _ in 0..2000 {
        let grant = random_model(&mut random).grant();
        for from in everywhere() {
            for folder in [None, Some("f0"), Some("f1"), Some("other")] {
                let to = Place { item: from.item, folder };
                let moving = grant.decide_move(&from, &Place { item: None, folder }, NOW);
                assert!(moving >= grant.decide(ItemsMove, &from, NOW).max(grant.decide(ItemsMove, &to, NOW)));
                for (action, ..) in EXPECTED {
                    assert!(grant.decide(action, &from, NOW) <= grant.decide(action, &to, NOW).max(moving));
                }
                free += usize::from(moving == Auto && from.folder != folder);
            }
        }
    }
    assert!(free > 1000, "{free}");
}

#[test]
fn a_grant_that_is_over_allows_nothing() {
    let mut random = Random(5);
    for _ in 0..1000 {
        let model = Model { expires: Some(BEFORE), ..random_model(&mut random) };
        allows_nothing(&model.grant(), NOW);
        // What `Host::now` gives without a clock.
        allows_nothing(&model.grant(), i64::MAX);
    }
    let last = grant(json!({ "preset": "free", "expires": "9999-12-31T23:59:59.999Z" }));
    allows_nothing(&last, i64::MAX);
    let rule = json!({ "set": { "items.erase": "auto" }, "until": "9999-12-31T23:59:59.999Z" });
    let rule = grant(json!({ "preset": "free", "rules": [rule] }));
    assert_eq!(rule.decide(ItemsErase, &at("i", "f"), NOW), Auto);
    assert_eq!(rule.decide(ItemsErase, &at("i", "f"), i64::MAX), No);
}

/* -------------------------------- reading -------------------------------- */

const FULL: &str = r#"{
  "preset": "read",
  "where": { "folders": ["a81f"], "items": ["k3x9"] },
  "rules": [
    { "in": { "folders": ["a81f"] }, "set": { "blocks.edit": "auto" }, "until": "2026-12-25T18:00:00Z" },
    { "in": { "items": ["p0q2"] }, "set": { "*": "no" } }
  ],
  "limits": { "perMinute": 60 },
  "from": ["203.0.113.0/24"],
  "expires": "2027-03-25T00:00:00Z"
}"#;

#[test]
fn the_example_of_the_design() {
    let grant = Grant::parse(FULL).unwrap();
    assert_eq!(grant.decide(BlocksEdit, &at("j", "a81f"), NOW - 1), Auto);
    assert_eq!(grant.decide(BlocksEdit, &at("j", "a81f"), NOW), No);
    assert!(grant.sees(&at("k3x9", "elsewhere"), NOW));
    assert!(!grant.sees(&at("p0q2", "a81f"), NOW));
    assert!(!grant.sees(&at("j", "elsewhere"), NOW));
}

#[test]
fn there_and_back() {
    let mut random = Random(6);
    let full: Json = serde_json::from_str(FULL).unwrap();
    let more = json!({ "preset": "free", "where": {}, "from": [], "limits": { "pending": 0 }, "expires": "2028-02-29T23:59:59.5Z" });
    let networks =
        json!({ "preset": "ask", "from": ["2001:db8::/32", "::ffff:192.0.2.0/120", "0.0.0.0/0", "::1"] });
    let random = std::iter::repeat_with(|| random_model(&mut random).json()).take(500);
    for json in [full, more, networks].into_iter().chain(random) {
        let first = grant(json);
        assert_eq!(first, grant(first.to_json()));
    }
}

#[test]
fn what_is_not_understood() {
    let id = "x".repeat(129);
    let many: Vec<String> = (0..1001).map(|i| i.to_string()).collect();
    let free = |field: &str, value: Json| {
        let mut json = json!({ "preset": "free" });
        json[field] = value;
        json
    };
    let rule = |rule: Json| free("rules", json!([{ "set": { "read": "no" } }, rule]));
    let mut cases = vec![
        (json!([]), "the grant"),
        (json!({}), "preset"),
        (json!({ "preset": "Free" }), "preset"),
        (json!({ "preset": null }), "preset"),
        (json!({ "preset": 1 }), "preset"),
        (free("name", json!("x")), "name"),
        (free("Where", json!({})), "Where"),
        (free("where", json!({ "notebooks": ["a"] })), "where: “notebooks”"),
        (free("where", json!({ "folders": "a" })), "where.folders"),
        (free("where", json!({ "folders": null })), "where.folders"),
        (free("where", json!({ "folders": ["a", 1] })), "where.folders[1]"),
        (free("where", json!({ "folders": ["a", "b", "a"] })), "where.folders[2]"),
        (free("where", json!({ "items": [""] })), "where.items[0]"),
        (free("where", json!({ "items": [" "] })), "where.items[0]"),
        (free("where", json!({ "items": [id] })), "where.items[0]"),
        (free("where", json!({ "items": many })), "where.items"),
        (free("rules", json!({})), "rules"),
        (free("rules", json!(vec![json!({ "set": { "read": "no" } }); 201])), "rules"),
        (rule(json!("no")), "rules[1]"),
        (rule(json!({})), "rules[1].set"),
        (rule(json!({ "set": {} })), "rules[1].set"),
        (rule(json!({ "set": { "blocks.fly": "no" } })), "rules[1].set: “blocks.fly”"),
        (rule(json!({ "set": { "Read": "no" } })), "rules[1].set"),
        (rule(json!({ "set": { "read": "never" } })), "rules[1].set, read"),
        (rule(json!({ "set": { "read": false } })), "rules[1].set, read"),
        (rule(json!({ "set": { "*": null } })), "rules[1].set, *"),
        (rule(json!({ "set": { "read": "no" }, "in": {} })), "rules[1].in"),
        (rule(json!({ "set": { "read": "no" }, "in": { "folders": [] } })), "rules[1].in"),
        (rule(json!({ "set": { "read": "no" }, "in": { "folder": ["a"] } })), "rules[1].in"),
        (rule(json!({ "set": { "read": "no" }, "until": "tomorrow" })), "rules[1].until"),
        (rule(json!({ "set": { "read": "no" }, "unless": "x" })), "rules[1]: “unless”"),
        (free("limits", json!({ "perHour": 1 })), "limits: “perHour”"),
        (free("limits", json!({ "perMinute": 0 })), "limits.perMinute"),
        (free("limits", json!({ "perMinute": 601 })), "limits.perMinute"),
        (free("limits", json!({ "perMinute": -1 })), "limits.perMinute"),
        (free("limits", json!({ "perMinute": 1.5 })), "limits.perMinute"),
        (free("limits", json!({ "perMinute": "60" })), "limits.perMinute"),
        (free("limits", json!({ "writesPerDay": 10_001 })), "limits.writesPerDay"),
        (free("limits", json!({ "pending": u64::MAX })), "limits.pending"),
        (free("from", json!("203.0.113.0/24")), "from"),
        (free("from", json!(["203.0.113.0/24", "::ffff:203.0.113.0/120"])), "from[1]"),
        (free("from", json!((0..65).map(|i| format!("192.0.2.{i}")).collect::<Vec<_>>())), "from"),
        (free("expires", json!(1)), "expires"),
        (free("expires", json!("2027-02-29")), "expires"),
    ];
    // `null` is not the same as nothing: that would show everything, for ever.
    for field in ["where", "rules", "limits", "from", "expires"] {
        cases.push((free(field, Json::Null), field));
    }
    cases.push((rule(json!({ "set": { "read": "no" }, "in": null })), "rules[1].in"));
    cases.push((rule(json!({ "set": { "read": "no" }, "until": null })), "rules[1].until"));
    for (json, expected) in cases {
        let why = refused(json);
        assert!(why.contains(expected), "{why:?} does not say {expected}");
        assert!(why.len() < 120, "{why}");
    }
}

#[test]
fn a_field_that_is_there_twice() {
    for json in [
        r#"{ "preset": "read", "preset": "free" }"#,
        r#"{ "preset": "free", "where": {}, "where": { "items": ["i"] } }"#,
        r#"{ "preset": "free", "where": {}, "\u0077here": { "items": ["i"] } }"#,
        r#"{ "preset": "free", "rules": [{ "set": { "read": "no", "read": "auto" } }] }"#,
        r#"{ "preset": "free", "where": { "items": [], "items": ["i"] } }"#,
    ] {
        assert!(Grant::parse(json).unwrap_err().contains("twice"), "{json}");
    }
}

#[test]
fn messages_do_not_repeat_what_was_there() {
    let secret = "ym_0123456789abcdefghij";
    let long = "secret".repeat(1000);
    for it in [secret, long.as_str()] {
        for json in [
            json!({ "preset": it }),
            json!({ "preset": "free", it: 1 }),
            json!({ "preset": "free", "where": { it: 1 } }),
            json!({ "preset": "free", "rules": [{ "set": { it: "no" } }] }),
            json!({ "preset": "free", "rules": [{ "set": { "read": it } }] }),
            json!({ "preset": "free", "from": [it] }),
            json!({ "preset": "free", "expires": it }),
            json!({ "preset": "free", "limits": it }),
        ] {
            let why = refused(json);
            assert!(!why.contains("ym_") && !why.contains("secret") && why.len() < 120, "{why}");
        }
    }
    assert!(Grant::parse(&format!("{{\"preset\":\"free\"}}{secret}")).unwrap_err().starts_with("not JSON"));
}

#[test]
fn sizes() {
    let padded = |n: usize| format!("{{\"preset\":\"free\"}}{}", " ".repeat(n - 17));
    assert!(Grant::parse(&padded(64 * 1024)).is_ok());
    assert!(Grant::parse(&padded(64 * 1024 + 1)).is_err());
    // Deep, but short enough: must not use up the stack.
    for deep in ["[".repeat(60_000), "{\"a\":".repeat(12_000)] {
        assert!(Grant::parse(&deep).is_err());
    }
}

#[test]
fn garbage_is_refused() {
    for end in 0..FULL.len() {
        let start = &FULL[..end];
        assert!(Grant::parse(start).is_err(), "{start}");
        allows_nothing(&Grant::parse(start).unwrap_or_default(), NOW);
    }
    let mut random = Random(7);
    let pieces = [
        "{",
        "}",
        "[",
        "]",
        ":",
        ",",
        "\"",
        "\"preset\"",
        "\"free\"",
        "null",
        "1e999",
        "-",
        "\\u",
        "é",
        " ",
        "\0",
    ];
    for _ in 0..50_000 {
        let text: String = (0..random.below(12)).map(|_| random.pick(&pieces)).collect();
        // `{"preset":"free"}` can come out of this, and little else.
        if let Ok(grant) = Grant::parse(&text) {
            assert_eq!(grant, Grant::parse(r#"{ "preset": "free" }"#).unwrap(), "{text}");
        }
    }
    // One byte changed: refused, or still a grant that can be written and read.
    let mut taken = 0;
    for _ in 0..50_000 {
        let mut bytes = FULL.as_bytes().to_vec();
        let i = random.below(bytes.len());
        bytes[i] = random.below(256) as u8;
        let Ok(text) = String::from_utf8(bytes) else { continue };
        if let Ok(grant) = Grant::parse(&text) {
            assert_eq!(grant, Grant::parse(&grant.to_json().to_string()).unwrap());
            taken += 1;
        }
    }
    assert!(taken > 100, "{taken}");
}

/* -------------------------------- networks ------------------------------- */

#[test]
fn from_where_requests_come() {
    let from = |networks: Json, ip: &str| {
        grant(json!({ "preset": "read", "from": networks })).allows_from(ip.parse().unwrap())
    };
    for (network, ip, expected) in [
        ("203.0.113.0/24", "203.0.113.0", true),
        ("203.0.113.0/24", "203.0.113.255", true),
        ("203.0.113.0/24", "203.0.112.255", false),
        ("203.0.113.0/24", "203.0.114.0", false),
        ("203.0.113.0/24", "::ffff:203.0.113.9", true),
        ("203.0.113.0/24", "::ffff:203.0.114.9", false),
        // Not mapped: IPv6 addresses of whoever has them.
        ("203.0.113.0/24", "::203.0.113.9", false),
        ("203.0.113.0/24", "64:ff9b::203.0.113.9", false),
        ("::ffff:203.0.113.0/120", "203.0.113.9", true),
        ("::ffff:203.0.113.0/120", "::ffff:203.0.113.9", true),
        ("::ffff:203.0.113.0/120", "203.0.114.9", false),
        ("::ffff:0:0/96", "198.51.100.1", true),
        ("::ffff:0:0/96", "2001:db8::1", false),
        ("203.0.113.7", "203.0.113.7", true),
        ("203.0.113.7", "203.0.113.6", false),
        ("203.0.113.6/31", "203.0.113.7", true),
        ("203.0.113.6/31", "203.0.113.8", false),
        ("128.0.0.0/1", "255.0.0.1", true),
        ("128.0.0.0/1", "127.0.0.1", false),
        ("0.0.0.0/0", "198.51.100.1", true),
        ("0.0.0.0/0", "2001:db8::1", false),
        ("::/0", "2001:db8::1", true),
        ("::/0", "198.51.100.1", false),
        ("::/0", "::ffff:198.51.100.1", false),
        ("2001:db8::/33", "2001:db8:7fff::1", true),
        ("2001:db8::/33", "2001:db8:8000::1", false),
        ("2001:db8::1/128", "2001:db8::1", true),
        ("2001:db8::1/128", "2001:db8::2", false),
    ] {
        assert_eq!(from(json!([network]), ip), expected, "{ip} in {network}");
    }
    assert!(from(json!(["192.0.2.1", "2001:db8::/32"]), "2001:db8::5"));
    assert!(!from(json!([]), "192.0.2.1"), "written, but empty");
}

#[test]
fn bad_networks() {
    for network in [
        "",
        "/",
        "/24",
        "203.0.113.0/",
        "203.0.113.0/33",
        "203.0.113.0/-1",
        "203.0.113.0/+24",
        "203.0.113.0/024",
        "203.0.113.0/24/24",
        "203.0.113.0/256",
        "203.0.113.0/280",
        " 203.0.113.0/24",
        "203.0.113.0 /24",
        "203.0.113/24",
        "203.0.113.010",
        "0x7f.0.0.1",
        "203.0.113.5/24",
        "0.0.0.1/0",
        "2001:db8::/129",
        "2001:db8::1/64",
        "::1/0",
        "fe80::1%eth0",
        "[::1]",
        "::ffff:203.0.113.0/24",
        "::ffff:203.0.113.1/120",
        "localhost",
        "*",
        "203.0.113.0/255.255.255.0",
    ] {
        assert!(refused(json!({ "preset": "read", "from": [network] })).starts_with("from[0]"), "{network}");
    }
}

/* --------------------------------- dates --------------------------------- */

#[test]
fn dates() {
    for (text, expected) in [
        ("1970-01-01", 0),
        ("1970-01-01T00:00:00.001Z", 1),
        ("1970-01-01T00:00:00.0019Z", 1),
        ("1970-01-01T00:00:00.5Z", 500),
        ("1972-02-29", 68_169_600_000),
        ("2000-02-29", 951_782_400_000),
        ("2000-03-01", 951_868_800_000),
        ("2001-09-09T01:46:40Z", 1_000_000_000_000),
        ("2026-12-25T18:00:00Z", NOW),
        ("2026-12-25T18:00:00+00:00", NOW),
        ("2026-12-25T18:00:00.000Z", NOW),
        ("2027-03-25", 1_805_932_800_000),
        ("2027-03-25T00:00:00Z", 1_805_932_800_000),
        ("2038-01-19T03:14:08Z", 2_147_483_648_000),
        ("2100-03-01", 4_107_542_400_000),
        ("9999-12-31T23:59:59.999Z", 253_402_300_799_999),
    ] {
        assert_eq!(parse_date(text), Some(expected), "{text}");
    }
    for text in [
        "",
        "T",
        "Z",
        "2027",
        "2027-03",
        "2027-3-25",
        "27-03-25",
        "02027-03-25",
        "2027/03/25",
        "2027-03-25Z",
        "2027-03-25T",
        "2027-00-10",
        "2027-13-01",
        "2027-01-00",
        "2027-01-32",
        "2027-04-31",
        "2027-02-29",
        "2100-02-29",
        "2028-02-30",
        "1969-12-31",
        "0000-01-01",
        "-2027-03-25",
        "+2027-03-25",
        "2027-03-25-01",
        "2027-03-25 18:00:00Z",
        "2027-03-25T18:00:00",
        "2027-03-25T18:00Z",
        "2027-03-25T24:00:00Z",
        "2027-03-25T18:60:00Z",
        "2027-03-25T18:00:60Z",
        "2027-03-25T18:00:00+08:00",
        "2027-03-25T18:00:00-00:00",
        "2027-03-25T18:00:00ZZ",
        "2027-03-25T18:00:00.Z",
        "2027-03-25T18:00:00.0000000001Z",
        "2027-03-25T18:00:00,5Z",
        "2027-03-25T+8:00:00Z",
        "2027-03-25t18:00:00z",
        " 2027-03-25",
        "2027-03-25 ",
        "２０２７-03-25",
        "2027-03-25T18:00:00.é",
        "2027-03-25T18:00:00é",
    ] {
        assert_eq!(parse_date(text), None, "{text}");
    }
}

/// Every day until 2400, counted one by one, there and back.
#[test]
fn every_day() {
    let mut start = 0;
    for year in 1970..=2400 {
        let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
        let months = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        for (month, days) in months.into_iter().enumerate() {
            for day in 1..=31 {
                let text = format!("{year}-{:02}-{day:02}", month + 1);
                if day > days {
                    assert_eq!(parse_date(&text), None, "{text}");
                    continue;
                }
                assert_eq!(parse_date(&text), Some(start), "{text}");
                let json = json!({ "preset": "read", "expires": format!("{text}T23:59:59.999Z") });
                assert_eq!(grant(json.clone()).to_json()["expires"], json["expires"]);
                start += 86_400_000;
            }
        }
    }
}

/* --------------------------------- limiter ------------------------------- */

#[test]
fn so_many_calls_in_a_minute() {
    let limiter = Limiter::new();
    for i in 0..3 {
        assert_eq!(limiter.take("a", 3, NOW + i * 10_000), Ok(()));
    }
    assert_eq!(limiter.take("a", 3, NOW + 20_000), Err(40));
    assert_eq!(limiter.take("a", 3, NOW + 59_999), Err(1));
    assert_eq!(limiter.take("b", 3, NOW + 59_999), Ok(()), "each has its own");
    assert_eq!(limiter.take("a", 3, NOW + 60_000), Ok(()), "refused ones did not count");
    assert_eq!(limiter.take("a", 3, NOW + 60_000), Err(10));
    // Set lower by the user: at once, and only until enough are over.
    assert_eq!(limiter.take("a", 1, NOW + 70_000), Err(50));
    assert_eq!(limiter.take("a", 1, NOW + 120_000), Ok(()));
    assert_eq!(limiter.take("a", 0, NOW + 999_999), Err(60));
}

#[test]
fn a_clock_that_jumps() {
    let limiter = Limiter::new();
    assert_eq!(limiter.take("a", 1, NOW), Ok(()));
    assert_eq!(limiter.take("a", 1, NOW - 1_000_000_000), Err(60));
    assert_eq!(limiter.take("a", 1, NOW - 1_000_000_000 + 60_000), Ok(()), "not for days");
    for now in [i64::MIN, i64::MAX, 0, i64::MIN, i64::MAX] {
        let _ = limiter.take("a", 1, now);
    }
    // No clock at all: so many calls, and then none until there is one.
    let limiter = Limiter::new();
    assert_eq!(limiter.take("a", 2, i64::MAX), Ok(()));
    assert_eq!(limiter.take("a", 2, i64::MAX), Ok(()));
    assert_eq!(limiter.take("a", 2, i64::MAX), Err(60));
    assert_eq!(limiter.take("a", 2, NOW), Err(60));
    assert_eq!(limiter.take("a", 2, NOW + 60_000), Ok(()));
}

#[test]
fn never_more_than_allowed_in_any_minute() {
    let limiter = Limiter::new();
    let mut random = Random(8);
    let (mut now, mut taken) = (NOW, Vec::new());
    for _ in 0..20_000 {
        now += random.below(3000) as i64;
        let recent = taken.iter().rev().take_while(|at| now - **at < 60_000).count();
        match limiter.take("a", 20, now) {
            Ok(()) => {
                assert!(recent < 20);
                taken.push(now);
            }
            Err(wait) => {
                assert!(recent == 20 && (1..=60).contains(&wait));
                let free = taken[taken.len() - 20] + 60_000;
                let after = now + i64::from(wait) * 1000;
                assert!(after >= free && after - 1000 < free, "neither too early nor too late");
            }
        }
    }
    assert!(taken.len() > 1000);
}

#[test]
fn many_agents() {
    let limiter = Limiter::new();
    for i in 0..1024 {
        assert_eq!(limiter.take(&i.to_string(), 1, NOW), Ok(()));
    }
    assert_eq!(limiter.take("new", 1, NOW + 1), Err(60), "no room");
    assert_eq!(limiter.take("7", 1, NOW + 1), Err(60), "and nobody was forgotten");
    assert_eq!(limiter.take("7", 1, NOW + 60_000), Ok(()));
    assert_eq!(limiter.take("new", 1, NOW + 60_000), Ok(()));
    assert_eq!(limiter.take("7", 1, NOW + 60_001), Err(60), "those in use stay");
}

/// Does not compile with an action that is new: it belongs into `EXPECTED`, with
/// `No` three times.
#[test]
fn every_action_is_in_the_table() {
    for (action, ..) in EXPECTED {
        match action {
            Read | HistoryRead | FilesRead | ItemsCreate | ItemsFlags | ItemsMove | ItemsTrash | ItemsErase
            | FoldersManage | BlocksAppend | BlocksEdit | BlocksReplaceAll | FilesAdd | HistorySave
            | HistoryRestore | HistoryDelete | ContextRead | MemoryWrite | ContextWrite | ContextStart
            | Own(_) => {}
        }
    }
    let names: BTreeSet<&str> = EXPECTED.iter().map(|row| row.1).collect();
    assert_eq!(names.len(), EXPECTED.len());
}
