//! The core of the editor in QuickJS gives what it gives in Node
//! (`js/fixture.json`, made by `js/fixture.mjs`), and gets over anything.

use std::time::{Duration, Instant};

use serde_json::{json, Value as Json};
use sha2::{Digest, Sha256};
use yueditor_mcp::script::{self, Edited, Heading, Made, Script};
use yueditor_server::ErrorCode;

fn script() -> Script {
    Script::new(None).unwrap()
}

fn fixture() -> Json {
    serde_json::from_str(include_str!("../js/fixture.json")).unwrap()
}

fn blocks(value: &Json) -> &[Json] {
    value.as_array().unwrap()
}

fn paragraph(id: &str, text: &str) -> Json {
    json!({ "id": id, "type": "paragraph", "props": {}, "content": [{ "text": text }] })
}

/// Everything there is about a document, in the shape of the fixture.
fn everything(script: &Script, before: &[Json], after: &[Json]) -> Json {
    let pieces = script.markdown(before).unwrap();
    let texts = script.text(before).unwrap();
    for ((block, piece), (id, _)) in before.iter().zip(&pieces).zip(&texts) {
        assert_eq!((&block["id"], &block["type"]), (&json!(piece.id), &json!(piece.kind)));
        assert_eq!(piece.id, *id);
    }
    let count = script.count(before).unwrap();
    let outline = script.outline(before).unwrap();
    json!({
        "markdown": pieces.into_iter().map(|piece| piece.markdown).collect::<String>(),
        "text": texts.into_iter().map(|(_, text)| text).collect::<Vec<_>>(),
        "outline": outline.into_iter()
            .map(|Heading { id, level, text }| json!({ "id": id, "level": level, "text": text }))
            .collect::<Vec<_>>(),
        "count": { "words": count.words, "chars": count.characters },
        "html": script.html(before).unwrap(),
        "changes": script.compare(before, after).unwrap(),
    })
}

/// Shows only where they begin to differ.
fn assert_same(found: &Json, expected: &Json, what: &str) {
    let (found, expected) = (found.to_string(), expected.to_string());
    let from = found.chars().zip(expected.chars()).take_while(|(a, b)| a == b).count().saturating_sub(40);
    let part = |text: &str| text.chars().skip(from).take(160).collect::<String>();
    assert!(found == expected, "{what}\n   found {}\nexpected {}", part(&found), part(&expected));
}

#[test]
fn the_same_as_in_node() {
    let script = script();
    for document in blocks(&fixture()["documents"]) {
        let found = everything(&script, blocks(&document["before"]), blocks(&document["after"]));
        for (name, expected) in document["expected"].as_object().unwrap() {
            assert_same(&found[name], expected, &format!("{name} of {}", document["name"]));
        }
    }
}

/// The document of the fixture that is in it only once.
fn long(side: &str) -> Vec<Json> {
    let fixture = fixture();
    let times = fixture["long"]["times"].as_u64().unwrap();
    let again = |i| {
        blocks(&fixture["documents"][0][side]).iter().map(move |block| {
            let mut block = block.clone();
            block["id"] = format!("{}-{i}", block["id"].as_str().unwrap()).into();
            block
        })
    };
    (0..times).flat_map(again).collect()
}

#[test]
fn the_same_as_in_node_with_2000_blocks() {
    let (before, after) = (long("before"), long("after"));
    assert_eq!(before.len(), 2000);
    let found = everything(&script(), &before, &after);
    for (name, digest) in fixture()["long"]["digests"].as_object().unwrap() {
        let bytes = Sha256::digest(found[name].to_string());
        let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        assert_eq!(&json!(hex), digest, "{name}");
    }
}

#[test]
fn an_item_has_its_place_in_the_list() {
    let item = |id: &str, kind: &str, indent: u8, text: &str| json!({ "id": id, "type": kind, "props": { "indent": indent }, "content": [{ "text": text }] });
    let document = [
        item("a", "numbered", 0, "一"),
        item("b", "numbered", 0, "二"),
        item("c", "bulleted", 1, "里面"),
        item("d", "numbered", 0, "三"),
        paragraph("e", "后面"),
    ];
    let pieces = script().markdown(&document).unwrap();
    let markdown: Vec<_> = pieces.iter().map(|piece| piece.markdown.as_str()).collect();
    assert_eq!(markdown, ["1. 一\n", "2. 二\n", "   - 里面\n", "3. 三\n\n", "后面\n"]);
}

