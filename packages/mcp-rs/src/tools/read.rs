use serde_json::json;

use super::{
    cut, described, folders, id_schema, number, text, texts, the, tool, version_schema, Args, Names, MOST,
};
use crate::http::{Answer, Tool};
use crate::policy::Action;
use crate::script::{Heading, Piece};
use crate::view::{Reader, Told, View};
use crate::Json;

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    vec![
        tool(
            names,
            Action::Read,
            "read_{document}",
            "Read a {document}",
            "What a {document} says, as Markdown, block by block, with the id of each block. A long one comes in parts: `next` is the block to go on `from`. For one part under a heading give its id as `section`. `![…](yueditor:file/…)` stands for a picture or a file: `get_file` with the id of that block shows it.",
            json!({ "required": ["id"], "properties": {
                "id": id_schema(),
                "section": { "type": "string", "maxLength": 128, "description": "The id of a heading: only that heading and what is under it." },
                "from": { "type": "string", "maxLength": 128, "description": "The id of the block to begin with." },
                "limit": { "type": "integer", "minimum": 500, "maximum": MOST, "default": MOST, "description": "Characters, about." },
                "version": version_schema(),
                "view": { "type": "string", "enum": ["current", "proposed"], "default": "current", "description": "`proposed`: as it would be if all you asked for and that still waits were accepted." },
            } }),
            read,
        ),
        tool(
            names,
            Action::Read,
            "read_{documents}",
            "Read several {documents}",
            "Read several {documents} in one call, as Markdown without the ids of blocks: to sum them up, compare them or find something out. To change one, or to go on with one that was `cut`, read it by itself with `read_{document}`.",
            json!({ "required": ["ids"], "properties": {
                "ids": { "type": "array", "minItems": 1, "maxItems": 30, "items": { "type": "string", "minLength": 1, "maxLength": 128 }, "description": "The ids of the {documents}." },
                "limit": { "type": "integer", "minimum": 500, "maximum": MOST, "default": MOST, "description": "Characters, about, for all of them together." },
            } }),
            read_several,
        ),
        tool(
            names,
            Action::Read,
            "get_outline",
            "Outline",
            "The headings of a {document} with their ids, and how long it is. Good to begin with when a {document} is long.",
            json!({ "required": ["id"], "properties": { "id": id_schema(), "version": version_schema() } }),
            outline,
        ),
        tool(
            names,
            Action::Read,
            "export_{document}",
            "Export a {document}",
            "The whole {document} as one text, without ids of blocks: to be used elsewhere. A long one comes in parts: `next` is the `offset` for the following one. HTML cannot show every kind of block: those that are not in it are listed as `omitted`.",
            json!({ "required": ["id"], "properties": {
                "id": id_schema(),
                "format": { "type": "string", "enum": ["markdown", "html", "text"], "default": "markdown" },
                "offset": { "type": "integer", "minimum": 0, "default": 0, "description": "Characters to leave out." },
                "version": version_schema(),
            } }),
            export,
        ),
    ]
}

/// The blocks from that heading to the next one that is not below it.
fn section(pieces: &mut Vec<Piece>, headings: &[Heading], id: &str) -> Told<()> {
    let at =
        headings.iter().position(|it| it.id == id).ok_or("There is no heading with this id. See the outline.")?;
    let end = headings[at + 1..].iter().find(|it| it.level <= headings[at].level);
    let place = |id: &str| pieces.iter().position(|piece| piece.id == id);
    let start = place(id).unwrap_or(0);
    let end = end.and_then(|it| place(&it.id)).unwrap_or(pieces.len());
    pieces.truncate(end);
    pieces.drain(..start.min(end));
    Ok(())
}

/// As many blocks as fit, at least one; and which one is next. One that is too
/// long by itself is cut, and says so.
pub(super) fn part(pieces: &[Piece], limit: usize) -> (Vec<Json>, Option<&str>) {
    let mut left = limit;
    let mut said = Vec::new();
    for piece in pieces {
        let markdown = piece.markdown.trim_end_matches('\n');
        let length = markdown.chars().count();
        if length > left && !said.is_empty() {
            return (said, Some(&piece.id));
        }
        let (words, whole) = cut(markdown, limit);
        let mut block = json!({ "id": piece.id, "kind": piece.kind, "markdown": words });
        if !whole {
            block["cut"] = json!(length);
        }
        said.push(block);
        left = left.saturating_sub(length);
    }
    (said, None)
}

