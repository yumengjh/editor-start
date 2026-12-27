//! The stickers of the user, where the application syncs them as one more
//! `createLibrarySync` called `stickers`: items of the type `sticker` have a
//! `name`, and a document with the picture in its one block; items of the type
//! `pack` a `name`, an `order`, and in `stickers` the ids of what is in them.

use std::collections::HashSet;

use serde_json::json;

use super::pictures::bytes_of;
use super::write::{answer, wish};
use super::{common, flag, id_schema, number, text, texts, the, token_schema, tool, writing, Args, Names};
use crate::change::{Edit, BUSY};
use crate::http::{Answer, Picture, Tool};
use crate::library::{Index, Item};
use crate::policy::{Action, Decision, OwnAction};
use crate::view::{said, Reader, Told, View};
use crate::write::NewItem;
use crate::Json;

pub(crate) const LIBRARY: &str = "stickers";
/// To see them, to put them into documents, and to name those without a name.
const USE: Action = Action::Own("stickers.use");
/// For [`Grant::parse_with`](crate::policy::Grant::parse_with), where there are
/// stickers. They are in no folder: only a rule without `in` that names it
/// opens them, so that no key that is there already can do more than before.
pub const OWN: &[OwnAction] = &[OwnAction { name: "stickers.use", defaults: [Decision::No; 3] }];

const TRIES: usize = 3;
/// What models can look at, and how much of it at once.
const PICTURES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MOST_PICTURES: usize = 5 << 20;

pub fn tools(names: Names, writes: bool) -> Vec<(Action, Tool<Reader>)> {
    let plain = |name| common(name, &[], json!({}));
    let (lists, looks) = (plain("list_stickers"), plain("look_at_stickers"));
    let mut tools = vec![
        tool(names, USE, "list_stickers", "List stickers", &lists.about, lists.schema, list),
        tool(names, USE, "look_at_stickers", "Look at stickers", &looks.about, looks.schema, look),
    ];
    if writes {
        let adds = common("add_sticker", &["id"], json!({ "id": id_schema(), "request_id": token_schema() }));
        let calls = plain("name_stickers");
        tools.push(writing(true, tool(names, USE, "add_sticker", "Add a sticker", &adds.about, adds.schema, add)));
        tools.push(writing(
            true,
            tool(names, USE, "name_stickers", "Name stickers", &calls.about, calls.schema, name),
        ));
    }
    tools
}

/// One, with the name of its pack.
struct Sticker<'a> {
    item: &'a Item,
    pack: &'a str,
}

fn word<'a>(item: &'a Item, name: &str) -> &'a str {
    item.props.get(name).and_then(Json::as_str).unwrap_or_default()
}

impl Sticker<'_> {
    fn name(&self) -> &str {
        word(self.item, "name")
    }
}

/// Pack by pack, as the user has them; those in none are the last.
fn all(index: &Index) -> Vec<Sticker<'_>> {
    let mut packs: Vec<&Item> = index.items.iter().filter(|item| item.kind == "pack").collect();
    let order = |item: &Item| item.props.get("order").and_then(Json::as_f64).unwrap_or_default();
    packs.sort_by(|a, b| order(a).total_cmp(&order(b)).then_with(|| a.id.cmp(&b.id)));
    let one = |id: &str| index.items.iter().find(|item| item.kind == "sticker" && item.id == id);
    let mut there = HashSet::new();
    let mut found = Vec::new();
    for pack in packs {
        let ids = pack.props.get("stickers").and_then(Json::as_array).into_iter().flatten();
        for item in ids.filter_map(Json::as_str).filter_map(one) {
            if there.insert(&item.id) {
                found.push(Sticker { item, pack: word(pack, "name") });
            }
        }
    }
    let rest = index.items.iter().filter(|item| item.kind == "sticker" && !there.contains(&item.id));
    found.extend(rest.map(|item| Sticker { item, pack: "" }));
    found
}

const NONE: &str = "There is no such sticker. `list_stickers` has those that are there.";

/// The picture of one, as a data URL.
fn picture_of(view: &View<'_>, item: &Item) -> Told<Option<String>> {
    let document = view.reader.library(|library| library.named(LIBRARY).document(item))?;
    let blocks = document.map(|document| document.blocks).unwrap_or_default();
    Ok(blocks.iter().find_map(|block| block["props"]["src"].as_str()).map(String::from))
}

fn nameless(view: &View<'_>, names: &[&str]) -> Told<Vec<bool>> {
    view.script().nameless(names).map_err(|error| said(&error))
}