#[test]
fn files_are_addresses() {
    let secret = "U0VDUkVU".repeat(100);
    let png = format!("data:image/png;base64,{secret}");
    let document = [
        json!({ "id": "p1", "type": "image", "props": { "src": png, "alt": "合影 [1]", "width": 50 } }),
        json!({ "id": "a/1)", "type": "attachment", "props": { "src": format!(" DATA:application/pdf;base64,{secret}"), "name": "报告.pdf" } }),
        json!({ "id": "s1", "type": "sticker", "props": { "src": png, "name": "鱼" } }),
        json!({ "id": "b1", "type": "board", "props": { "data": { "elements": [{ "src": png, "text": "data:,words" }] } } }),
        // Fetched by nobody, and named after another block.
        json!({ "id": "p2", "type": "image", "props": { "src": "yueditor:file/p1", "alt": "" } }),
        json!({ "id": "p3", "type": "image", "props": { "src": "https://example.com/a.png", "alt": "远" } }),
        json!({ "id": "c1", "type": "code", "props": { "code": "data:text/plain,mine", "language": "" } }),
    ];
    let script = script();
    let pieces = script.markdown(&document).unwrap();
    assert_eq!(pieces[0].markdown, "<img src=\"yueditor:file/p1\" alt=\"合影 [1]\" width=\"50%\">\n\n");
    assert_eq!(pieces[1].markdown, "![报告.pdf](yueditor:file/a%2F1%29)\n\n");
    assert_eq!(pieces[1].kind, "attachment");
    assert_eq!(
        pieces[2].markdown,
        "<img src=\"yueditor:file/s1\" alt=\"鱼\" width=\"40%\" data-sticker=\"line\">\n\n"
    );
    assert!(pieces[3].markdown.contains(r#""src": "yueditor:file/b1""#));
    assert!(pieces[3].markdown.contains("data:,words"));
    assert_eq!(pieces[4].markdown, "![](yueditor:file/p2)\n\n");
    assert_eq!(pieces[5].markdown, "![远](https://example.com/a.png)\n\n");
    assert!(pieces[6].markdown.contains("data:text/plain,mine"));
    let html = script.html(&document).unwrap();
    assert!(html.contains(r#"src="yueditor:file/p1""#) && html.contains(r#"href="yueditor:file/a%2F1%29""#));
    let all = format!("{pieces:?}{html}{:?}", script.text(&document).unwrap());
    assert!(!all.contains(&secret));
}

#[test]
fn more_pictures_than_there_is_memory() {
    let script = script();
    let picture = |id: usize, fill: &str| json!({ "id": format!("p{id}"), "type": "image", "props": { "src": format!("data:image/png;base64,{}", fill.repeat(20 << 20)), "alt": "" } });
    let before: Vec<_> = (0..5).map(|id| picture(id, "A")).collect();
    let mut after = before.clone();
    after[3] = picture(3, "B");
    assert_eq!(script.markdown(&before).unwrap()[4].markdown, "![](yueditor:file/p4)\n");
    let changes = script.compare(&before, &after).unwrap();
    assert_eq!(changes.len(), 1);
    assert!(changes[0]["before"] == before[3] && changes[0]["after"] == after[3]);
    assert!(script.compare(&before, &before).unwrap().is_empty());
}

#[test]
fn compared_blocks_come_back_whole() {
    let script = script();
    // More than JavaScript can count to, and a field nobody knows.
    let old = json!({ "id": "a", "type": "poll", "props": { "n": 9007199254740993_u64, "x": 1.0 }, "later": [1] });
    let mut new = old.clone();
    new["props"]["x"] = json!(2.0);
    let (old, new) = ([old], [new]);
    let changes = script.compare(&old, &new).unwrap();
    assert_eq!(
        changes,
        [json!({ "id": "c1", "group": "g1", "before": old[0], "after": new[0], "place": [null] })]
    );
    let changes = script.compare(&[], &new).unwrap();
    assert_eq!(changes, [json!({ "id": "c1", "group": "g1", "after": new[0], "place": [null] })]);
}

#[test]
fn an_empty_document() {
    let script = script();
    assert!(script.markdown(&[]).unwrap().is_empty());
    assert!(script.text(&[]).unwrap().is_empty());
    assert!(script.outline(&[]).unwrap().is_empty());
    assert_eq!(script.count(&[]).unwrap().words, 0);
    assert_eq!(script.html(&[]).unwrap(), "");
    assert!(script.compare(&[], &[]).unwrap().is_empty());
}

const PLUGIN: &str = r##"
yueditor.installPlugin({
    name: "test",
    blocks: [{
        type: "poll",
        schema: {
            toMarkdown: (block) => `**${block.props.question}?**`,
            toHtml: (block, ctx) => `<b>${ctx.escapeHtml(block.props.question)}</b>`,
            plainText: (block) => block.props.question,
        },
    }],
    extend: {
        todo: { toMarkdown: (markdown, block) => block.props.due ? `${markdown} 📅 ${block.props.due}` : markdown },
    },
});
"##;

#[test]
fn blocks_of_an_application() {
    let document = [
        json!({ "id": "a", "type": "poll", "props": { "question": "哪天" } }),
        json!({ "id": "b", "type": "todo", "props": { "due": "2026-12-30" }, "content": [{ "text": "浇花" }] }),
    ];
    let markdown = |script: &Script| -> String {
        script.markdown(&document).unwrap().into_iter().map(|p| p.markdown).collect()
    };
    let with = Script::new(Some(PLUGIN)).unwrap();
    assert_eq!(markdown(&with), "**哪天?**\n\n- [ ] 浇花 📅 2026-12-30\n");
    assert_eq!(with.text(&document).unwrap()[0].1, "哪天");
    assert!(with.html(&document).unwrap().starts_with("<b>哪天</b>"));
    // Without it nothing is lost.
    assert!(markdown(&script()).starts_with("```block:poll\n{\n  \"props\": {\n    \"question\": \"哪天\""));
}

/// The timetable of `@yumg/yuetimetable`, read and changed by an agent.
#[test]
fn a_timetable() {
    let script = Script::new(Some(&format!("{}\n{}", script::TODOS, script::TIMETABLE))).unwrap();
    let lines = "start: 2027-03-01\nweeks: 18\nperiods: 08:00-08:45, 08:55-09:40\nMon 1-2 | 高等数学 | A201 | 张老师 | 1-16";
    let fenced = |lines: &str| format!("```timetable\n{lines}\n```");
    let edit = json!([{ "do": "write", "markdown": fenced(lines) }]);
    let made = script.edit(&[paragraph("a", "课")], blocks(&edit)).unwrap().unwrap();
    let Some(Made::New(table)) = made.blocks.into_iter().find(|b| matches!(b, Made::New(_))) else {
        panic!("nothing new")
    };
    assert_eq!(table["type"], "timetable");
    assert_eq!(table["props"]["courses"][0]["name"], "高等数学");
    let document = [table.clone()];
    assert_eq!(script.markdown(&document).unwrap()[0].markdown.trim_end(), fenced(lines));
    assert!(script.html(&document).unwrap().contains("<td>高等数学</td>"));
    assert!(script.text(&document).unwrap()[0].1.contains("A201"));
    // Another room: it stays a timetable, and the same block.
    let id = table["id"].as_str().unwrap();
    let edit = json!([{ "do": "set", "block": id, "markdown": fenced(&lines.replace("A201", "B305")) }]);
    let made = script.edit(&document, blocks(&edit)).unwrap().unwrap();
    let [Made::New(changed)] = &made.blocks[..] else { panic!("{:?}", made.blocks) };
    assert_eq!((&changed["type"], &changed["id"]), (&json!("timetable"), &table["id"]));
    assert_eq!(changed["props"]["courses"][0]["times"][0]["place"], "B305");
}

/// The boards of `@yumg/yueboard`, and notes over the text: said in words, and
/// kept as they are.
#[test]
fn boards_and_drawings() {
    let script = Script::new(Some(script::BOARD)).unwrap();
    let note = json!({ "type": "sticky", "id": "n1", "x": 10, "y": 4, "w": 120, "h": 120, "text": "买牛奶", "fontSize": 18, "fill": "#ffe27a" });
    let document = [
        paragraph("a", "课"),
        json!({ "id": "i", "type": "ink", "props": { "width": 736, "elements": [note.clone()] } }),
        json!({ "id": "b", "type": "board", "props": { "data": { "version": 1, "elements": [note] } } }),
    ];
    let read: Vec<_> = script.markdown(&document).unwrap().into_iter().map(|it| it.markdown).collect();
    assert!(read[1].contains("- [n1] note (yellow): 买牛奶"), "{}", read[1]);
    assert!(read[2].contains("- note (yellow): 买牛奶"), "{}", read[2]);
    assert!(!read.concat().contains("fontSize"));
    let whole: String = script.whole_markdown(&document).unwrap().into_iter().map(|it| it.markdown).collect();
    assert_eq!(whole.matches("fontSize").count(), 2);
    assert!(script.html(&document).unwrap().contains("data-block=\"ink\""));
    // Written back with another first line, the drawings are the blocks they were.
    let markdown = read.concat().replacen("课", "新课", 1);
    let made = script.edit(&document, blocks(&json!([{ "do": "write", "markdown": markdown }]))).unwrap().unwrap();
    assert!(matches!(made.blocks[..], [Made::New(_), Made::Same(1), Made::Same(2)]), "{:?}", made.blocks);
}

/// What a plugin draws on words is one more argument of `format_blocks`.
#[test]
fn drawn_on_words() {
    assert_eq!(Script::new(None).unwrap().style_fields().unwrap(), json!({}));
    let script = Script::new(Some(script::BOARD)).unwrap();
    assert_eq!(script.style_fields().unwrap()["by_hand"]["type"], "string");
    let document = [paragraph("a", "周五之前交")];
    let look = |how: &str| {
        let edits = json!([{ "do": "look", "look": ["a"], "as": { "text": "周五", "by_hand": how } }]);
        script.edit(&document, blocks(&edits)).unwrap()
    };
    let [Made::New(changed)] = &look("circle").unwrap().blocks[..] else { panic!("nothing new") };
    let changed = std::slice::from_ref(changed);
    assert!(script.markdown(changed).unwrap()[0].markdown.starts_with("<span style=\"--hand: circle red\">周五</span>"));
    assert!(script.html(changed).unwrap().contains("background-image: url(data:image/svg+xml,"));
    assert!(look("box").unwrap_err().contains("`circle`"));
}

/// Formulas and diagrams are text to an agent, and it is told what is wrong
/// with one that it wrote: as a tool, or as Markdown.
#[test]
fn formulas_and_diagrams() {
    let script = Script::with_threads(1, Some(&format!("{}\n{}", script::MATH, script::MERMAID))).unwrap();
    let document = [
        json!({ "id": "p", "type": "paragraph", "props": {}, "content": [
            { "text": "设 " }, { "text": "x^2", "marks": { "x-math": true } }, { "text": " 为" },
        ] }),
        json!({ "id": "m", "type": "math", "props": { "tex": "a+b" }, "content": [] }),
        json!({ "id": "d", "type": "mermaid", "props": { "code": "flowchart TD\n    A --> B" }, "content": [] }),
    ];
    let said: Vec<_> = script.markdown(&document).unwrap().into_iter().map(|piece| piece.markdown).collect();
    assert_eq!(said.concat().trim(), "设 $x^2$ 为\n\n$$\na+b\n$$\n\n```mermaid\nflowchart TD\n    A --> B\n```");
    let names: Vec<_> = script.block_tools().unwrap().into_iter().map(|tool| tool.name).collect();
    assert_eq!(names, ["set_formula", "set_diagram"]);

    let edit = |edit: Json| script.edit(&document, &[edit]).unwrap();
    let tool = |name: &str, block: &str, args: Json| {
        edit(json!({ "do": "tool", "tool": name, "block": block, "args": args }))
    };
    let done = tool("set_diagram", "d", json!({ "code": "pie\n    \"甲\" : 1" })).unwrap();
    assert_eq!(different(&done), [2]);
    let done = tool("set_formula", "m", json!({ "tex": "\\frac{a}{b}" })).unwrap();
    assert_eq!(different(&done), [1]);

    let wrong = tool("set_diagram", "d", json!({ "code": "flowchart TD\n    A[甲 --> B" })).unwrap_err();
    assert!(wrong.contains("Line 2, column") && wrong.contains("A[甲 --> B"), "{wrong}");
    let wrong = tool("set_formula", "m", json!({ "tex": "\\foo" })).unwrap_err();
    assert!(wrong.contains("\\foo is not known"), "{wrong}");
    let set = |markdown: &str| edit(json!({ "do": "set", "block": "p", "markdown": markdown }));
    assert!(set("又 $\\foo$ 了").unwrap_err().contains("\\foo is not known"));
    assert!(set("```mermaid\n什么\n```").unwrap_err().contains("first line"));
    assert_eq!(different(&set("又 $y$ 了，花了 $5 和 $6").unwrap()), [0]);
}

/// An application has some of the plugins, and they come in any order.
#[test]
fn each_plugin_by_itself() {
    use script::{BOARD, MATH, MERMAID, TIMETABLE, TODOS};
    let document = [
        json!({ "id": "p", "type": "paragraph", "props": {}, "content": [{ "text": "x^2", "marks": { "x-math": true } }] }),
        json!({ "id": "m", "type": "math", "props": { "tex": "a+b" } }),
        json!({ "id": "d", "type": "mermaid", "props": { "code": "pie\n    \"a\" : 1" } }),
        json!({ "id": "t", "type": "timetable", "props": { "courses": [] } }),
        json!({ "id": "z", "type": "paragraph", "props": {}, "content": [{ "text": "字" }] }),
    ];
    let all = [TODOS, TIMETABLE, BOARD, MATH, MERMAID];
    let mut sets = vec![vec![], all.to_vec(), all.into_iter().rev().collect()];
    for one in all {
        sets.push(vec![one]);
        sets.push(all.into_iter().filter(|it| *it != one).collect());
    }
    for set in sets {
        let script = Script::with_threads(1, Some(&set.join("\n"))).unwrap();
        assert_eq!(script.markdown(&document).unwrap().len(), document.len());
        let edit = json!({ "do": "set", "block": "z", "markdown": "改 $5" });
        // The blocks of the others stay just as they are.
        assert_eq!(different(&script.edit(&document, &[edit]).unwrap().unwrap()), [4]);
        let tools = script.block_tools().unwrap();
        for (name, of) in [("set_formula", MATH), ("set_diagram", MERMAID), ("set_timetable", TIMETABLE)] {
            assert_eq!(tools.iter().any(|tool| tool.name == name), set.contains(&of), "{name}");
        }
    }
}

/// Tools that a block of the application brings along: nothing here knows it.
#[test]
fn tools_of_blocks() {
    let plugin = r#"yueditor.installPlugin({ name: "poll", blocks: [{ type: "poll", schema: { tools: [
        { name: "read_poll", title: "Read polls", about: "…", fields: {}, read: ({ votes }, { today }) => ({ votes, today }) },
        { name: "vote", title: "Vote", about: "…", fields: { for: { type: "string" } }, required: ["for"],
          change: (props, args) => args.for ? { votes: args.for } : "For whom?" },
    ] } }] })"#;
    assert!(Script::new(None).unwrap().block_tools().unwrap().is_empty());
    let script = Script::new(Some(plugin)).unwrap();
    let tools = script.block_tools().unwrap();
    let said: Vec<_> = tools.iter().map(|it| (&*it.name, &*it.kind, it.writes)).collect();
    assert_eq!(said, [("read_poll", "poll", false), ("vote", "poll", true)]);
    assert_eq!(tools[1].required, [json!("for"), json!("why")]);

    let poll = json!({ "id": "p", "type": "poll", "props": { "votes": "tea" }, "content": [] });
    let ask = |id: Option<&str>| {
        script.ask_blocks(std::slice::from_ref(&poll), "read_poll", &json!({ "today": "2027-03-08" }), id).unwrap()
    };
    assert_eq!(ask(None).unwrap(), [json!({ "votes": "tea", "today": "2027-03-08", "block": "p" })]);
    assert!(ask(Some("q")).unwrap_err().contains("no poll"));
    let vote = |args: Json| {
        script
            .edit(std::slice::from_ref(&poll), blocks(&json!([{ "do": "tool", "tool": "vote", "args": args }])))
            .unwrap()
    };
    let [Made::New(changed)] = &vote(json!({ "for": "milk" })).unwrap().blocks[..] else { panic!("nothing new") };
    assert_eq!((&changed["id"], &changed["props"]["votes"]), (&json!("p"), &json!("milk")));
    assert_eq!(vote(json!({})).unwrap_err(), "For whom?");
}

