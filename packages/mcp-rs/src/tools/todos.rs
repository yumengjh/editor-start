//! To-dos across documents, where the editor of the application has the
//! plugin `@yumg/yuetodo`. Changing and deleting them is `blocks.edit`; only
//! to add one where the user keeps them is an action of its own.

use serde_json::json;

use super::write::{answer, deed, wish};
use super::{flag, id_schema, number, text, texts, the, token_schema, tool, why_schema, writing, Args, Names};
use crate::change::Edit;
use crate::http::{Answer, Tool};
use crate::manage::Deed;
use crate::policy::{format_date, parse_date, Action, Decision, OwnAction};
use crate::view::{Reader, Told, View};
use crate::Json;

/// To add to the document that is there for them, or to begin it.
pub(crate) const ADD: Action = Action::Own("todos.add");
/// For [`Grant::parse_with`](crate::policy::Grant::parse_with), where there are to-dos.
pub const OWN: &[OwnAction] =
    &[OwnAction { name: "todos.add", defaults: [Decision::No, Decision::Auto, Decision::Auto] }];

pub fn tools(names: Names, inbox: &'static str, writes: bool) -> Vec<(Action, Tool<Reader>)> {
    let line = |more: &str| json!({ "type": "string", "minLength": 1, "maxLength": 2000, "description": format!("One line of Markdown, without the box in front.{more}") });
    let due = "The day, 2026-12-30.";
    let time = "To be reminded at on that day, 09:30. Only with a day.";
    let list = tool(
        names,
        Action::Read,
        "list_todos",
        "List to-dos",
        "To-dos of all {documents}, in the lists the user sees them in, without those that they left out there. `todo` is the id of its block, `parent` the to-do it is a step of.",
        json!({ "properties": {
            "view": { "type": "string", "enum": ["all", "today", "important", "planned"], "default": "all", "description": "`today`: due today or before. `planned`: all with a date, by date." },
            "done": { "type": "boolean", "default": false, "description": "Those that are done, instead of the others." },
            "today": { "type": "string", "maxLength": 10, "description": "The date where the user is, 2026-12-26. Without it: that in UTC, which may be another one." },
            "id": { "type": "string", "maxLength": 128, "description": "Only in this {document}." },
            "folder": { "type": "string", "maxLength": 128, "description": "Only in the {folder} with this id." },
            "limit": { "type": "integer", "minimum": 1, "maximum": 500, "default": 100 },
            "offset": { "type": "integer", "minimum": 0, "default": 0 },
        } }),
        list_todos,
    );
    if !writes {
        return vec![list];
    }
    let add = tool(
        names,
        ADD,
        "add_todos",
        "Add to-dos",
        "Add to-dos, each `{\"text\":…,\"due\":\"2026-12-30\",\"time\":\"09:30\",\"important\":true}` with only `text` needed. They go into the {document} where the user keeps them, after the last one there; it is begun if there is none. With `id` they go into another one. The answer says what was understood.",
        json!({ "required": ["todos", "why"], "properties": {
            "todos": { "type": "array", "minItems": 1, "maxItems": 50, "items": {
                "type": "object", "required": ["text"], "additionalProperties": false, "properties": {
                    "text": line(""),
                    "due": { "type": "string", "maxLength": 10, "description": due },
                    "time": { "type": "string", "maxLength": 5, "description": time },
                    "important": { "type": "boolean" },
                },
            } },
            "id": { "type": "string", "maxLength": 128, "description": "Another {document} than that for to-dos." },
            "folder": { "type": "string", "maxLength": 128, "description": "The {folder} for a new {document}, if one has to be begun and there are several." },
            "why": why_schema(), "request_id": token_schema(),
        } }),
        move |view, args| add_todos(view, args, inbox),
    );
    let update = tool(
        names,
        Action::BlocksEdit,
        "update_todos",
        "Change to-dos",
        "Tick to-dos of a {document}, or give them another date, star or text: each of `todos` is `{\"todo\":…}` with what is to be different of `checked`, `text`, `due`, `time`, `important`. What is not said stays as it is.",
        json!({ "required": ["id", "todos", "why"], "properties": {
            "id": id_schema(),
            "todos": { "type": "array", "minItems": 1, "maxItems": 100, "items": {
                "type": "object", "required": ["todo"], "additionalProperties": false, "properties": {
                    "todo": { "type": "string", "minLength": 1, "maxLength": 128, "description": "The id of its block." },
                    "checked": { "type": "boolean" },
                    "text": line(" Instead of all that is there."),
                    "due": { "type": "string", "maxLength": 10, "description": format!("{due} `none` takes it away, and the time.") },
                    "time": { "type": "string", "maxLength": 5, "description": format!("{time} `none` takes it away.") },
                    "important": { "type": "boolean" },
                },
            } },
            "why": why_schema(), "request_id": token_schema(),
        } }),
        update_todos,
    );
    let delete = tool(
        names,
        Action::BlocksEdit,
        "delete_todos",
        "Delete to-dos",
        "Take to-dos out of a {document}, with the steps beneath them. One that is done is ticked with `update_todos`, not deleted.",
        json!({ "required": ["id", "todos", "why"], "properties": {
            "id": id_schema(),
            "todos": { "type": "array", "minItems": 1, "maxItems": 100, "items": { "type": "string", "maxLength": 128 }, "description": "The ids of their blocks." },
            "why": why_schema(), "request_id": token_schema(),
        } }),
        delete_todos,
    );
    vec![list, writing(true, add), writing(false, update), writing(false, delete)]
}