fn list(view: &View<'_>, args: &Args) -> Told<Answer> {
    let index = view.stickers(USE)?;
    let stickers = all(&index);
    let names: Vec<&str> = stickers.iter().map(Sticker::name).collect();
    let unnamed = nameless(view, &names)?;
    let query = text(args, "query").unwrap_or_default().to_lowercase();
    let only = flag(args, "unnamed").unwrap_or(false);
    let found: Vec<(&Sticker<'_>, bool)> = stickers
        .iter()
        .zip(unnamed)
        .filter(|(sticker, unnamed)| {
            let words = format!("{} {}", sticker.name(), sticker.pack).to_lowercase();
            (!only || *unnamed) && query.split_whitespace().all(|word| words.contains(word))
        })
        .collect();
    let (offset, limit) = (number(args, "offset", 0), number(args, "limit", 200));
    let told: Vec<Json> = found
        .iter()
        .skip(offset)
        .take(limit)
        .map(|(sticker, unnamed)| {
            let mut one = json!({ "id": sticker.item.id, "name": sticker.name(), "pack": sticker.pack });
            if *unnamed {
                one["unnamed"] = true.into();
            }
            one
        })
        .collect();
    let next = offset + told.len();
    let mut answer = json!({ "stickers": told, "total": found.len() });
    if next < found.len() {
        answer["next"] = next.into();
    }
    if found.is_empty() && !stickers.is_empty() {
        answer["note"] =
            format!("None of the {} has these words. Try others, or look through all of them.", stickers.len())
                .into();
    }
    Ok(Answer::data(answer))
}

fn look(view: &View<'_>, args: &Args) -> Told<Answer> {
    let index = view.stickers(USE)?;
    let stickers = all(&index);
    let (mut seen, mut pictures, mut unreadable, mut size) = (Vec::new(), Vec::new(), Vec::new(), 0);
    for id in texts(args, "stickers") {
        view.go_on()?;
        let sticker = stickers.iter().find(|sticker| sticker.item.id == id).ok_or(NONE)?;
        let url = picture_of(view, sticker.item)?.unwrap_or_default();
        let parts = url.strip_prefix("data:").and_then(|rest| rest.split_once(";base64,"));
        match parts.filter(|(mime, data)| PICTURES.contains(mime) && size + data.len() <= MOST_PICTURES) {
            Some((mime, data)) => {
                size += data.len();
                pictures.push(Picture { mime: mime.into(), base64: data.into() });
                seen.push(json!({ "id": id, "name": sticker.name() }));
            }
            None => unreadable.push(id),
        }
    }
    let mut answer = json!({ "stickers": seen, "note": "The pictures are in this order." });
    if !unreadable.is_empty() {
        answer["unreadable"] = unreadable.into();
    }
    Ok(Answer { pictures, ..Answer::data(answer) })
}

fn add(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let index = view.stickers(USE)?;
    let stickers = all(&index);
    let wanted = text(args, "sticker").unwrap_or_default();
    let sticker = stickers.iter().find(|sticker| sticker.item.id == wanted).ok_or(NONE)?;
    let src = picture_of(view, sticker.item)?.ok_or("This sticker was not synced completely.")?;
    let ratio = bytes_of(&src).and_then(|bytes| crate::picture::ratio(&bytes));
    let id = crate::write::new_id().map_err(|_| "The server could not do this.")?;
    // The script does without the picture itself.
    let props = json!({ "src": "-", "name": sticker.name(), "ratio": ratio });
    let mut props = view.script().sticker(&props).map_err(|error| said(&error))?;
    props["src"] = src.into();
    let after = match text(args, "after") {
        Some("start") => Json::Null,
        Some(id) => id.into(),
        None => view.content(&doc, None)?.blocks.last().map_or(Json::Null, |last| last["id"].clone()),
    };
    let block = json!({ "id": id, "type": "sticker", "props": props });
    let mut edits = vec![Edit::new(json!({ "do": "insert", "after": after, "blocks": [block] }))];
    let mut look = args.clone();
    look.retain(|name, _| !["id", "sticker", "after", "why", "request_id"].contains(&name.as_str()));
    if !look.is_empty() {
        edits.push(Edit::new(json!({ "do": "look", "look": [id], "as": look })));
    }
    Ok(answer(view.change(&doc, &wish(args, Action::FilesAdd, edits))?))
}

/// Only what has none: a name that a person gave is theirs.
fn name(view: &View<'_>, args: &Args) -> Told<Answer> {
    let wanted: Vec<(&str, String)> = args
        .get("names")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(Json::as_object)
        .map(|each| {
            let name = text(each, "name").unwrap_or_default();
            (text(each, "sticker").unwrap_or_default(), name.split_whitespace().collect::<Vec<_>>().join(" "))
        })
        .collect();
    view.stickers(USE)?;
    view.count_write(LIBRARY, true)?;
    for _ in 0..TRIES {
        view.go_on()?;
        let index = view.stickers(USE)?;
        let stickers = all(&index);
        let (mut items, mut kept) = (Vec::<Item>::new(), Vec::new());
        for (id, name) in &wanted {
            let mut keep = |why: String| kept.push(json!({ "sticker": id, "why": why }));
            let Some(sticker) = stickers.iter().find(|sticker| sticker.item.id == *id) else {
                keep("There is none with this id.".into());
                continue;
            };
            match nameless(view, &[sticker.name(), name])?[..] {
                [false, _] => keep(format!("It has a name already: {}", sticker.name())),
                [_, true] => keep("This name says nothing either.".into()),
                _ if items.iter().any(|item| item.id == *id) => keep("It is there twice.".into()),
                _ => {
                    let mut item = sticker.item.clone();
                    item.props.insert("name".into(), name.as_str().into());
                    items.push(item);
                }
            }
        }
        if items.is_empty() {
            return Err(json!({ "named": 0, "kept": kept }).to_string());
        }
        let marks: Vec<Vec<_>> = items
            .iter()
            .map(|item| index.marks.iter().filter(|mark| mark.block == item.id).cloned().collect())
            .collect();
        let new: Vec<_> =
            items.iter().zip(&marks).map(|(item, marks)| NewItem { item, cursor: None, marks }).collect();
        if view.writer(Some(LIBRARY), |writer| writer.items(&index, &new))?.is_some() {
            let mut answer = json!({ "status": "applied", "named": items.len() });
            if !kept.is_empty() {
                answer["kept"] = kept.into();
            }
            return Ok(Answer::data(answer));
        }
    }
    Err(BUSY.into())
}