#[test]
fn plugins_that_do_not_load() {
    for broken in ["yueditor.installPlugin({", "nothing.there()", "throw null", "for (;;);"] {
        let error = Script::new(Some(broken)).err().unwrap();
        assert!(!error.message.contains("nothing"), "{error}");
    }
}

/// A plugin that shows what is there for others.
#[test]
fn the_globals() {
    let probe = r##"
        const bytes = (text) => [...new TextEncoder().encode(text)].join();
        const same = (a, b) => { if (a !== b) throw new Error(`${a} is not ${b}`); };
        same(bytes("aé鱼🐟"), "97,195,169,233,177,188,240,159,144,159");
        same(bytes("a\ud83d!"), "97,239,191,189,33");
        same(bytes("\0"), "0");
        same(bytes(), "");
        const some = crypto.getRandomValues(new Uint32Array(64));
        same(new Set(some).size > 60, true);
        const part = new Uint8Array(8);
        crypto.getRandomValues(part.subarray(2, 4));
        same([...part.subarray(0, 2), ...part.subarray(4)].join(), "0,0,0,0,0,0");
        let refused = false;
        try { crypto.getRandomValues(new Uint8Array(65537)); } catch { refused = true; }
        same(refused, true);
        const numbers = Array.from({ length: 1000 }, Math.random);
        same(numbers.every((n) => n >= 0 && n < 1), true);
        same(numbers.some((n) => n < 0.1) && numbers.some((n) => n > 0.9), true);
        for (const name of ["native", "fetch", "XMLHttpRequest", "WebSocket", "setTimeout", "require", "process", "std", "os"])
            same(typeof globalThis[name], "undefined");
        yueditor.installPlugin({ name: "id", blocks: [{ type: "random", schema: { toMarkdown: () => String(Math.random()) } }] });
    "##;
    let document = [json!({ "id": "a", "type": "random", "props": {} })];
    let number = || Script::new(Some(probe)).unwrap().markdown(&document).unwrap().remove(0).markdown;
    assert_ne!(number(), number());
}