fn is_day(text: &str) -> bool {
    text.len() == 10 && parse_date(text).is_some()
}

fn is_time(text: &str) -> bool {
    text.len() == 5 && parse_date(&format!("2026-01-01T{text}:00Z")).is_some()
}

fn list_todos(view: &View<'_>, args: &Args) -> Told<Answer> {
    let now = format_date(view.now());
    let today = text(args, "today").unwrap_or(&now[..10]);
    if !is_day(today) {
        return Err("`today` has to be a date like 2026-12-26.".into());
    }
    let (only, inside) = (text(args, "id"), text(args, "folder"));
    let folders = super::folders(view)?;
    if inside.is_some_and(|folder| !folders.contains_key(folder)) {
        return Err("There is no `folder` with this id, or this key may not see it.".into());
    }
    let left_out = |folder: Option<&str>| folder.and_then(|id| folders.get(id)).is_some_and(|it| it.info.no_todos);
    let mut documents = match only {
        Some(_) => vec![the(view, args)?],
        None => view.documents()?,
    };
    // One that was asked for by its name is not left out.
    documents.retain(|doc| {
        let folder = doc.info.folder.as_deref();
        only.is_some()
            || (!doc.info.trashed
                && inside.is_none_or(|inside| folder == Some(inside))
                && (doc.info.inbox || !(doc.info.no_todos || (inside.is_none() && left_out(folder)))))
    });
    documents.sort_by(|a, b| (b.info.updated, a.id()).cmp(&(a.info.updated, b.id())));

    let done = flag(args, "done").unwrap_or(false);
    let mut found = Vec::new();
    for doc in &documents {
        view.go_on()?;
        // One that is damaged must not hide what is in the others.
        let Ok(content) = view.text(doc) else { continue };
        if !content.passages.iter().any(|it| it.kind == "todo") {
            continue;
        }
        let Ok(document) = view.content(doc, None) else { continue };
        let tasks = view.script().tasks(&document.blocks).map_err(|error| crate::view::said(&error))?;
        for mut task in tasks.into_iter().filter(|task| task["checked"] == done) {
            let Some(fields) = task.as_object_mut() else { continue };
            let todo = fields.remove("id").unwrap_or_default();
            fields.insert("todo".into(), todo);
            fields.insert("id".into(), doc.id().into());
            fields.insert("title".into(), view.title(doc)?.into());
            found.push(task);
        }
    }
    if let Some(list) = text(args, "view").filter(|list| *list != "all") {
        let places = view.script().tasks_in(&found, list, today).map_err(|error| crate::view::said(&error))?;
        found = places.into_iter().filter_map(|at| found.get(at).cloned()).collect();
    }
    let (total, offset, limit) = (found.len(), number(args, "offset", 0), number(args, "limit", 100));
    let said: Vec<Json> = found.into_iter().skip(offset).take(limit).collect();
    let mut answer = json!({ "todos": said, "total": total, "today": today });
    if text(args, "today").is_none() {
        answer["note"] =
            "`today` is the date in UTC. Say it yourself if it is another one where the user is.".into();
    }
    if offset.saturating_add(limit) < total {
        answer["next"] = (offset + limit).into();
    }
    Ok(Answer::data(answer))
}

