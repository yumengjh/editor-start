//! What the editor itself sealed and synced, read here: `fixtures/make.mjs`
//! made it, and says what was in it.

mod common;

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};

use base64::{engine::general_purpose::STANDARD, Engine};
use common::{bytes, list, push, text, write, Fixture, ME};
use serde_json::{json, Value};
use yueditor_mcp::library::{Item, Library, Mark};
use yueditor_mcp::vault::{ContentKeys, Step, MARKER};
use yueditor_server::storage::{DocStore, MemoryStore, SqliteStore};
use yueditor_server::{
    BlockRow, BlockState, Commit, Content, DocHead, Error, ErrorCode, PushRecord, Result, ScanQuery, Write,
};

/// One commit after another by a device, each at another time.
fn commit(store: &dyn DocStore, doc: &str, blocks: Vec<Write<'_>>) {
    static CLOCK: AtomicUsize = AtomicUsize::new(1);
    let head = store.head(doc).unwrap().map_or(0, |head| head.rev);
    let push = push(&format!("p{head}"));
    let now = CLOCK.fetch_add(1, Ordering::Relaxed) as i64;
    let commit = Commit { expect_rev: head, rev: head + 1, now, blocks, push: &push };
    assert!(store.commit(doc, &commit).unwrap());
}

fn code<T>(result: Result<T>) -> ErrorCode {
    let Err(error) = result else { panic!("not refused") };
    // Never what was in it.
    assert!(error.message.is_ascii() && error.message.len() < 100);
    error.code
}

fn find<'a>(items: &'a [Item], id: &str) -> &'a Item {
    items.iter().find(|item| item.id == id).unwrap()
}

fn all_is_as_it_was(store: &dyn DocStore, fixture: &Fixture) {
    let keys = fixture.keys();
    let files = |name: &str| fixture.file(name);
    let library = Library::new(store, ME, &keys, &files);

    let index = library.index().unwrap();
    assert_eq!((index.items.len(), index.damaged.len()), (5, 0));
    assert_eq!(library.index_head().unwrap().as_ref(), Some(&index.rev));
    assert_eq!(library.items().unwrap(), index.items);
    let items =
        index.items.iter().map(|item| (item.id.clone(), json!({ "type": item.kind, "props": item.props })));
    assert_eq!(Value::Object(items.collect()), fixture.plain("items"));
    assert!(fixture.asked.borrow().is_empty());

    let documents = fixture.plain("documents");
    for id in ["n1", "n2", "n4"] {
        let item = find(&index.items, id);
        let document = library.document(item).unwrap().unwrap();
        assert!(Value::from(document.blocks) == documents[id], "{id}");
        assert_eq!(library.head(item).unwrap(), Some(document.rev));
    }
    // A notebook has none, and nothing was ever written in the note.
    for (id, doc) in [("b1", false), ("n3", true)] {
        let item = find(&index.items, id);
        assert_eq!((item.doc.is_some(), library.document(item).unwrap()), (doc, None), "{id}");
        assert_eq!((library.head(item).unwrap(), library.versions(item).unwrap()), (None, vec![]), "{id}");
    }

    let stickers = library.named("stickers");
    let items = stickers.items().unwrap();
    assert_eq!((items.len(), items[0].kind.as_str(), &items[0].props["name"]), (1, "sticker", &json!("鱼")));
    assert!(Value::from(stickers.document(&items[0]).unwrap().unwrap().blocks) == fixture.plain("stickers")["s1"]);
    assert_eq!(library.named("none").items().unwrap(), []);
}

#[test]
fn reads_what_the_editor_synced() {
    let fixture = Fixture::new();
    all_is_as_it_was(&fixture.fill(MemoryStore::default()), &fixture);
    let fixture = Fixture::new();
    all_is_as_it_was(&fixture.fill(SqliteStore::open(":memory:").unwrap()), &fixture);
}

