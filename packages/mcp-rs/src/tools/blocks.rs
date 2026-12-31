//! Tools that blocks of the application's plugins bring along (`tools` of their
//! schema, `packages/folio/src/model/tool.ts`): what they are called, take and
//! do is said and worked out in the script, as for the assistant in the
//! editor. Nothing here knows any of these blocks.

use serde_json::json;

use super::write::{answer, wish};
use super::{flag, id_schema, text, the, token_schema, tool, writing, Args, Names};
use crate::change::Edit;
use crate::http::{Answer, Tool};
use crate::policy::{parse_date, Action};
use crate::script::BlockTool;
use crate::view::{said, Reader, Told, View};
use crate::Json;

pub fn tools(names: Names, known: Vec<BlockTool>, writes: bool) -> Vec<(Action, Tool<Reader>)> {
    known.into_iter().filter(|it| writes || !it.writes).map(|it| of(names, it)).collect()
}

fn of(names: Names, known: BlockTool) -> (Action, Tool<Reader>) {
    let BlockTool { name, title, about, kind, writes, mut fields, mut required } = known;
    let mut add = |name: &str, schema: Json| fields.insert(name.into(), schema);
    let own = name.clone();
    if writes {
        add("id", id_schema());
        add("request_id", token_schema());
        required.push("id".into());
        let schema = json!({ "properties": fields, "required": required });
        let work = move |view: &View<'_>, args: &Args| change(view, args, &own);
        return writing(false, tool(names, Action::BlocksEdit, &name, &title, &about, schema, work));
    }
    add("id", json!({ "type": "string", "maxLength": 128, "description": "Only in this {document}." }));
    add(
        "today",
        json!({ "type": "string", "maxLength": 10, "description": "The date where the user is, 2026-12-26. Not needed when `get_time` knows where the user is." }),
    );
    let about = format!("{about} It looks in all {{documents}}, or with `id` in that one: `id` in the answer is the {{document}}, `block` the block.");
    let schema = json!({ "properties": fields, "required": required });
    let work = move |view: &View<'_>, args: &Args| read(view, args, &own, &kind);
    tool(names, Action::Read, &name, &title, &about, schema, work)
}

/// The arguments that are the tool's own.
fn own(args: &Args, today: &str) -> Args {
    let ours = ["id", "request_id", "block", "new", "after", "why"];
    let mut own: Args = args
        .iter()
        .filter(|(name, _)| !ours.contains(&name.as_str()))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    own.insert("today".into(), today.into());
    own
}

fn read(view: &View<'_>, args: &Args, name: &str, kind: &str) -> Told<Answer> {
    let (now, _) = view.today();
    let today = text(args, "today").unwrap_or(&now);
    if today.len() != 10 || parse_date(today).is_none() {
        return Err("`today` has to be a date like 2026-12-26.".into());
    }
    let only = text(args, "id");
    let block = text(args, "block");
    let mut documents = match only {
        Some(_) => vec![the(view, args)?],
        None => view.documents()?,
    };
    documents.retain(|doc| only.is_some() || !doc.info.trashed);
    documents.sort_by(|a, b| (b.info.updated, a.id()).cmp(&(a.info.updated, b.id())));
    let asked = Json::Object(own(args, today));
    let mut found = Vec::new();
    for doc in &documents {
        view.go_on()?;
        // One that is damaged must not hide what is in the others.
        let Ok(content) = view.text(doc) else { continue };
        if !content.passages.iter().any(|it| it.kind == kind) {
            continue;
        }
        let Ok(document) = view.content(doc, None) else { continue };
        // In another document there is no block with this id.
        if only.is_none() && block.is_some_and(|id| !document.blocks.iter().any(|it| it["id"] == id)) {
            continue;
        }
        for mut one in
            view.script().ask_blocks(&document.blocks, name, &asked, block).map_err(|error| said(&error))??
        {
            let Some(fields) = one.as_object_mut() else { continue };
            fields.insert("id".into(), doc.id().into());
            fields.insert("title".into(), view.title(doc)?.into());
            found.push(one);
        }
    }
    Ok(Answer::data(json!({ "found": found, "today": today })))
}

fn change(view: &View<'_>, args: &Args, name: &str) -> Told<Answer> {
    let doc = the(view, args)?;
    let (today, _) = view.today();
    let mut edit = json!({ "do": "tool", "tool": name, "args": own(args, &today) });
    if flag(args, "new").unwrap_or(false) {
        edit["block"] = Json::Null;
    } else if let Some(block) = text(args, "block") {
        edit["block"] = block.into();
    }
    if let Some(after) = text(args, "after") {
        edit["after"] = after.into();
    }
    Ok(answer(view.change(&doc, &wish(args, Action::BlocksEdit, vec![Edit::new(edit)]))?))
}