/// What an agent says about a to-do, as its properties: `null` takes one away.
fn props(todo: &Args) -> Told<Json> {
    let mut props = json!({});
    if let Some(checked) = flag(todo, "checked") {
        props["checked"] = checked.into();
    }
    if let Some(important) = flag(todo, "important") {
        props["important"] = if important { true.into() } else { Json::Null };
    }
    for (name, is, like) in
        [("due", is_day as fn(&str) -> bool, "a date like 2026-12-30"), ("time", is_time, "a time like 09:30")]
    {
        match text(todo, name) {
            None => {}
            Some("none") => props[name] = Json::Null,
            Some(value) if is(value) => props[name] = value.into(),
            Some(_) => return Err(format!("`{name}` has to be {like}.")),
        }
    }
    Ok(props)
}

fn each(args: &Args) -> impl Iterator<Item = &Args> {
    args.get("todos").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_object)
}

fn add_todos(view: &View<'_>, args: &Args, inbox: &str) -> Told<Answer> {
    let one = |todo: &Args| Ok(json!({ "text": text(todo, "text").unwrap_or_default(), "props": props(todo)? }));
    let todos = each(args).map(one).collect::<Told<Vec<_>>>()?;
    // For an agent whose client leaves out what it does not know.
    let understood = todos.iter().map(|todo| {
        let mut said = todo["props"].clone();
        said["text"] = todo["text"].clone();
        said
    });
    let understood: Vec<Json> = understood.collect();
    let edit = json!({ "do": "todos", "todos": todos });
    let (doc, action) = match text(args, "id") {
        Some(id) => (Some(view.document(id)?), Action::BlocksAppend),
        None => (view.inbox(inbox)?, ADD),
    };
    if let Some(doc) = doc {
        let mut said = answer(view.change(&doc, &wish(args, action, vec![Edit::new(edit)]))?);
        if let Some(data) = &mut said.data {
            data["id"] = doc.id().into();
            data["todos"] = understood.into();
        }
        return Ok(said);
    }
    let (done, id) = view.begin_inbox(
        inbox,
        text(args, "folder"),
        edit,
        text(args, "why").unwrap_or_default(),
        text(args, "request_id"),
    )?;
    let id = if matches!(done, Deed::Done) { id.into() } else { Json::Null };
    Ok(deed(done, json!({ "id": id, "todos": understood })))
}

fn update_todos(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let one = |todo: &Args| {
        let mut edit = json!({ "do": "todo", "todo": todo.get("todo"), "props": props(todo)? });
        if let Some(text) = text(todo, "text") {
            edit["text"] = text.into();
        }
        Ok(Edit::new(edit))
    };
    let edits = each(args).map(one).collect::<Told<Vec<_>>>()?;
    Ok(answer(view.change(&doc, &wish(args, Action::BlocksEdit, edits))?))
}

fn delete_todos(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let edit = json!({ "do": "deleteTodos", "todos": texts(args, "todos") });
    Ok(answer(view.change(&doc, &wish(args, Action::BlocksEdit, vec![Edit::new(edit)]))?))
}