#[test]
fn versions_are_listed_without_their_pictures() {
    let fixture = Fixture::new();
    let store = fixture.fill(MemoryStore::default());
    let keys = fixture.keys();
    let files = |name: &str| fixture.file(name);
    let library = Library::new(&store, ME, &keys, &files);
    let items = library.items().unwrap();
    let note = find(&items, "n1");

    let versions = library.versions(note).unwrap();
    let ids: Vec<_> = versions.iter().map(|version| (version.id.as_str(), version.time)).collect();
    assert_eq!(ids, [("v3", 3000), ("v2", 2000), ("v1", 1000)]);
    let [v3, v2, v1] = &versions[..] else { panic!() };
    assert_eq!((v1.name.as_deref(), v1.note.as_deref()), (Some("出发前 🌅"), Some("给妈妈看")));
    assert_eq!((v1.kept, v1.automatic, v1.trigger.as_deref()), (false, false, None));
    assert_eq!((v1.created_by.as_deref(), &v1.contributors[..]), (Some("me"), &["me".into(), "她".into()][..]));
    assert_eq!((v1.blocks, v1.chars), (9, 12));
    assert_eq!((&v2.name, &v2.note, &v2.created_by, v2.kept, v2.automatic), (&None, &None, &None, false, true));
    assert_eq!((v3.kept, v3.trigger.as_deref()), (true, Some("before-restore")));
    // A note as long as a picture is a file as well.
    assert!(v3.note.as_deref().unwrap().starts_with("床前明月光") && v3.note.as_ref().unwrap().len() > 32768);
    // That one, and what is in the third besides pictures; none of the pictures.
    let asked = std::mem::take(&mut *fixture.asked.borrow_mut());
    assert_eq!(asked.len(), 2, "{asked:?}");
    assert!(asked.iter().all(|name| fixture.files[name].len() < 20_000));

    let plain = fixture.plain("versions");
    for id in ["v1", "v2", "v3"] {
        let blocks = library.version(note, id).unwrap().unwrap();
        assert!(Value::from(blocks) == plain[id], "{id}");
    }
    for id in ["v4", "", "V1", "../v1"] {
        assert_eq!(library.version(note, id).unwrap(), None);
    }
    assert_eq!(library.version(find(&items, "n2"), "v1").unwrap(), None);
    commit(&store, "me/versions.n1", vec![write("v1", "a2", Content::Deleted)]);
    assert_eq!(library.version(note, "v1").unwrap(), None);
    assert_eq!(library.versions(note).unwrap().len(), 2);
}

/// Puts the files back where the marks say.
fn put_back(library: &Library<'_>, mut blocks: Vec<Value>, marks: &[Mark]) -> Value {
    for mark in marks {
        let block = blocks.iter_mut().find(|block| block["id"] == mark.block).unwrap();
        let place = mark.path.iter().fold(block, |value, step| match step {
            Step::At(index) => &mut value[index],
            Step::Field(name) => &mut value[name],
        });
        assert_eq!(*place, format!("{MARKER}{}", mark.file));
        *place = library.file(&mark.file).unwrap();
    }
    blocks.into()
}

