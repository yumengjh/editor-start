use base64::prelude::{Engine, BASE64_STANDARD};
use serde_json::json;

use super::{
    common, flag, id_schema, rev_schema, text, texts, the, token_schema, tool, why_schema, writing, Args, Names,
};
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
    let adding = |name| common(name, &["id"], json!({ "id": id_schema(), "request_id": token_schema() }));
    let changing = |name, needs: &[&str]| {
        common(name, needs, json!({ "id": id_schema(), "rev": rev_schema(), "request_id": token_schema() }))
    };
    // Its words have to be there as they were read: it does without the `rev`.
    let edits = changing("edit_{document}", &["id"]);
    let words = changing("replace_words", &["id"]);
    let updates = changing("update_blocks", &["id", "rev"]);
    let looks = changing("format_blocks", &["id", "rev"]);
    let offers = changing("offer_versions", &["id", "rev"]).and("`get_requests` says which one was `accepted`.");
    let replaces = changing("replace_{document}", &["id", "rev"]);
    let (appends, adds) = (adding("append_to_{document}"), adding("add_file"));
    vec![
        writing(
            false,
            tool(
                names,
                Action::BlocksEdit,
                "edit_{document}",
                "Edit a {document}",
                &edits.about,
                edits.schema,
                edit,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::BlocksEdit,
                "replace_words",
                "Replace words everywhere",
                &words.about,
                words.schema,
                replace_words,
            ),
        ),
        writing(
            false,
            tool(
                names,
                Action::BlocksEdit,
                "update_blocks",
                "Change blocks",
                &updates.about,
                updates.schema,
                update,
            ),
        ),
        writing(
            false,
            tool(names, Action::BlocksEdit, "format_blocks", "Change how blocks look", &looks.about, looks.schema, format),
        ),
        writing(
            false,
            tool(
                names,
                Action::BlocksEdit,
                "offer_versions",
                "Offer several versions",
                &offers.about,
                offers.schema,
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
                &appends.about,
                appends.schema,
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
                &replaces.about,
                replaces.schema,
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
                &adds.about,
                adds.schema,
                add_file,
            ),
        ),
    ]
}

/// So many changes are named; of a rule for a whole document there may be thousands.
const NAMED: usize = 60;

pub(super) fn answer(outcome: Outcome) -> Answer {
    let mut said = said(outcome);
    if let Some(changes) = said["changes"].as_array_mut() {
        let more = changes.len().saturating_sub(NAMED);
        if more > 0 {
            changes.truncate(NAMED);
            said["more"] = more.into();
        }
    }
    Answer::data(said)
}

fn said(outcome: Outcome) -> Json {
    match outcome {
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
    }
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

fn replace_words(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let mut rule = args.clone();
    rule.retain(|name, _| !["id", "rev", "request_id", "why", "preview"].contains(&name.as_str()));
    let rule = Json::Object(rule);
    if flag(args, "preview") != Some(true) {
        let edit = json!({ "do": "words", "rule": rule });
        return Ok(answer(view.change(&doc, &wish(args, Action::BlocksEdit, vec![Edit::new(edit)]))?));
    }
    let content = view.content(&doc, None)?;
    let mut found = view.script().words(&content.blocks, &rule).map_err(|error| super::read::told(&error))??;
    let times = found["times"].take();
    let words = rule["words"].as_array().into_iter().flatten().enumerate();
    let words = words.map(|(at, word)| json!({ "from": word["from"], "times": times[at] })).collect::<Vec<_>>();
    if let Some(found) = found.as_object_mut() {
        found.remove("times");
        found.insert("id".into(), doc.id().into());
        found.insert("words".into(), words.into());
    }
    Ok(Answer::data(found))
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

/// How blocks look: the script knows what each of them has.
fn format(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let edits = edits(args, &|edit| {
        let mut look = edit.clone();
        look.retain(|name, _| !["blocks", "why", "together"].contains(&name.as_str()));
        Ok(json!({ "do": "look", "look": edit.get("blocks"), "as": look }))
    })?;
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
    let bytes = match (text(args, "text"), text(args, "base64")) {
        (Some(words), None) => words.as_bytes().to_vec(),
        (None, Some(base64)) => BASE64_STANDARD.decode(base64.trim()).map_err(|_| "`base64` is not valid.")?,
        _ => return Err("Give the file as `text` or as `base64`: one of the two.".into()),
    };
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