fn read(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let version = text(args, "version");
    let mut content = view.content(&doc, version)?;
    let proposed = text(args, "view") == Some("proposed");
    if proposed {
        if version.is_some() {
            return Err("Give `version` or `view`, not both.".into());
        }
        content.blocks = view.proposed(&doc)?.blocks;
    }
    let script = view.script();
    let mut pieces = script.markdown(&content.blocks).map_err(|error| told(&error))?;
    if let Some(id) = text(args, "section") {
        let headings = script.outline(&content.blocks).map_err(|error| told(&error))?;
        section(&mut pieces, &headings, id)?;
    }
    if let Some(from) = text(args, "from") {
        let at = pieces.iter().position(|piece| piece.id == from);
        pieces.drain(..at.ok_or("There is no block with this id here. It may have been changed since.")?);
    }
    let (blocks, next) = part(&pieces, number(args, "limit", MOST));
    let mut answer = described(view, &doc, &folders(view)?)?;
    answer["blocks"] = blocks.into();
    match version {
        Some(version) => answer["version"] = version.into(),
        None => answer["rev"] = content.rev.into(),
    }
    if proposed {
        answer["view"] = "proposed".into();
    }
    if let Some(next) = next {
        answer["next"] = next.into();
    }
    Ok(Answer::data(answer))
}

/// Every one gets an equal part of what is left, so what short ones do not
/// need is there for those after them.
fn read_several(view: &View<'_>, args: &Args) -> Told<Answer> {
    let folders = folders(view)?;
    let ids = texts(args, "ids");
    let mut left = number(args, "limit", MOST);
    let mut said = Vec::with_capacity(ids.len());
    for (at, id) in ids.iter().enumerate() {
        view.go_on()?;
        let one = || {
            let doc = view.document(id)?;
            let pieces =
                view.script().markdown(&view.content(&doc, None)?.blocks).map_err(|error| told(&error))?;
            let whole: String = pieces.into_iter().map(|piece| piece.markdown).collect();
            Ok::<_, String>((described(view, &doc, &folders)?, whole))
        };
        // One that is not there must not take the others with it.
        said.push(match one() {
            Ok((mut one, whole)) => {
                let whole = whole.trim_end();
                let (words, all) = cut(whole, left / (ids.len() - at));
                left -= words.chars().count();
                one["markdown"] = words.into();
                if !all {
                    one["cut"] = whole.chars().count().into();
                }
                one
            }
            Err(error) => json!({ "id": id, "error": error }),
        });
    }
    Ok(Answer::data(json!({ "documents": said })))
}

fn outline(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let content = view.content(&doc, text(args, "version"))?;
    let script = view.script();
    let headings = script.outline(&content.blocks).map_err(|error| told(&error))?;
    let count = script.count(&content.blocks).map_err(|error| told(&error))?;
    let headings = headings.into_iter().map(|it| json!({ "id": it.id, "level": it.level, "text": it.text }));
    Ok(Answer::data(json!({
        "id": doc.id(),
        "title": view.title(&doc)?,
        "headings": headings.collect::<Vec<_>>(),
        "blocks": content.blocks.len(),
        "words": count.words,
        "characters": count.characters,
    })))
}

fn export(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let content = view.content(&doc, text(args, "version"))?;
    let script = view.script();
    let format = text(args, "format").unwrap_or("markdown");
    let whole = match format {
        "html" => script.html(&content.blocks),
        "text" => script
            .text(&content.blocks)
            .map(|texts| texts.into_iter().map(|(_, text)| text).collect::<Vec<_>>().join("\n")),
        _ => {
            script.markdown(&content.blocks).map(|pieces| pieces.into_iter().map(|piece| piece.markdown).collect())
        }
    };
    let whole = whole.map_err(|error| told(&error))?;
    let offset = number(args, "offset", 0);
    let rest = whole.char_indices().nth(offset).map_or("", |(at, _)| &whole[at..]);
    let (words, all) = cut(rest, MOST);
    let mut data = json!({ "id": doc.id(), "format": format, "content": words });
    if !all {
        data["next"] = (offset + MOST).into();
    }
    if format == "html" && offset == 0 {
        let omitted = omitted(view, &content.blocks)?;
        if !omitted.is_empty() {
            data["omitted"] = omitted.into();
        }
    }
    Ok(Answer::data(data))
}

/// The blocks that come to nothing in HTML, such as those of an application.
/// What is written in words is always there.
fn omitted(view: &View<'_>, blocks: &[Json]) -> Told<Vec<Json>> {
    let mut omitted = Vec::new();
    for block in blocks.iter().filter(|block| !block["content"].is_array()) {
        view.go_on()?;
        let html = view.script().html(std::slice::from_ref(block)).map_err(|error| told(&error))?;
        if html.trim().is_empty() {
            omitted.push(json!({ "id": block["id"], "kind": block["type"] }));
        }
    }
    Ok(omitted)
}

/// What the editor's core did not manage. Its words are of this server's own.
pub(super) fn told(error: &yueditor_server::Error) -> String {
    match error.code {
        yueditor_server::ErrorCode::TooLarge => "This is too large to be read here.".into(),
        _ => "The server could not read this.".into(),
    }
}