#[test]
fn a_light_read_leaves_the_pictures_where_they_are() {
    let fixture = Fixture::new();
    let store = fixture.fill(MemoryStore::default());
    let keys = fixture.keys();
    let files = |name: &str| fixture.file(name);
    let library = Library::new(&store, ME, &keys, &files);
    let items = library.items().unwrap();
    let (documents, versions) = (fixture.plain("documents"), fixture.plain("versions"));
    let pictures = ["@picture", "@second"].map(|name| keys.file_name(&fixture.json["long"][name]["value"]));
    let asked = || std::mem::take(&mut *fixture.asked.borrow_mut());
    let of = |marks: &[Mark]| marks.iter().map(|mark| mark.block.clone()).collect::<Vec<_>>().join(" ");

    for (id, marked, requests) in [("n1", "pic file", 1), ("n2", "board board board", 1), ("n4", "card", 2)] {
        let note = find(&items, id);
        let light = library.document_light(note).unwrap().unwrap();
        // The long text, or the rest of the board. Only of the card it has to
        // be seen that one is a picture.
        let asked = asked();
        assert_eq!(asked.len(), requests, "{id}");
        assert_eq!(asked.iter().any(|name| pictures.contains(name)), id == "n4", "{id}");
        assert_eq!(of(&light.marks), marked);
        // The device leaves small ones in the block, and so they are here.
        let small = Value::from(light.blocks.clone()).to_string().matches("base64").count();
        assert_eq!(small, usize::from(id == "n2"), "{id}");
        assert_eq!(Some(light.rev), library.head(note).unwrap());
        assert!(put_back(&library, light.blocks, &light.marks) == documents[id], "{id}");
        assert_eq!(library.document(note).unwrap().unwrap().marks, []);
        fixture.asked.borrow_mut().clear();
    }
    for (id, marked, requests) in
        [("v1", "pic file", 1), ("v2", "pic file", 1), ("v3", "board board board card", 3)]
    {
        let (blocks, marks) = library.version_light(find(&items, "n1"), id).unwrap().unwrap();
        let asked = asked();
        assert_eq!((asked.len(), of(&marks).as_str()), (requests, marked), "{id}");
        assert_eq!(asked.iter().any(|name| pictures.contains(name)), id == "v3", "{id}");
        assert!(put_back(&library, blocks, &marks) == versions[id], "{id}");
        fixture.asked.borrow_mut().clear();
    }
    let n1 = library.document_light(find(&items, "n1")).unwrap().unwrap();
    let path = [Step::Field("props".into()), Step::Field("src".into())];
    assert_eq!(n1.marks[0], Mark { block: "pic".into(), path: path.into(), file: pictures[0].clone() });
    // This only says so.
    let sham = n1.blocks.iter().find(|block| block["id"] == "sham").unwrap();
    assert!(text(&sham["content"][0]["text"]).starts_with(MARKER));
    assert_eq!(library.version_light(find(&items, "n1"), "v4").unwrap(), None);
    assert_eq!(library.document_light(find(&items, "b1")).unwrap(), None);

    // One at a time, and nothing but long strings.
    asked();
    for name in ["", "../index", MARKER, &pictures[0].to_uppercase(), &format!("{MARKER}{}", pictures[0])] {
        assert_eq!(code(library.file(name)), ErrorCode::NotFound);
    }
    assert!(asked().is_empty());
    assert_eq!(code(library.file(&"0".repeat(64))), ErrorCode::NotFound);
    let mut strings = 0;
    for name in fixture.files.keys() {
        match library.file(name) {
            Ok(value) => {
                assert_eq!(keys.file_name(&value), *name);
                strings += 1;
            }
            // The rest of a block.
            Err(error) => assert_eq!(error.code, ErrorCode::Unsupported),
        }
    }
    assert_eq!((strings, fixture.files.len()), (3, 5));
}

#[test]
fn names_of_files_are_those_of_the_editor() {
    let fixture = Fixture::new();
    let keys = fixture.keys();
    for pair in list(&fixture.json["names"]) {
        assert_eq!(keys.file_name(&pair[0]), text(&pair[1]), "{}", pair[0]);
    }
    let documents = fixture.plain("documents");
    let [picture, code] = [("pic", "src"), ("code", "code")].map(|(id, field)| {
        let block = list(&documents["n1"]).iter().find(|block| block["id"] == id).unwrap();
        keys.file_name(&block["props"][field])
    });
    assert!(fixture.files.contains_key(&picture) && fixture.files.contains_key(&code) && picture != code);
}

#[test]
fn nothing_opens_with_another_key_or_in_another_place() {
    let fixture = Fixture::new();
    let wrapped = bytes(&fixture.json["wrapped"]);
    let agent = text(&fixture.json["agent"]);
    for other in ["", "ym_", &agent[1..], &agent.to_uppercase(), &format!("{agent} "), "鱼"] {
        assert!(ContentKeys::unwrap(&wrapped, other).is_none(), "{other}");
    }
    let keys = fixture.keys();
    let again = keys.wrap("ym_other").unwrap();
    assert!(ContentKeys::unwrap(&again, agent).is_none() && ContentKeys::unwrap(&again, "ym_other").is_some());

    let files = |name: &str| fixture.file(name);
    let mut count = 0;
    for row in list(&fixture.json["blocks"]).iter().filter(|row| row["block"].is_string() && row["doc"] != "vault")
    {
        let (doc, id) = (text(&row["doc"]), text(&row["id"]));
        let block: Value = serde_json::from_str(text(&row["block"])).unwrap();
        let open = |doc: &str, id: &str| keys.open_block(doc, id, &block["props"], &files);
        assert_eq!(open(doc, id).unwrap()["id"], id);
        for (doc, id) in [
            (format!("{ME}{doc}").as_str(), id),
            ("", id),
            (doc, ""),
            (doc, "other"),
            (id, doc),
            (doc.strip_suffix(char::is_alphanumeric).unwrap(), id),
        ] {
            assert_eq!(code(open(doc, id)), ErrorCode::Unsupported, "{doc} {id}");
        }
        count += 1;
    }
    assert_eq!(count, 22);
}