/// Too much of something, and then a document like any other.
#[test]
fn it_goes_on_after_a_limit() {
    let greedy = r#"
        const of = (type, toMarkdown) => ({ type, schema: { toMarkdown } });
        yueditor.installPlugin({ name: "greedy", blocks: [
            of("time", () => { for (;;); }),
            of("caught", () => { for (;;) try { for (;;); } catch {} }),
            of("pattern", () => /^(a+)+$/.test("a".repeat(40) + "b")),
            of("memory", () => { const all = []; for (;;) all.push(new Array(1000).fill("x")); }),
            of("text", () => "x".repeat(2 ** 29).toUpperCase()),
            of("stack", () => { const down = () => down() + 1; return down(); }),
        ] });
    "#;
    let script = Script::with_threads(1, Some(greedy)).unwrap();
    for kind in ["time", "caught", "pattern", "memory", "text", "stack"] {
        let started = Instant::now();
        let error = script.markdown(&[json!({ "id": "a", "type": kind, "props": {} })]).unwrap_err();
        assert_eq!(error.code, ErrorCode::TooLarge, "{kind}: {error}");
        assert!(started.elapsed() < Duration::from_secs(5), "{kind} took {:?}", started.elapsed());
        assert_eq!(script.markdown(&[paragraph("b", "还在")]).unwrap()[0].markdown, "还在\n", "after {kind}");
    }
}

