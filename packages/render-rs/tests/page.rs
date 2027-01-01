use std::time::Instant;

use serde_json::{json, Value};
use yueditor_render::{version, Document, Failure, Font, Look, Renderer, Skin, Theme};

fn page(blocks: &Value) -> String {
    page_as(blocks, |_| {})
}

fn page_as(blocks: &Value, change: impl FnOnce(&mut Document)) -> String {
    let blocks = blocks.to_string();
    let mut document = Document { blocks: &blocks, title: "周末 <去> 山里", ..Document::default() };
    change(&mut document);
    Renderer::new(&[]).unwrap().page(&document).unwrap()
}

/// What is inside of `<body>`.
fn body(page: &str) -> &str {
    &page[page.find("<article").unwrap()..page.find("</article>").unwrap()]
}

#[test]
fn a_page_stands_by_itself() {
    let html = page(&json!([
        { "id": "a", "type": "heading", "props": { "level": 1 }, "content": [{ "text": "周末去山里" }] },
        { "id": "b", "type": "paragraph", "props": {}, "content": [
            { "text": "早上" }, { "text": "七点", "marks": { "bold": true } }, { "text": " & <出发>" },
        ] },
        { "id": "c", "type": "image", "props": { "src": "1", "alt": "山" } },
        { "id": "d", "type": "attachment", "props": { "src": "2", "name": "清单.csv" } },
    ]));
    assert!(html.starts_with("<!DOCTYPE html>\n<html lang=\"zh\">"));
    assert!(html.contains("<title>周末 &lt;去&gt; 山里</title>"));
    assert!(html.contains("<body data-skin=\"float-glass\" data-theme=\"auto\""));
    assert!(html.contains(">周末去山里</h1>"));
    assert!(html.contains("<strong>七点</strong> &amp; &lt;出发&gt;"));
    // Files beside the page.
    assert!(html.contains("src=\"1\"") && html.contains("href=\"2\""), "{}", body(&html));
    // Nothing runs, and nothing is fetched for the look of it.
    let lower = html.to_lowercase();
    for never in ["<script", "@import", "url(http", "<link", "javascript:"] {
        assert!(!lower.contains(never), "{never}");
    }
    // Of the editor only what a page needs.
    for never in [".fo-blk", ".fo-table-block", ".tt-layer", "[data-dark]"] {
        assert!(!html.contains(never), "{never}");
    }
}

/// `js/fixture.mjs` has them drawn in Node, by what the editor draws with.
#[test]
fn formulas_and_diagrams_are_the_same_as_in_the_editor() {
    let drawings: Vec<Value> = serde_json::from_str(include_str!("drawings.json")).unwrap();
    let blocks = drawings
        .iter()
        .enumerate()
        .map(|(at, it)| json!({ "id": format!("d{at}"), "type": it["type"], "props": it["props"] }));
    let html = page(&Value::Array(blocks.collect()));
    for drawing in &drawings {
        assert!(html.contains(drawing["html"].as_str().unwrap()), "{}", drawing["props"]);
    }
    let lower = html.to_lowercase();
    for never in ["<script", "@import", "url(http", "javascript:", "fo-mermaid-wait"] {
        assert!(!lower.contains(never), "{never}");
    }
    assert!(!html.contains(".fo-mermaid-panel") && !html.contains(".fo-math-panel"));
}

/// Their fonts are half a megabyte: only for who has formulas, and only those used.
#[test]
fn fonts_only_as_they_are_needed() {
    let text = |marks: Value| {
        page(
            &json!([{ "id": "a", "type": "paragraph", "props": {}, "content": [{ "text": "x^2", "marks": marks }] }]),
        )
    };
    let plain = text(json!({}));
    assert!(!plain.contains("KaTeX_") && !plain.contains(".fo-mermaid"));
    let formula = text(json!({ "x-math": true }));
    assert!(formula.contains("class=\"fo-math\""), "{}", body(&formula));
    let has = |face: &str| formula.contains(&format!("@font-face{{font-family:KaTeX_{face};"));
    assert!(has("Main") && has("Math"));
    assert!(!has("Fraktur") && !has("Size1") && !has("AMS"));
    assert!(formula.len() < plain.len() + 200_000, "{} and {}", formula.len(), plain.len());
}

