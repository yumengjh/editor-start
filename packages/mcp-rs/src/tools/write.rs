use base64::prelude::{Engine, BASE64_STANDARD};
use serde_json::json;

use super::{flag, id_schema, rev_schema, text, texts, the, token_schema, tool, why_schema, writing, Args, Names};
use crate::change::{Edit, Outcome, Wish};
use crate::http::{Answer, Tool};
use crate::manage::Deed;
use crate::policy::Action;
use crate::view::{Reader, Told, View};
use crate::Json;

/// Characters of Markdown in one call.
const MOST: u64 = 200_000;
const PICTURES: [&str; 5] = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"];

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    let markdown = |about: &str| json!({ "type": "string", "maxLength": MOST, "description": about });
    let together = json!({ "type": "string", "minLength": 1, "maxLength": 40, "description": "The same word for edits that only make sense together, wherever they are: the user accepts or rejects them as one. Leave it out for all others, so that they can take a part." });
    let own_why = json!({ "type": "string", "maxLength": 300, "description": "Why this one, where that is not what `why` says." });
    vec![
        writing(
            false,
            tool(
                names,
                Action::BlocksEdit,
                "edit_{document}",
                "Edit a {document}",
                "Put other words in the place of some in a {document}: each of `edits` is `{\"old\":…,\"new\":…}`. `old` is Markdown exactly as reading it gives, and has to be there only once; give more of the text around it if it is not. Everything else stays as it is.",
                json!({ "required": ["id", "edits", "why"], "properties": {
                    "id": id_schema(),
                    "edits": { "type": "array", "minItems": 1, "maxItems": 100, "items": {
                        "type": "object", "required": ["old", "new"], "additionalProperties": false, "properties": {
                            "old": { "type": "string", "minLength": 1, "maxLength": MOST },
                            "new": { "type": "string", "maxLength": MOST },
                            "all": { "type": "boolean", "default": false, "description": "Everywhere it is." },
                            "why": own_why, "together": together,
                        },
                    } },
                    "why": why_schema(), "rev": rev_schema(), "request_id": token_schema(),
                } }),
                edit,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::BlocksEdit,
                "update_blocks",
                "Change blocks",
                "Change blocks by their ids, with the `rev` from reading; `edits` are `{\"do\":\"set\",\"block\":…,\"markdown\":…}`, `{\"do\":\"insert\",\"after\":…,\"markdown\":…}`, `{\"do\":\"move\",\"blocks\":[…],\"after\":…}` or `{\"do\":\"delete\",\"blocks\":[…]}`. They are done in order, all or none. What is inserted comes as new blocks after the one that is named.",
                json!({ "required": ["id", "rev", "edits", "why"], "properties": {
                    "id": id_schema(),
                    "rev": rev_schema(),
                    "edits": { "type": "array", "minItems": 1, "maxItems": 200, "items": {
                        "type": "object", "required": ["do"], "additionalProperties": false, "properties": {
                            "do": { "type": "string", "enum": ["set", "insert", "move", "delete"] },
                            "block": { "type": "string", "maxLength": 128, "description": "For `set`: the id of the block." },
                            "blocks": { "type": "array", "minItems": 1, "maxItems": 500, "items": { "type": "string", "maxLength": 128 }, "description": "For `move` and `delete`: the ids of the blocks." },
                            "after": { "type": "string", "maxLength": 128, "description": "For `insert` and `move`: the id of the block they come after, or `start`." },
                            "markdown": markdown("For `set` and `insert`."),
                            "why": own_why, "together": together,
                        },
                    } },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                update,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::BlocksEdit,
                "offer_versions",
                "Offer several versions",
                "Offer the user two or more `versions` of one block to choose from, each `{\"name\":…,\"markdown\":…}`, with the `rev` from reading. Use it when they ask for some, or when it is a matter of taste. They are shown in the {document}, in the place of the block; the user looks at each there and takes one, or none. It is always the user who decides about this. `get_requests` says which one was `accepted`.",
                json!({ "required": ["id", "rev", "block", "versions", "why"], "properties": {
                    "id": id_schema(),
                    "rev": rev_schema(),
                    "block": { "type": "string", "minLength": 1, "maxLength": 128, "description": "The id of the block." },
                    "versions": { "type": "array", "minItems": 2, "maxItems": 6, "items": {
                        "type": "object", "required": ["name", "markdown"], "additionalProperties": false, "properties": {
                            "name": { "type": "string", "minLength": 1, "maxLength": 24, "description": "What to tell it from the others by, in a word or two, in the language of the user: `shorter`." },
                            "markdown": markdown("The whole block, in this version."),
                            "why": own_why,
                        },
                    } },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                offer,
            ),
        ),
        writing(
            true,
            tool(
                names,
                Action::BlocksAppend,
                "append_to_{document}",
                "Add to a {document}",
                "Add Markdown at the end of a {document}, or at the end of the part under a heading.",
                json!({ "required": ["id", "markdown", "why"], "properties": {
                    "id": id_schema(),
                    "markdown": markdown("What to add."),
                    "section": { "type": "string", "maxLength": 128, "description": "The id of a heading." },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                append,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::BlocksReplaceAll,
                "replace_{document}",
                "Rewrite a {document}",
                "Give a {document} other content, all of it. Only for a real rewrite: the user has to look at everything that is different. Blocks that say the same as before stay.",
                json!({ "required": ["id", "rev", "markdown", "why"], "properties": {
                    "id": id_schema(), "rev": rev_schema(),
                    "markdown": markdown("The whole {document}."),
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                replace,
            ),
        ),
        writing(
            true,
            tool(
                names,
                Action::ItemsCreate,
                "create_{document}",
                "New {document}",
                "Make a new {document} of Markdown. Its first line is its title where the application has none of its own.",
                json!({ "required": ["markdown", "why"], "properties": {
                    "markdown": { "type": "string", "minLength": 1, "maxLength": MOST },
                    "folder": { "type": "string", "maxLength": 128, "description": "The id of the {folder} for it. Needed when there are several." },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                create,
            ),
        ),
        writing(
            true,
            tool(
                names,
                Action::FilesAdd,
                "add_file",
                "Add a file",
                "Put a small picture or attachment, up to about 700 KB, into a {document} as a block of its own. Larger ones are not supported yet: the user can add them in the application.",
                json!({ "required": ["id", "name", "type", "base64", "why"], "properties": {
                    "id": id_schema(),
                    "name": { "type": "string", "minLength": 1, "maxLength": 200, "description": "The name of the file, or what is to be seen on a picture." },
                    "type": { "type": "string", "minLength": 3, "maxLength": 100, "description": "Such as image/png or application/pdf." },
                    "base64": { "type": "string", "minLength": 1, "description": "The file." },
                    "after": { "type": "string", "maxLength": 128, "description": "The id of the block it comes after, or `start`. Without it: at the end." },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                add_file,
            ),
        ),
    ]
}

pub(super) fn answer(outcome: Outcome) -> Answer {
    Answer::data(match outcome {
        Outcome::Applied { rev, changes } => json!({ "status": "applied", "rev": rev, "changes": changes }),
        Outcome::Pending { request, changes, because } => {
            let mut said = json!({
                "status": "pending",
                "request": request,
                "changes": changes,
                "note": "The user decides in the application. Until then nothing is different there.",
            });
            if let Some(because) = because {
                said["note"] = format!("The user decides about this one, because {because}.").into();
            }
            said
        }
    })
}

pub(super) fn deed(deed: Deed, more: Json) -> Answer {
    let mut said = match deed {
        Deed::Done => json!({ "status": "applied" }),
        Deed::Asked(id) => {
            json!({ "status": "pending", "request": id, "note": "The user decides in the application." })
        }
    };
    if let (Some(said), Json::Object(more)) = (said.as_object_mut(), more) {
        said.extend(more.into_iter().filter(|(_, value)| !value.is_null()));
    }
    Answer::data(said)
}

pub(super) fn wish<'a>(args: &'a Args, action: Action, edits: Vec<Edit>) -> Wish<'a> {
    Wish {
        action,
        edits,
        whole: None,
        versions: Vec::new(),
        why: text(args, "why").unwrap_or_default(),
        rev: text(args, "rev"),
        token: text(args, "request_id"),
    }
}

/// Every edit with what the agent says about it.
fn edits(args: &Args, made: &dyn Fn(&Args) -> Told<Json>) -> Told<Vec<Edit>> {
    let all = args.get("edits").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_object);
    let one = |edit: &Args| {
        let word = |name| text(edit, name).map(String::from);
        Ok(Edit { edit: made(edit)?, why: word("why"), together: word("together") })
    };
    all.map(one).collect()
}

fn edit(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let edits = edits(args, &|edit| {
        let field = |name: &str| edit.get(name).cloned().unwrap_or_default();
        Ok(json!({ "do": "replace", "old": field("old"), "new": field("new"), "all": flag(edit, "all") }))
    })?;
    Ok(answer(view.change(&doc, &wish(args, Action::BlocksEdit, edits))?))
}

/// `start` or a block, for the script.
fn after(args: &Args) -> Told<Json> {
    match text(args, "after") {
        Some("start") => Ok(Json::Null),
        Some(id) => Ok(id.into()),
        None => Err("`after` is missing: the id of a block, or `start`.".into()),
    }
}

fn update(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let edits = edits(args, &|edit| {
        let what = text(edit, "do").unwrap_or_default();
        let need = |name: &str| {
            let value = edit.get(name).filter(|it| !it.is_null()).cloned();
            value.ok_or_else(|| format!("`{name}` is missing for `{what}`."))
        };
        Ok(match what {
            "set" => json!({ "do": what, "block": need("block")?, "markdown": need("markdown")? }),
            "insert" => json!({ "do": what, "after": after(edit)?, "markdown": need("markdown")? }),
            "move" => json!({ "do": what, "after": after(edit)?, "move": need("blocks")? }),
            _ => json!({ "do": "delete", "delete": need("blocks")? }),
        })
    })?;
    // Only new blocks at the end change nothing that is there.
    Ok(answer(view.change(&doc, &wish(args, Action::BlocksEdit, edits))?))
}

fn offer(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let block = text(args, "block").unwrap_or_default();
    let all = args.get("versions").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_object);
    let (mut versions, mut edits) = (Vec::new(), Vec::new());
    for version in all {
        let name = text(version, "name").unwrap_or_default().trim();
        if name.is_empty() || versions.contains(&name) {
            return Err("Every version needs a name of its own.".into());
        }
        let edit =
            json!({ "do": "set", "block": block, "markdown": text(version, "markdown").unwrap_or_default() });
        edits.push(Edit { edit, why: text(version, "why").map(String::from), together: None });
        versions.push(name);
    }
    let wish = Wish { versions, ..wish(args, Action::BlocksEdit, edits) };
    Ok(answer(view.change(&doc, &wish)?))
}

fn append(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let edit = json!({ "do": "append", "section": text(args, "section"), "markdown": text(args, "markdown").unwrap_or_default() });
    Ok(answer(view.change(&doc, &wish(args, Action::BlocksAppend, vec![Edit::new(edit)]))?))
}

fn replace(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let edit = json!({ "do": "write", "markdown": text(args, "markdown").unwrap_or_default() });
    Ok(answer(view.change(&doc, &wish(args, Action::BlocksReplaceAll, vec![Edit::new(edit)]))?))
}

fn create(view: &View<'_>, args: &Args) -> Told<Answer> {
    let said = |name| text(args, name).unwrap_or_default();
    let (done, id) = view.create(text(args, "folder"), said("markdown"), said("why"), text(args, "request_id"))?;
    let rev = match done {
        Deed::Done => view.content(&view.document(&id)?, None)?.rev.into(),
        Deed::Asked(_) => Json::Null,
    };
    let id = if id.is_empty() { Json::Null } else { id.into() };
    Ok(deed(done, json!({ "id": id, "rev": rev })))
}

fn add_file(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let said = |name| text(args, name).unwrap_or_default();
    let kind = said("type").to_ascii_lowercase();
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || b"/+-.".contains(&byte);
    if !kind.contains('/') || !kind.bytes().all(plain) {
        return Err("`type` has to be a media type such as image/png.".into());
    }
    let bytes = BASE64_STANDARD.decode(said("base64").trim()).map_err(|_| "`base64` is not valid.")?;
    let src = format!("data:{kind};base64,{}", BASE64_STANDARD.encode(&bytes));
    let id = crate::write::new_id().map_err(|_| "The server could not do this.")?;
    let block = if PICTURES.contains(&kind.as_str()) {
        json!({ "id": id, "type": "image", "props": { "src": src, "alt": said("name") } })
    } else {
        json!({ "id": id, "type": "attachment", "props": { "src": src, "name": said("name"), "size": bytes.len() } })
    };
    let after = match text(args, "after") {
        Some(_) => after(args)?,
        None => view.content(&doc, None)?.blocks.last().map_or(Json::Null, |last| last["id"].clone()),
    };
    let edit = json!({ "do": "insert", "after": after, "blocks": [block] });
    Ok(answer(view.change(&doc, &wish(args, Action::FilesAdd, vec![Edit::new(edit)]))?))
}

pub(super) fn restore(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let blocks = texts(args, "blocks");
    let blocks = (!blocks.is_empty()).then_some(blocks.as_slice());
    let said = |name| text(args, name).unwrap_or_default();
    Ok(answer(view.restore(&doc, said("version"), blocks, said("why"), text(args, "request_id"))?))
}