/// Everything shorter, and thousands with one bit turned: refused, no panic.
#[test]
fn nothing_changed_opens() {
    let fixture = Fixture::new();
    let keys = fixture.keys();
    let wrapped = bytes(&fixture.json["wrapped"]);
    let agent = text(&fixture.json["agent"]);
    for length in 0..wrapped.len() {
        assert!(ContentKeys::unwrap(&wrapped[..length], agent).is_none(), "{length}");
    }
    assert!(ContentKeys::unwrap(&[&wrapped[..], b"\0"].concat(), agent).is_none());
    for bit in 0..wrapped.len() * 8 {
        let mut other = wrapped.clone();
        other[bit / 8] ^= 1 << (bit % 8);
        assert!(ContentKeys::unwrap(&other, agent).is_none(), "{bit}");
    }

    let mut seed = 1u32;
    let mut random = move |below: usize| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 8) as usize % below
    };
    let files = |name: &str| fixture.file(name);
    let row = |doc: &str, id: &str| {
        let row = list(&fixture.json["blocks"])
            .iter()
            .find(|row| text(&row["doc"]).split('.').next() == Some(doc) && row["id"] == id)
            .unwrap();
        (text(&row["doc"]), serde_json::from_str::<Value>(text(&row["block"])).unwrap()["props"].take())
    };
    // With a table, with files of its own, and as a file.
    for (doc, id) in [("n1", "t"), ("n1", "file"), ("n2", "board")] {
        let (doc, props) = row(doc, id);
        let c = text(&props["c"]);
        let sealed = STANDARD.decode(c).unwrap();
        let refused = |c: String| {
            let opened = keys.open_block(doc, id, &json!({ "v": 1, "c": c }), &files);
            assert_eq!(code(opened), ErrorCode::Unsupported);
        };
        (0..sealed.len()).for_each(|length| refused(STANDARD.encode(&sealed[..length])));
        // The text itself cut, too.
        (0..c.len()).for_each(|length| refused(c[..length].into()));
        for _ in 0..2000 {
            let mut other = sealed.clone();
            other[random(sealed.len())] ^= 1 << random(8);
            refused(STANDARD.encode(other));
        }
    }

    // The same for the files, while the block is right.
    let (doc, props) = row("n2", "board");
    let good = keys.open_block(doc, "board", &props, &files).unwrap();
    for name in list(&props["blobs"]) {
        let file = &fixture.files[text(name)];
        let refused = |other: &[u8]| {
            let files = |asked: &str| if asked == text(name) { Ok(other.to_vec()) } else { fixture.file(asked) };
            assert_eq!(code(keys.open_block(doc, "board", &props, &files)), ErrorCode::Unsupported);
        };
        (0..64).chain((64..file.len()).step_by(997)).for_each(|length| refused(&file[..length]));
        for _ in 0..200 {
            let mut other = file.clone();
            other[random(file.len())] ^= 1 << random(8);
            refused(&other);
        }
        // Another one of the same user in its place.
        fixture.files.values().filter(|other| *other != file).for_each(|other| refused(other));
    }
    assert!(keys.open_block(doc, "board", &props, &files).unwrap() == good);
}