#[test]
fn plugins_look_as_in_the_editor() {
    let html = page(&json!([
        { "id": "a", "type": "todo", "props": { "checked": false, "due": "2027-03-01", "time": "09:30", "important": true },
          "content": [{ "text": "交作业" }] },
        { "id": "a1", "type": "todo", "props": { "checked": true, "indent": 1 }, "content": [{ "text": "查资料" }] },
        { "id": "a2", "type": "todo", "props": { "checked": false, "indent": 1 }, "content": [{ "text": "写" }] },
        { "id": "b", "type": "timetable", "props": {
            "name": "课程表", "start": "2027-03-01", "weeks": 16,
            "periods": [{ "from": "08:00", "to": "08:45" }, { "from": "08:55", "to": "09:40" }],
            "courses": [{ "id": "c", "name": "高等数学", "times": [{ "day": 1, "from": 1, "to": 2, "weeks": "1-8", "place": "A101" }] }],
        } },
        { "id": "c", "type": "board", "props": { "data": { "elements": [
            { "id": "e", "type": "sticky", "x": 0, "y": 0, "w": 160, "h": 160, "text": "便签上的字" },
        ] } } },
        { "id": "i", "type": "ink", "props": { "width": 736, "elements": [
            { "id": "s", "size": 24, "x": 40, "y": 8, "w": 40, "h": 20, "points": "AA8BgKgKAgKhKA" },
            { "id": "n", "type": "sticky", "x": 0, "y": 40, "w": 120, "h": 120, "text": "贴在文字上" },
        ] } },
        { "id": "d", "type": "code", "props": { "language": "js", "code": "const a = 1;" } },
    ]));
    let body = body(&html);
    assert!(body.contains("2027年3月1日 09:30") && body.contains("yt-star"), "{body}");
    assert!(body.contains(">1/2</span>") && body.contains("<span class=\"task-text\">查资料</span>"), "{body}");
    assert!(
        body.contains("class=\"tt\" data-still") && body.contains("高等数学") && body.contains("A101"),
        "{body}"
    );
    assert!(body.contains("data-block=\"board\"") && body.contains("便签上的字"), "{body}");
    assert!(
        body.contains("data-block=\"ink\"") && body.contains("data-id=\"s\"")
            && body.contains("currentColor") && body.contains("贴在文字上"),
        "{body}"
    );
    assert!(body.contains("fo-tk-") || body.contains("tk-keyword"), "{body}");
    // Dark without a script.
    assert!(
        html.contains("[data-theme=auto] [data-still]") || html.contains("[data-theme=\"auto\"] [data-still]")
    );
}

#[test]
fn the_page_is_as_the_document_says() {
    let words = json!({ "id": "a", "type": "paragraph", "props": {}, "content": [{ "text": "字" }] });
    let paper = |pattern: &str| page(&json!([words, { "id": "p", "type": "paper", "props": { "pattern": pattern } }]));
    for pattern in ["dots", "grid", "lines"] {
        let html = paper(pattern);
        assert!(html.contains(&format!("<div class=\"folio-view yp-{pattern}\"")), "{html}");
        assert!(html.contains(&format!(".yp-{pattern}")));
        assert!(!html.contains(".yp-note"));
        // It is only behind the text: that is the same with it and without.
        assert_eq!(body(&html).trim(), body(&page(&json!([words]))).trim());
    }
    for html in [page(&json!([words])), paper("\"><script>")] {
        assert!(html.contains("<div class=\"folio-view\"") && !html.contains("<script"));
    }
}

#[test]
fn looks_as_it_is_told() {
    let look: Look = serde_json::from_value(json!({
        "theme": "dark", "skin": "plain", "font": "kai", "headingWeight": 400, "textSize": 20, "spacing": false,
    }))
    .unwrap();
    assert_eq!((look.theme, look.skin, look.font), (Theme::Dark, Skin::Plain, Font::Kai));
    let blocks = json!([{ "id": "a", "type": "paragraph", "props": {}, "content": [{ "text": "Hello 你好" }] }]);
    let html = page_as(&blocks, |document| {
        document.look = look;
        document.language = "en";
    });
    assert!(html.contains("<html lang=\"en\">") && html.contains("<body data-theme=\"dark\""));
    assert!(html.contains("--page-text:20px"));
    assert!(html.contains("data-heading-weight=\"400\""));
    assert!(html.contains("data-font=\"kai\"") && html.contains("data-autospace=\"off\""));
    assert!(serde_json::from_value::<Look>(json!({ "font": "url(x)" })).is_err());
    // Whatever is there of numbers.
    let html = page_as(&blocks, |document| document.look.text_size = f32::INFINITY);
    assert!(html.contains("--page-text:17px"));
}