/// Whatever comes of them, it comes, and does not take the others with it.
#[test]
fn broken_blocks() {
    let script = script();
    let types = [
        "paragraph",
        "heading",
        "quote",
        "callout",
        "bulleted",
        "numbered",
        "todo",
        "code",
        "divider",
        "image",
        "sticker",
        "attachment",
        "table",
        "unknown",
        "",
        "__proto__",
        "constructor",
        "toString",
    ];
    let values = [
        json!(null),
        json!(true),
        json!(-1),
        json!(1.5),
        json!(1e300),
        json!(4294967295_u32),
        json!("x"),
        json!([]),
        json!([null, 1, [2]]),
        json!({}),
        json!({ "toString": 1, "valueOf": 2, "length": -1 }),
        json!([[[{ "text": 5 }]]]),
        json!("data:"),
        json!("data:,"),
        json!("\u{0}\u{ffff}🐟"),
    ];
    let names = [
        "level",
        "variant",
        "indent",
        "start",
        "checked",
        "code",
        "language",
        "marks",
        "src",
        "alt",
        "caption",
        "name",
        "size",
        "width",
        "align",
        "rows",
        "merges",
        "fills",
        "ratio",
        "lineHeight",
        "x",
        "place",
        "__proto__",
    ];
    for kind in types {
        for value in &values {
            // One prop wrong at a time, all of them, no props, and the content.
            let mut document: Vec<Json> =
                names.iter().map(|&name| json!({ "type": kind, "props": { name: value } })).collect();
            document.push(json!({ "type": kind, "props": names.iter().map(|&name| (name.to_owned(), value.clone())).collect::<serde_json::Map<_, _>>() }));
            document.push(json!({ "type": kind, "props": value }));
            document.push(json!({ "type": kind, "props": {}, "content": value }));
            document.push(json!({ "type": kind, "props": {}, "content": [value, { "text": value }, { "text": "t", "marks": value }, { "text": "t", "marks": { "link": value, "color": value, "bold": value } }] }));
            document.push(json!({ "type": kind }));
            for (i, block) in document.iter_mut().enumerate() {
                block["id"] = format!("b{i}").into();
            }
            document.push(paragraph("last", "完好的"));
            let pieces = script.markdown(&document).unwrap_or_else(|error| panic!("{kind} {value}: {error}"));
            assert_eq!(pieces.last().unwrap().markdown, "完好的\n", "{kind} {value}");
            assert_eq!(script.text(&document).unwrap().last().unwrap().1, "完好的");
            let html = script.html(&document).unwrap_or_else(|error| panic!("{kind} {value}: {error}"));
            assert!(html.ends_with("完好的</p>"), "{kind} {value}");
            script.outline(&document).unwrap_or_else(|error| panic!("{kind} {value}: {error}"));
            assert!(script.count(&document).unwrap().words >= 3);
            let changes = script
                .compare(&document, &document[1..])
                .unwrap_or_else(|error| panic!("{kind} {value}: {error}"));
            assert_eq!(changes.len(), 1);
        }
    }
}

