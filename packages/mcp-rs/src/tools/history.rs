use std::collections::HashMap;

use serde_json::json;

use super::read::told;
use super::{cut, id_schema, number, text, the, tool, Args, Names, MOST};
use crate::http::{Answer, Tool};
use crate::policy::{format_date, Action};
use crate::view::{Reader, Told, View};
use crate::Json;

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    vec![
        tool(
            names,
            Action::HistoryRead,
            "list_versions",
            "Versions of a {document}",
            "The earlier versions that were kept of a {document}, the newest first. To read one, read the {document} with its id as `version`.",
            json!({ "required": ["id"], "properties": {
                "id": id_schema(),
                "limit": { "type": "integer", "minimum": 1, "maximum": 200, "default": 50 },
                "offset": { "type": "integer", "minimum": 0, "default": 0 },
            } }),
            versions,
        ),
        tool(
            names,
            Action::HistoryRead,
            "compare_versions",
            "Compare versions",
            "What changed in a {document}, block by block: `added`, `removed`, `changed`, `moved`. From the version `before` to the version `after`, or without `after` to how it is now. A long answer comes in parts: `next` is the `offset` for the following one.",
            json!({ "required": ["id", "before"], "properties": {
                "id": id_schema(),
                "before": { "type": "string", "minLength": 1, "maxLength": 128, "description": "The id of the earlier version." },
                "after": { "type": "string", "maxLength": 128, "description": "The id of the later one. Without it: as it is now." },
                "offset": { "type": "integer", "minimum": 0, "default": 0, "description": "Changes to leave out." },
            } }),
            compare,
        ),
    ]
}

fn versions(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let versions = view.versions(&doc)?;
    let (total, offset, limit) = (versions.len(), number(args, "offset", 0), number(args, "limit", 50));
    let said = versions.into_iter().skip(offset).take(limit).map(|version| {
        let mut said = json!({
            "id": version.id,
            "time": format_date(version.time),
            "automatic": version.automatic,
            "characters": version.chars,
        });
        for (name, value) in [("name", version.name), ("by", version.created_by), ("trigger", version.trigger)] {
            if let Some(value) = value {
                said[name] = value.into();
            }
        }
        if let Some(note) = version.note {
            said["note"] = cut(&note, 500).0.into();
        }
        said
    });
    let mut answer = json!({ "id": doc.id(), "versions": said.collect::<Vec<_>>(), "total": total });
    if offset.saturating_add(limit) < total {
        answer["next"] = (offset + limit).into();
    }
    Ok(Answer::data(answer))
}

fn compare(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let before = view.content(&doc, text(args, "before"))?.blocks;
    let after = view.content(&doc, text(args, "after"))?.blocks;
    let script = view.script();
    let changes = script.compare(&before, &after).map_err(|error| told(&error))?;
    let words = |blocks: &[Json]| -> Told<HashMap<String, String>> {
        let pieces = script.markdown(blocks).map_err(|error| told(&error))?;
        Ok(pieces.into_iter().map(|piece| (piece.id, piece.markdown.trim_end().to_owned())).collect())
    };
    let (was, is) = (words(&before)?, words(&after)?);
    let (offset, mut left) = (number(args, "offset", 0), MOST);
    let mut said: Vec<Json> = Vec::new();
    let mut next = None;
    for (at, change) in changes.iter().enumerate().skip(offset) {
        let side = |name: &str, words: &HashMap<String, String>| {
            let id = change.get(name)?.get("id")?.as_str()?;
            words.get(id).map(|text| (id.to_owned(), text.clone()))
        };
        let (old, new) = (side("before", &was), side("after", &is));
        let length = [&old, &new].into_iter().flatten().map(|(_, text)| text.chars().count()).sum::<usize>();
        if length > left && !said.is_empty() {
            next = Some(at);
            break;
        }
        left = left.saturating_sub(length);
        let moved = change.get("moved") == Some(&Json::Bool(true));
        let same = change["before"]["content"] == change["after"]["content"]
            && change["before"]["props"] == change["after"]["props"]
            && change["before"]["type"] == change["after"]["type"];
        let kind = match (&old, &new) {
            (None, _) => "added",
            (_, None) => "removed",
            _ if moved && same => "moved",
            _ => "changed",
        };
        let id = new.as_ref().or(old.as_ref()).map(|(id, _)| id.clone());
        let mut one = json!({ "id": id, "kind": kind });
        if moved && kind == "changed" {
            one["moved"] = true.into();
        }
        if kind == "moved" {
            one["markdown"] = new.map(|(_, text)| cut(&text, MOST).0.to_owned()).into();
        } else {
            for (name, side) in [("before", old), ("after", new)] {
                if let Some((_, text)) = side {
                    one[name] = cut(&text, MOST).0.into();
                }
            }
        }
        said.push(one);
    }
    let mut answer = json!({ "id": doc.id(), "changes": said, "total": changes.len() });
    if let Some(next) = next {
        answer["next"] = next.into();
    }
    Ok(Answer::data(answer))
}