#[test]
fn what_a_document_holds_does_nothing() {
    let html = page(&json!([
        { "id": "\"><script>alert(1)</script>", "type": "paragraph", "props": { "align": "x;position:fixed" },
          "content": [{ "text": "<script>alert(1)</script>" }, { "text": "x", "marks": { "link": "javascript:alert(1)" } }] },
        { "id": "b", "type": "image", "props": { "src": "javascript:alert(1)", "alt": "\"onerror=\"alert(1)" } },
        { "id": "c", "type": "<img src=x onerror=alert(1)>", "props": {} },
        { "id": "d", "type": "timetable", "props": { "name": "<img src=x>", "courses": [{ "id": "x", "name": "<b>", "times": [] }] } },
        { "id": "e", "type": "code", "props": { "language": "</code><script>", "code": "</code><script>" } },
        // Damaged: the others are there all the same.
        { "id": "f", "type": "code", "props": {} },
    ]));
    let body = body(&html);
    assert!(!body.contains("<script") && !body.contains("<img src=x"), "{body}");
    assert!(body.contains("&lt;script&gt;alert(1)&lt;/script&gt;"), "{body}");
    assert!(!body.contains("href=\"javascript") && !body.contains("src=\"javascript"), "{body}");
}

#[test]
fn takes_scripts_of_an_application() {
    let own = "yueditorPage.installPlugin({ name: 'poll', blocks: [{ type: 'poll', schema: {
        type: 'poll', content: false, defaults: () => ({}), toMarkdown: () => '', toHtml: ({ props }) => `<p>${Number(props.votes)} 票</p>`,
    } }] });";
    let renderer = Renderer::new(&[own]).unwrap();
    let blocks = json!([{ "id": "a", "type": "poll", "props": { "votes": 3 } }]).to_string();
    let html = renderer.page(&Document { blocks: &blocks, ..Document::default() }).unwrap();
    assert!(html.contains("<p>3 票</p>"));
}

#[test]
fn what_cannot_be_read_ends_there() {
    let renderer = Renderer::new(&[]).unwrap();
    let make = |blocks: &str| renderer.page(&Document { blocks, ..Document::default() });
    assert_eq!(make("[] , \"look\": 1"), Err(Failure::Failed));
    assert_eq!(make("{"), Err(Failure::Failed));
    assert!(make("[]").is_ok());
}

/// As long as a book: it has to come out, and soon enough to wait for.
#[test]
fn a_long_document() {
    let text = "这一段是用来试长度的，里面有 Latin words 和数字 123，也有**不是**标记的星号。".repeat(3);
    let blocks: Vec<Value> = (0..10_000)
        .map(|i| match i % 10 {
            0 => json!({ "id": format!("b{i}"), "type": "heading", "props": { "level": 2 }, "content": [{ "text": format!("第 {i} 节") }] }),
            9 => json!({ "id": format!("b{i}"), "type": "code", "props": { "language": "ts", "code": "const a: number = 1;\n".repeat(10) } }),
            _ => json!({ "id": format!("b{i}"), "type": "paragraph", "props": {}, "content": [{ "text": text }] }),
        })
        .collect();
    let blocks = Value::from(blocks).to_string();
    let renderer = Renderer::new(&[]).unwrap();
    let begun = Instant::now();
    let html = renderer.page(&Document { blocks: &blocks, ..Document::default() }).unwrap();
    println!("{} KB of blocks, {} KB of page in {:?}", blocks.len() >> 10, html.len() >> 10, begun.elapsed());
    assert!(html.contains("第 9990 节"));
}

#[test]
fn has_a_version() {
    assert_eq!(version().len(), 16);
}
