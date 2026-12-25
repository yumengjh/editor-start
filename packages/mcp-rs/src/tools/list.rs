use std::cmp::Reverse;

use serde_json::json;

use super::{date, described, flag, folders, number, text, tool, Args, Names};
use crate::http::{Answer, Tool};
use crate::policy::{format_date, Action};
use crate::view::{Reader, Told, View};
use crate::Json;

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    vec![
        tool(
            names,
            Action::Read,
            "list_{folders}",
            "List {folders}",
            "All {folders}, with how many {documents} are in each. Those in the trash do not count.",
            json!({}),
            list_folders,
        ),
        tool(
            names,
            Action::Read,
            "list_{documents}",
            "List {documents}",
            "The {documents}, without what is in them, the last changed first. When there are more, `next` is the `offset` for the following ones. To find something by its words, search instead.",
            json!({ "properties": {
                "folder": { "type": "string", "maxLength": 128, "description": "Only in the {folder} with this id." },
                "pinned": { "type": "boolean", "description": "Only those that are pinned, or only those that are not." },
                "trashed": { "type": "boolean", "description": "Those in the trash instead of the others." },
                "updated_after": { "type": "string", "description": "A date or time in UTC, 2026-12-25 or 2026-12-25T08:00:00Z." },
                "updated_before": { "type": "string", "description": "The same." },
                "sort": { "type": "string", "enum": ["updated", "created", "title"], "default": "updated" },
                "limit": { "type": "integer", "minimum": 1, "maximum": 200, "default": 50 },
                "offset": { "type": "integer", "minimum": 0, "default": 0 },
            } }),
            list_documents,
        ),
    ]
}

fn list_folders(view: &View<'_>, _: &Args) -> Told<Answer> {
    let documents = view.documents()?;
    let folders = view.folders()?.into_iter().map(|folder| {
        let inside = |doc: &&crate::view::Doc| !doc.info.trashed && doc.info.folder.as_ref() == Some(&folder.id);
        let mut said = json!({
            "id": folder.id,
            "title": folder.info.title,
            "documents": documents.iter().filter(inside).count(),
        });
        if let Some(parent) = &folder.info.folder {
            said["folder"] = parent.as_str().into();
        }
        (folder, said)
    });
    let (folders, mut said): (Vec<_>, Vec<Json>) = folders.unzip();
    // One that it may not see is not named.
    for one in &mut said {
        if one["folder"].as_str().is_some_and(|parent| !folders.iter().any(|it| it.id == parent)) {
            one.as_object_mut().map(|one| one.remove("folder"));
        }
    }
    Ok(Answer::data(json!({ "folders": said })))
}

fn list_documents(view: &View<'_>, args: &Args) -> Told<Answer> {
    let (after, before) = (date(args, "updated_after")?, date(args, "updated_before")?);
    let folders = folders(view)?;
    if let Some(folder) = text(args, "folder") {
        if !folders.contains_key(folder) {
            return Err("There is no such folder, or this key may not see it.".into());
        }
    }
    let mut documents = view.documents()?;
    documents.retain(|doc| {
        let info = &doc.info;
        info.trashed == flag(args, "trashed").unwrap_or(false)
            && text(args, "folder").is_none_or(|folder| info.folder.as_deref() == Some(folder))
            && flag(args, "pinned").is_none_or(|pinned| info.pinned == pinned)
            && after.is_none_or(|after| info.updated >= after)
            && before.is_none_or(|before| info.updated < before)
    });
    match text(args, "sort") {
        Some("title") => {
            let mut titled = Vec::with_capacity(documents.len());
            for doc in documents {
                view.go_on()?;
                titled.push((view.title(&doc)?.to_lowercase(), doc));
            }
            titled.sort_by(|a, b| (&a.0, a.1.id()).cmp(&(&b.0, b.1.id())));
            documents = titled.into_iter().map(|(_, doc)| doc).collect();
        }
        Some("created") => {
            documents.sort_by(|a, b| (Reverse(a.info.created), a.id()).cmp(&(Reverse(b.info.created), b.id())))
        }
        _ => documents.sort_by(|a, b| (Reverse(a.info.updated), a.id()).cmp(&(Reverse(b.info.updated), b.id()))),
    }
    let (total, offset, limit) = (documents.len(), number(args, "offset", 0), number(args, "limit", 50));
    let mut said = Vec::new();
    for doc in documents.iter().skip(offset).take(limit) {
        view.go_on()?;
        said.push(described(view, doc, &folders)?);
    }
    let mut answer = json!({ "documents": said, "total": total, "now": format_date(view.now()) });
    if offset.saturating_add(limit) < total {
        answer["next"] = (offset + limit).into();
    }
    Ok(Answer::data(answer))
}
