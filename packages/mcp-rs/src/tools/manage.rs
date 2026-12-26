use serde_json::json;

use super::write::{deed, restore};
use super::{flag, id_schema, text, texts, the, token_schema, tool, why_schema, writing, Args, Names};
use crate::http::{Answer, Tool};
use crate::manage::{Act, Deed};
use crate::policy::Action;
use crate::view::{Reader, Told, View};
use crate::Json;

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    let ids = json!({ "type": "array", "minItems": 1, "maxItems": 50, "items": { "type": "string", "maxLength": 128 }, "description": "The ids of the {documents}." });
    let title = json!({ "type": "string", "minLength": 1, "maxLength": 100 });
    let folder =
        json!({ "type": "string", "minLength": 1, "maxLength": 128, "description": "The id of the {folder}." });
    vec![
        writing(
            false,
            tool(
                names,
                Action::ItemsFlags,
                "update_{documents}",
                "Pin or protect {documents}",
                "Pin {documents} to the top of their list, or mark them as read-only; or take that away.",
                json!({ "required": ["ids", "why"], "properties": {
                    "ids": ids, "pinned": { "type": "boolean" }, "read_only": { "type": "boolean" },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                flags,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::ItemsMove,
                "move_{documents}",
                "Move {documents}",
                "Put {documents} into another `folder` (its id), or into a `new_folder` (its title) that is made for them in the same step. The user then decides about both at once.",
                json!({ "required": ["ids", "why"], "properties": {
                    "ids": ids, "folder": folder,
                    "new_folder": { "type": "string", "minLength": 1, "maxLength": 100, "description": "Instead of `folder`: the title of a new {folder} to put them into." },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                move_documents,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::ItemsTrash,
                "trash_{documents}",
                "Throw {documents} away",
                "Put {documents} into the trash. The user can still get them back for some time.",
                json!({ "required": ["ids", "why"], "properties": {
                    "ids": ids, "why": why_schema(), "request_id": token_schema(),
                } }),
                |view, args| act(view, args, &Act::Trash),
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::ItemsTrash,
                "restore_{documents}",
                "Get {documents} back",
                "Take {documents} out of the trash. `list_{documents}` with `trashed` has those that are in it.",
                json!({ "required": ["ids", "why"], "properties": {
                    "ids": ids, "why": why_schema(), "request_id": token_schema(),
                } }),
                |view, args| act(view, args, &Act::Restore),
            ),
        ),
        writing(
            true,
            tool(
                names,
                Action::FoldersManage,
                "create_{folder}",
                "New {folder}",
                "Make a new, empty {folder}; to make one and put {documents} into it, use `move_{documents}` with `new_folder` instead.",
                json!({ "required": ["title", "why"], "properties": {
                    "title": title, "why": why_schema(), "request_id": token_schema(),
                } }),
                name_folder,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::FoldersManage,
                "rename_{folder}",
                "Rename a {folder}",
                "Give a {folder} another name.",
                json!({ "required": ["folder", "title", "why"], "properties": {
                    "folder": folder, "title": title, "why": why_schema(), "request_id": token_schema(),
                } }),
                name_folder,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::FoldersManage,
                "delete_{folder}",
                "Delete a {folder}",
                "Delete a {folder}, and put all {documents} in it into the trash. The user is always asked.",
                json!({ "required": ["folder", "why"], "properties": {
                    "folder": folder, "why": why_schema(), "request_id": token_schema(),
                } }),
                |view, args| {
                    let said = |name| text(args, name).unwrap_or_default();
                    let done = view.delete_folder(said("folder"), said("why"), text(args, "request_id"))?;
                    Ok(deed(done, Json::Null))
                },
            ),
        ),
        writing(
            true,
            tool(
                names,
                Action::HistorySave,
                "save_version",
                "Save a version",
                "Keep a {document} as it is now as a version with a name, before something larger.",
                json!({ "required": ["id", "name"], "properties": {
                    "id": id_schema(),
                    "name": { "type": "string", "minLength": 1, "maxLength": 100 },
                    "note": { "type": "string", "maxLength": 500 },
                } }),
                |view, args| {
                    let doc = the(view, args)?;
                    let id = view.save_version(&doc, text(args, "name").unwrap_or_default(), text(args, "note"))?;
                    Ok(Answer::data(json!({ "status": "applied", "version": id })))
                },
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::HistoryRestore,
                "restore_version",
                "Restore a version",
                "Make a {document} what it was in an earlier version, or only some of its blocks. The user sees what would be different.",
                json!({ "required": ["id", "version", "why"], "properties": {
                    "id": id_schema(),
                    "version": { "type": "string", "minLength": 1, "maxLength": 128, "description": "The id of the version." },
                    "blocks": { "type": "array", "minItems": 1, "maxItems": 500, "items": { "type": "string", "maxLength": 128 }, "description": "Only these blocks of it. Without it: all." },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                restore,
            ),
        ),
    ]
}

fn act(view: &View<'_>, args: &Args, what: &Act<'_>) -> Told<Answer> {
    let why = text(args, "why").unwrap_or_default();
    Ok(deed(view.act(&texts(args, "ids"), what, why, text(args, "request_id"))?, Json::Null))
}

fn move_documents(view: &View<'_>, args: &Args) -> Told<Answer> {
    match (text(args, "folder"), text(args, "new_folder").map(str::trim).filter(|title| !title.is_empty())) {
        // Often it is the title of one that was asked for and is not there yet.
        (Some(folder), None) if view.folders()?.iter().all(|it| it.id != folder) => Err(
            "There is no `folder` with this id, or this key may not see it. To make a new one for these, give its title as `new_folder`."
                .into(),
        ),
        (Some(folder), None) => act(view, args, &Act::Move { folder }),
        (None, Some(title)) => {
            let why = text(args, "why").unwrap_or_default();
            let (done, id) = view.move_to_new(&texts(args, "ids"), title, why, text(args, "request_id"))?;
            Ok(deed(done, json!({ "folder": id })))
        }
        _ => Err("Give `folder` or `new_folder`, one of them.".into()),
    }
}

fn flags(view: &View<'_>, args: &Args) -> Told<Answer> {
    let (pinned, read_only) = (flag(args, "pinned"), flag(args, "read_only"));
    if pinned.or(read_only).is_none() {
        return Err("Give `pinned` or `read_only`.".into());
    }
    act(view, args, &Act::Flags { pinned, read_only })
}

fn name_folder(view: &View<'_>, args: &Args) -> Told<Answer> {
    let said = |name| text(args, name).unwrap_or_default();
    let (done, id) =
        view.name_folder(text(args, "folder"), said("title").trim(), said("why"), text(args, "request_id"))?;
    // A new one has no id until the user agrees, so nothing can be put into it.
    let waits = matches!(done, Deed::Asked(_)) && text(args, "folder").is_none();
    let note = waits.then_some(
        "The user decides in the application; it has no id until then. If something is to go into it, take this back with `withdraw_request` and use `move_{documents}` with `new_folder`.",
    );
    let mut more = json!({ "folder": id });
    if let Some(note) = note {
        more["note"] = note.into();
    }
    Ok(deed(done, more))
}