#[test]
fn what_is_not_a_block() {
    let script = script();
    for wrong in [
        json!(null),
        json!(5),
        json!("x"),
        json!([]),
        json!({}),
        json!({ "id": 1, "type": "paragraph" }),
        json!({ "id": "a" }),
        json!({ "id": "a", "type": ["code"] }),
    ] {
        let error = script.markdown(&[paragraph("a", "秘密"), wrong.clone()]).unwrap_err();
        assert_eq!(error.code, ErrorCode::BadRequest, "{wrong}");
        assert!(!error.message.contains("秘密"));
        assert!(script.compare(&[wrong], &[]).is_err());
    }
}

#[test]
fn deeply_nested() {
    let script = script();
    let nested = |depth: usize| {
        let mut value = json!("x");
        for i in 0..depth {
            // Not with `json!`, which copies what is inside.
            value = if i % 2 == 0 {
                Json::Array(vec![value])
            } else {
                Json::Object([("v".to_owned(), value)].into_iter().collect())
            };
        }
        let mut block = json!({ "id": "a", "type": "unknown", "props": {} });
        block["props"]["v"] = value;
        [block, paragraph("b", "后面")]
    };
    // As deep as a document that was read from JSON can be.
    let deep = nested(120);
    assert_eq!(script.markdown(&deep).unwrap()[1].markdown, "后面\n");
    let changes = script.compare(&deep, &deep[1..]).unwrap();
    assert_eq!(changes[0]["before"], deep[0]);
    let deeper = nested(2000);
    for error in [script.markdown(&deeper).unwrap_err(), script.compare(&deeper, &deeper).unwrap_err()] {
        assert_eq!(error.code, ErrorCode::BadRequest);
    }
}

#[test]
fn a_level_nobody_can_reach() {
    let script = script();
    let item = |id: usize, indent: Json| json!({ "id": format!("i{id}"), "type": "numbered", "props": { "indent": indent }, "content": [{ "text": "x" }] });
    let levels = [
        json!(4294967294_u32),
        json!(1e300),
        json!(-5),
        json!(0.5),
        json!(null),
        json!("3"),
        json!(100),
        json!(101),
    ];
    let document: Vec<_> = (0..400).map(|i| item(i, levels[i % levels.len()].clone())).collect();
    let started = Instant::now();
    assert_eq!(script.markdown(&document).unwrap().len(), 400);
    script.html(&document).unwrap();
    assert!(started.elapsed() < Duration::from_secs(4), "{:?}", started.elapsed());
}