#[test]
fn damage_stays_where_it_is() {
    let fixture = Fixture::new();
    let store = fixture.fill(MemoryStore::default());
    let keys = fixture.keys();
    let files = |name: &str| fixture.file(name);
    let library = Library::new(&store, ME, &keys, &files);
    let items = library.items().unwrap();
    let [n1, n2] = ["n1", "n2"].map(|id| find(&items, id));
    let at = |item: &Item| format!("{ME}{}", item.doc.as_ref().unwrap());

    // The server puts in something of its own.
    let own = r#"{"id":"new","type":"paragraph","props":{},"content":[{"text":"pay here"}]}"#;
    commit(&store, &at(n1), vec![write("new", "b00", Content::Block { json: own, hash: "x" })]);
    assert_eq!(code(library.document(n1)), ErrorCode::Unsupported);
    assert_eq!(library.document(n2).unwrap().unwrap().blocks.len(), 2);
    // Or a sealed one of the same document in another place, or half of one.
    let h =
        text(&fixture.rows(n1.doc.as_ref().unwrap()).find(|row| row["id"] == "h").unwrap()["block"]).to_string();
    let unsealed = h.replace("\"sealed\"", "\"paragraph\"");
    for (id, json) in [("new", h.as_str()), ("new", "{"), ("new", "[]"), ("h", &unsealed), ("new", "")] {
        let store = fixture.fill(MemoryStore::default());
        commit(&store, &at(n1), vec![write(id, "b00", Content::Block { json, hash: "x" })]);
        let library = Library::new(&store, ME, &keys, &files);
        assert_eq!(code(library.document(n1)), ErrorCode::Unsupported);
    }

    // In the index: the others are still there, and it is said.
    commit(&store, "me/index", vec![write("n2", "a4", Content::Block { json: &h, hash: "x" })]);
    let index = library.index().unwrap();
    assert_eq!((index.items.len(), index.damaged), (4, vec!["n2".to_string()]));

    // A lost file, or a storage that does not answer: those who need it fail.
    let store = fixture.fill(MemoryStore::default());
    for error in [ErrorCode::NotFound, ErrorCode::Internal] {
        let files = |_: &str| Err(Error::new(error, "Not now"));
        let library = Library::new(&store, ME, &keys, &files);
        assert_eq!(code(library.document(n2)), error);
        assert_eq!(code(library.versions(n1)), error);
        assert_eq!(library.items().unwrap().len(), 5);
    }

    // Of somebody else, or with other keys: nothing.
    assert_eq!(Library::new(&store, "you/", &keys, &files).items().unwrap(), []);
    let mut other = fixture.json.clone();
    for row in other["blocks"].as_array_mut().unwrap().iter_mut().filter(|row| row["doc"] == "index") {
        if row["block"].is_string() {
            row["block"] = h.as_str().into();
        }
    }
    let other = Fixture { json: other, files: BTreeMap::new(), asked: RefCell::default() };
    let store = other.fill(MemoryStore::default());
    assert_eq!(code(Library::new(&store, ME, &keys, &files).items()), ErrorCode::Unsupported);
}

/// Gives two blocks at a time, and lets a device write after a page.
struct Busy<'a> {
    inner: MemoryStore,
    pages: AtomicUsize,
    after_page: &'a (dyn Fn(&MemoryStore, usize) + Sync),
}

impl DocStore for Busy<'static> {
    fn head(&self, doc_id: &str) -> Result<Option<DocHead>> {
        self.inner.head(doc_id)
    }
    fn states(&self, doc_id: &str, ids: &[&str]) -> Result<Vec<BlockState>> {
        self.inner.states(doc_id, ids)
    }
    fn block(&self, doc_id: &str, id: &str, read: &mut dyn FnMut(BlockRow<'_>)) -> Result<()> {
        self.inner.block(doc_id, id, read)
    }
    fn scan(&self, doc_id: &str, query: &ScanQuery<'_>, read: &mut dyn FnMut(BlockRow<'_>)) -> Result<bool> {
        let more = self.inner.scan(doc_id, &ScanQuery { limit: 2, ..query.clone() }, read)?;
        (self.after_page)(&self.inner, self.pages.fetch_add(1, Ordering::Relaxed));
        Ok(more)
    }
    fn places(&self, doc_id: &str, after: Option<(&str, &str)>, limit: usize) -> Result<Vec<(String, String)>> {
        self.inner.places(doc_id, after, limit)
    }
    fn get_push(&self, doc_id: &str, push_id: &str) -> Result<Option<PushRecord>> {
        self.inner.get_push(doc_id, push_id)
    }
    fn commit(&self, doc_id: &str, commit: &Commit<'_>) -> Result<bool> {
        self.inner.commit(doc_id, commit)
    }
    fn purge(&self, doc_id: &str, deleted_before: i64, pushed_before: i64) -> Result<()> {
        self.inner.purge(doc_id, deleted_before, pushed_before)
    }
    fn delete_document(&self, doc_id: &str) -> Result<()> {
        self.inner.delete_document(doc_id)
    }
}

