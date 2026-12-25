use std::cmp::Reverse;

use serde_json::json;

use super::{cut, date, described, flag, folders, number, text, tool, Args, Names};
use crate::http::{Answer, Tool};
use crate::policy::Action;
use crate::view::{Passage, Reader, Told, View};
use crate::Json;

/// Blocks that are shown of one document.
const MOST_BLOCKS: usize = 3;
/// Characters around what was found, on each side; and of the blocks next to it.
const AROUND: usize = 120;
const BESIDE: usize = 80;

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    vec![tool(
        names,
        Action::Read,
        "search_{documents}",
        "Search {documents}",
        "Finds {documents} by their words: all words have to be in it, in any order and case; with `exact`, the whole phrase. Those with the words in the title come first, then the last changed. Shows the blocks where they are, with their ids, and what is before and after. This is a search for words, not for meaning: try other words when nothing is found.",
        json!({ "properties": {
            "query": { "type": "string", "maxLength": 500 },
            "exact": { "type": "boolean", "default": false, "description": "As one phrase." },
            "id": { "type": "string", "maxLength": 128, "description": "Only in this {document}, and then all places in it." },
            "folder": { "type": "string", "maxLength": 128, "description": "Only in the {folder} with this id." },
            "has": { "type": "array", "maxItems": 10, "items": { "type": "string", "maxLength": 64 }, "description": "Only with blocks of all these kinds, such as todo, image, table, code, attachment, board." },
            "trashed": { "type": "boolean", "description": "In the trash instead." },
            "updated_after": { "type": "string", "description": "A date or time in UTC, 2026-12-25 or 2026-12-25T08:00:00Z." },
            "updated_before": { "type": "string", "description": "The same." },
            "limit": { "type": "integer", "minimum": 1, "maximum": 50, "default": 20 },
            "offset": { "type": "integer", "minimum": 0, "default": 0 },
        } }),
        search,
    )]
}

fn search(view: &View<'_>, args: &Args) -> Told<Answer> {
    let query = text(args, "query").unwrap_or_default().trim().to_lowercase();
    let words: Vec<&str> = match flag(args, "exact") {
        Some(true) => vec![&*query].into_iter().filter(|query| !query.is_empty()).collect(),
        _ => query.split_whitespace().collect(),
    };
    let has: Vec<&str> =
        args.get("has").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).collect();
    if words.is_empty() && has.is_empty() {
        return Err("Say what to search for, in `query` or `has`.".into());
    }
    let (after, before) = (date(args, "updated_after")?, date(args, "updated_before")?);
    let folders = folders(view)?;
    let only = text(args, "id");
    let documents = match only {
        Some(id) => vec![view.document(id)?],
        None => view.documents()?,
    };

    let mut found = Vec::new();
    for doc in documents {
        let info = &doc.info;
        if (only.is_none() && info.trashed != flag(args, "trashed").unwrap_or(false))
            || text(args, "folder").is_some_and(|folder| info.folder.as_deref() != Some(folder))
            || after.is_some_and(|after| info.updated < after)
            || before.is_some_and(|before| info.updated >= before)
        {
            continue;
        }
        view.go_on()?;
        // One that is damaged must not hide what is in the others.
        let Ok(content) = view.text(&doc) else { continue };
        let title = view.title(&doc)?.to_lowercase();
        let passages = &content.passages;
        if !has.iter().all(|kind| passages.iter().any(|it| it.kind == *kind)) {
            continue;
        }
        let lower: Vec<String> = passages.iter().map(|it| it.text.to_lowercase()).collect();
        let in_title = words.iter().all(|word| title.contains(word));
        if !words.iter().all(|word| title.contains(word) || lower.iter().any(|text| text.contains(word))) {
            continue;
        }
        // The blocks with most of the words first, and otherwise as they come.
        let mut places: Vec<(usize, usize)> = lower
            .iter()
            .enumerate()
            .map(|(at, text)| (at, words.iter().filter(|word| text.contains(**word)).count()))
            .filter(|(at, count)| if words.is_empty() { has.contains(&&*passages[*at].kind) } else { *count > 0 })
            .collect();
        places.sort_by_key(|(at, count)| (Reverse(*count), *at));
        let most = if only.is_some() { 50 } else { MOST_BLOCKS };
        let blocks: Vec<Json> =
            places.iter().take(most).map(|(at, _)| place(passages, *at, &lower[*at], &words)).collect();
        found.push((!in_title, Reverse(info.updated), places.len(), blocks, doc));
    }
    found.sort_by(|a, b| (a.0, a.1, a.4.id()).cmp(&(b.0, b.1, b.4.id())));

    let (total, offset, limit) = (found.len(), number(args, "offset", 0), number(args, "limit", 20));
    let mut said = Vec::new();
    for (_, _, places, blocks, doc) in found.into_iter().skip(offset).take(limit) {
        let mut one = described(view, &doc, &folders)?;
        one["places"] = places.into();
        one["blocks"] = blocks.into();
        said.push(one);
    }
    let mut answer = json!({ "documents": said, "total": total });
    if offset.saturating_add(limit) < total {
        answer["next"] = (offset + limit).into();
    }
    Ok(Answer::data(answer))
}

/// A block, and a little of those around it.
fn place(passages: &[Passage], at: usize, lower: &str, words: &[&str]) -> Json {
    let passage = &passages[at];
    let first = words.iter().filter_map(|word| lower.find(word)).min().unwrap_or(0);
    // In a few languages the small letters are more, or fewer: then a little beside.
    let start = lower[..first].chars().count().saturating_sub(AROUND);
    let rest = passage.text.char_indices().nth(start).map_or("", |(at, _)| &passage.text[at..]);
    let (words, all) = cut(rest, 2 * AROUND + 60);
    let mut said = json!({
        "id": passage.id,
        "kind": passage.kind,
        "text": format!("{}{words}{}", if start > 0 { "…" } else { "" }, if all { "" } else { "…" }),
    });
    let beside = |passage: Option<&Passage>| {
        let text = passage.map(|it| it.text.trim()).filter(|text| !text.is_empty())?;
        Some(cut(text, BESIDE).0.to_owned())
    };
    if let Some(text) = beside(at.checked_sub(1).and_then(|at| passages.get(at))) {
        said["before"] = text.into();
    }
    if let Some(text) = beside(passages.get(at + 1)) {
        said["after"] = text.into();
    }
    said
}