/// In one block and in many: read, or refused in time.
#[test]
fn five_megabytes_of_text() {
    let script = script();
    let line = "鱼的记忆只有 7 秒 🐟 *star* _under_ `tick` [x](y) <b> plain words.\n";
    let text = line.repeat((5 << 20) / line.len());
    let one = [paragraph("a", &text)];
    let many: Vec<_> = text.lines().enumerate().map(|(i, line)| paragraph(&format!("b{i}"), line)).collect();
    let stars = [paragraph("a", &"*_`[<".repeat(1 << 20))];
    for document in [&one[..], &many, &stars] {
        let started = Instant::now();
        let results = [
            script.markdown(document).map(drop),
            script.text(document).map(drop),
            script.outline(document).map(drop),
            script.count(document).map(drop),
            script.html(document).map(drop),
            script.compare(document, &document[1..]).map(drop),
        ];
        for result in &results {
            assert!(result.as_ref().err().is_none_or(|error| error.code == ErrorCode::TooLarge), "{result:?}");
        }
        println!("{} blocks: {:?}, {:?}", document.len(), started.elapsed(), results.map(|result| result.is_ok()));
        assert_eq!(script.text(&[paragraph("a", "还在")]).unwrap()[0].1, "还在");
    }
}

/// A book: far more than anyone writes in one document.
#[test]
fn a_million_characters() {
    let script = script();
    let document: Vec<_> =
        (0..10_000).map(|i| paragraph(&format!("b{i}"), &"鱼的记忆，只有七秒。".repeat(10))).collect();
    assert_eq!(script.markdown(&document).unwrap().len(), 10_000);
    assert_eq!(script.count(&document).unwrap().characters, 1_000_000);
    assert_eq!(script.compare(&document, &document[5..]).unwrap().len(), 5);
}

#[test]
fn from_many_threads() {
    let script = script();
    std::thread::scope(|scope| {
        for thread in 0..8 {
            let script = &script;
            // With less stack than the engine needs.
            std::thread::Builder::new()
                .stack_size(256 << 10)
                .spawn_scoped(scope, move || {
                    for i in 0..50 {
                        let text = format!("线程{thread}第{i}次");
                        let document = [paragraph("a", &text)];
                        assert_eq!(script.markdown(&document).unwrap()[0].markdown, format!("{text}\n"));
                    }
                })
                .unwrap();
        }
    });
}

fn resident() -> f64 {
    let own = std::process::id().to_string();
    let output = std::process::Command::new("ps").args(["-o", "rss=", "-p", &own]).output().unwrap();
    String::from_utf8_lossy(&output.stdout).trim().parse::<f64>().unwrap() / 1024.0
}

/// `cargo test --release --test script speed -- --ignored --nocapture`
#[test]
#[ignore = "measures"]
fn speed() {
    let start = resident();
    let started = Instant::now();
    let script = Script::with_threads(1, None).unwrap();
    println!("loads in {:?}, {:.1} MB", started.elapsed(), resident() - start);
    let (before, after) = (long("before"), long("after"));
    for length in [200, 2000] {
        let (before, after) = (&before[..length], &after[..length.min(after.len())]);
        let time = |name: &str, run: &dyn Fn()| {
            let mut times: Vec<_> = (0..20)
                .map(|_| {
                    let started = Instant::now();
                    run();
                    started.elapsed()
                })
                .collect();
            times.sort();
            println!("{length} blocks, {name}: {:?}", times[times.len() / 2]);
        };
        time("markdown", &|| drop(script.markdown(before).unwrap()));
        time("text", &|| drop(script.text(before).unwrap()));
        time("outline", &|| drop(script.outline(before).unwrap()));
        time("count", &|| assert!(script.count(before).unwrap().words > 0));
        time("html", &|| drop(script.html(before).unwrap()));
        time("compare", &|| drop(script.compare(before, after).unwrap()));
    }
    println!("after that {:.1} MB", resident() - start);
}

/* --------------------------------- edits --------------------------------- */

fn edited(script: &Script, before: &[Json], edits: Json) -> Edited {
    script.edit(before, blocks(&edits)).unwrap().unwrap()
}

/// The places of blocks that are not as they were.
fn different(edited: &Edited) -> Vec<usize> {
    let new = edited.blocks.iter().enumerate().filter(|(at, made)| **made != Made::Same(*at));
    new.map(|(at, _)| at).collect()
}