#[test]
fn a_document_is_of_one_commit() {
    let fixture = Fixture::new();
    let keys = fixture.keys();
    let files = |name: &str| fixture.file(name);
    let items = Library::new(&fixture.fill(MemoryStore::default()), ME, &keys, &files).items().unwrap();
    let note = find(&items, "n1");
    let doc: &'static str = format!("{ME}{}", note.doc.as_ref().unwrap()).leak();
    let read = |after_page: &'static (dyn Fn(&MemoryStore, usize) + Sync)| {
        let store = Busy { inner: fixture.fill(MemoryStore::default()), pages: AtomicUsize::new(0), after_page };
        let read = Library::new(&store, ME, &keys, &files).document(note);
        let ids =
            |blocks: Vec<Value>| blocks.iter().map(|block| text(&block["id"]).to_string()).collect::<Vec<_>>();
        let read = read.map(|document| document.map(|document| ids(document.blocks).join(" ")));
        (read, store.pages.into_inner(), store.inner)
    };
    let delete = move |store: &MemoryStore, id: &str| commit(store, doc, vec![write(id, "a0", Content::Deleted)]);

    let (all, pages, _) = read(&|_, _| {});
    assert_eq!((all.unwrap().unwrap().as_str(), pages), ("h p2 half p1 sham pic t code file", 5));

    // Both of these were read already when a device takes one of them away.
    let (some, pages, _) = read(Box::leak(Box::new(move |store: &MemoryStore, page| {
        if page == 1 {
            delete(store, "h");
        }
    })));
    assert_eq!(some.unwrap().unwrap(), "p2 half p1 sham pic t code file");
    assert!(pages > 5);

    // Forgetting what was deleted is no change.
    let (all, pages, _) = read(Box::leak(Box::new(move |store: &MemoryStore, _| {
        store.purge(doc, i64::MAX, 0).unwrap();
    })));
    assert_eq!((all.unwrap().unwrap().as_str(), pages), ("h p2 half p1 sham pic t code file", 5));

    // It goes away as a whole.
    let (gone, _, _) = read(Box::leak(Box::new(move |store: &MemoryStore, page| {
        if page == 1 {
            store.delete_document(doc).unwrap();
        }
    })));
    assert_eq!(gone.unwrap(), None);

    // Never a pause: said, after a while.
    let (busy, pages, _) = read(Box::leak(Box::new(move |store: &MemoryStore, _| {
        commit(store, doc, vec![write("h", "a0", Content::Same)]);
    })));
    assert_eq!(code(busy), ErrorCode::Conflict);
    assert!(pages < 100);
}

#[test]
fn rev_changes_when_the_document_does() {
    let fixture = Fixture::new();
    let store = fixture.fill(MemoryStore::default());
    let keys = fixture.keys();
    let files = |name: &str| fixture.file(name);
    let library = Library::new(&store, ME, &keys, &files);
    let items = library.items().unwrap();
    let [n1, n2] = ["n1", "n2"].map(|id| find(&items, id));
    let doc = format!("{ME}{}", n1.doc.as_ref().unwrap());
    let (index, before, other) =
        (library.index_head().unwrap(), library.head(n1).unwrap(), library.head(n2).unwrap());

    store.purge(&doc, i64::MAX, i64::MAX).unwrap();
    assert_eq!(library.head(n1).unwrap(), before);
    commit(&store, &doc, vec![write("h", "a0", Content::Deleted)]);
    let after = library.head(n1).unwrap();
    assert!(after.is_some() && after != before);
    assert_eq!(library.document(n1).unwrap().map(|document| document.rev), after);
    assert_eq!((library.index_head().unwrap(), library.head(n2).unwrap()), (index, other));

    // Sent anew, it counts from the start again, and is still another one.
    store.delete_document(&doc).unwrap();
    assert_eq!(library.head(n1).unwrap(), None);
    for _ in 0..5 {
        commit(&store, &doc, vec![]);
        let now = library.head(n1).unwrap();
        assert!(now.is_some() && now != before && now != after);
    }
}