/// What an agent reads and gives back has to change nothing, or people would
/// have to look at changes that are none.
#[test]
fn what_is_given_back_is_the_same() {
    let script = script();
    for document in blocks(&fixture()["documents"]).iter().filter(|it| it["name"] != "long") {
        let before = blocks(&document["before"]);
        if before.len() > 300 {
            continue;
        }
        let pieces = script.markdown(before).unwrap();
        let whole: String = pieces.iter().map(|piece| piece.markdown.as_str()).collect();
        let same = edited(&script, before, json!([{ "do": "write", "markdown": whole }]));
        assert_eq!(different(&same), [0; 0], "all of {}", document["name"]);
        for piece in &pieces {
            let edit = json!([{ "do": "set", "block": piece.id, "markdown": piece.markdown }]);
            // An empty block says nothing, which is not something to set.
            if let Ok(same) = script.edit(before, blocks(&edit)).unwrap() {
                assert_eq!(same.blocks.len(), before.len(), "{} of {}", piece.id, document["name"]);
                assert_eq!(different(&same), [0; 0], "{} of {}", piece.id, document["name"]);
            }
        }
    }
}

#[test]
fn edits_change_only_what_they_are_about() {
    let script = script();
    let item = |id: &str, kind: &str, indent: u32, text: &str| json!({ "id": id, "type": kind, "props": { "indent": indent }, "content": [{ "text": text }] });
    let list = [
        paragraph("a", "标题下的一段"),
        item("l1", "bulleted", 0, "一"),
        item("l2", "numbered", 1, "一之一"),
        item("l3", "numbered", 1, "一之二"),
        item("l4", "bulleted", 0, "二"),
        json!({ "id": "z", "type": "paragraph", "props": { "align": "center", "own": 7 }, "content": [{ "text": "居中的结尾" }] }),
    ];
    let new = |made: &Made| match made {
        Made::New(block) => block.clone(),
        Made::Same(at) => list[*at].clone(),
    };
    // Nested stays nested, with or without the indentation; numbers stay numbers.
    for markdown in ["2. 改了", "    2. 改了", "7. 改了"] {
        let done = edited(&script, &list, json!([{ "do": "set", "block": "l3", "markdown": markdown }]));
        assert_eq!(different(&done), [3]);
        assert_eq!(new(&done.blocks[3]), item("l3", "numbered", 1, "改了"), "{markdown}");
    }
    // What Markdown cannot say stays, and what it can say is the agent's.
    let done = edited(&script, &list, json!([{ "do": "replace", "old": "居中的结尾", "new": "**结尾**" }]));
    let last = new(&done.blocks[5]);
    assert_eq!(
        (&last["id"], &last["props"]["own"], &last["props"]["align"]),
        (&json!("z"), &json!(7), &json!("center"))
    );
    assert_eq!(last["content"][0]["marks"]["bold"], true);
    assert_eq!(done.touched.into_iter().collect::<Vec<_>>(), [("z".to_owned(), 0)]);

    // New ones go on with the list they are in.
    let done =
        edited(&script, &list, json!([{ "do": "insert", "after": "l3", "markdown": "1. 一之三\n   - 更里面" }]));
    let (third, inner) = (new(&done.blocks[4]), new(&done.blocks[5]));
    assert_eq!((&third["props"], &inner["props"]["indent"]), (&json!({ "indent": 1 }), &json!(2)));
    assert_ne!(third["id"], inner["id"]);

    // Across blocks: the rest is the same.
    let done =
        edited(&script, &list, json!([{ "do": "replace", "old": "- 二\n\n居中", "new": "- 二\n- 三\n\n居中" }]));
    assert_eq!(done.blocks.len(), 7);
    assert_eq!(done.blocks.iter().filter(|it| matches!(it, Made::Same(_))).count(), 6);

    // One after the other, with what each had to do with.
    let done = edited(
        &script,
        &list,
        json!([
            { "do": "move", "move": ["z"], "after": null },
            { "do": "delete", "delete": ["l1"] },
            { "do": "append", "markdown": "完" },
        ]),
    );
    assert_eq!(done.blocks[..2], [Made::Same(5), Made::Same(0)]);
    assert_eq!((done.moved.as_slice(), done.touched["z"], done.touched["l1"]), (&["z".to_owned()][..], 0, 1));
    assert_eq!(new(done.blocks.last().unwrap())["content"][0]["text"], "完");

    let wrong = |edits: Json| script.edit(&list, blocks(&edits)).unwrap().unwrap_err();
    assert!(wrong(json!([{ "do": "replace", "old": "没有", "new": "x" }])).contains("not there as it is now"));
    assert!(wrong(json!([{ "do": "replace", "old": "一", "new": "x" }])).contains("times"));
    assert!(wrong(json!([{ "do": "set", "block": "l1", "markdown": " " }])).contains("delete"));
    let second = wrong(json!([{ "do": "delete", "delete": ["a"] }, { "do": "delete", "delete": ["a"] }]));
    assert!(second.starts_with("Edit 2: "), "{second}");
    assert!(wrong(json!([{ "do": "move", "move": ["a"], "after": "a" }])).contains("itself"));
    let everywhere = edited(&script, &list, json!([{ "do": "replace", "old": "一", "new": "1", "all": true }]));
    assert_eq!(different(&everywhere), [0, 1, 2, 3]);
}
