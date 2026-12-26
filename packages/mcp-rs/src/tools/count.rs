//! How much there is, counted by the server: a model that counts by reading
//! gets it wrong, and has to read everything for that.

use std::collections::BTreeMap;

use serde_json::json;

use super::{date, described, flag, folders, number, text, texts, tool, Args, Names};
use crate::http::{Answer, Tool};
use crate::policy::{format_date, Action};
use crate::script::Amount;
use crate::view::{Doc, Reader, Told, View};
use crate::Json;

const MINUTE: i64 = 60_000;

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    let day = |what: &str| json!({ "type": "string", "description": format!("{what} A date or time in UTC, 2026-12-25 or 2026-12-25T08:00:00Z.") });
    let days = ["created_day", "created_month", "created_year", "updated_day", "updated_month", "updated_year"];
    let folder = names.folder.map(|(one, _)| one);
    let by: Vec<&str> = [names.document].into_iter().chain(folder).chain(days).collect();
    vec![tool(
        names,
        Action::Read,
        "count_{documents}",
        "Count, for statistics",
        &format!("Count {{documents}}, `words` (as the editor shows it: one Chinese character is one), `characters` (with punctuation, without spaces), blocks of every kind, done and open to-dos, and how often each of `phrases` is there; `by` also gives it for each {{document}}{}, day, month or year. Use this for every question about how many or how often: do not count by reading.", names.if_folders(", {folder}")),
        json!({ "properties": {
            "ids": { "type": "array", "minItems": 1, "maxItems": 500, "items": { "type": "string", "minLength": 1, "maxLength": 128 }, "description": "Only these {documents}. Without it: all that are not in the trash." },
            "folder": { "type": "string", "maxLength": 128, "description": "Only in the {folder} with this id." },
            "phrases": { "type": "array", "minItems": 1, "maxItems": 20, "items": { "type": "string", "minLength": 1, "maxLength": 200 }, "description": "Words or phrases to count, in any case: how often each is there, and in how many {documents}." },
            "whole_words": { "type": "boolean", "default": false, "description": "`cat` is then not found in `category`. It makes no difference for Chinese." },
            "by": { "type": "string", "enum": by, "description": format!("Also for each of these, in `groups`. `{}`: those with the most of `phrases` first, or else the longest.", names.document) },
            "utc_offset": { "type": "string", "maxLength": 6, "default": "+00:00", "description": "Where the days of the user begin, for `by`: `+08:00`." },
            "created_after": day("Only what was begun since."),
            "created_before": day("Only what was begun before."),
            "updated_after": day("Only what was changed since."),
            "updated_before": day("Only what was last changed before."),
            "trashed": { "type": "boolean", "description": "Those in the trash instead." },
            "limit": { "type": "integer", "minimum": 1, "maximum": 500, "default": 100, "description": "Of `groups`." },
            "offset": { "type": "integer", "minimum": 0, "default": 0 },
        } }),
        move |view, args| count(view, args, names),
    )]
}

/// `+08:00`, in milliseconds.
fn shift(args: &Args) -> Told<i64> {
    let Some(said) = text(args, "utc_offset") else { return Ok(0) };
    let parts = || {
        let (sign, rest) = match said.split_at_checked(1)? {
            ("+", rest) => (1, rest),
            ("-", rest) => (-1, rest),
            _ => return None,
        };
        let (hours, minutes) = rest.split_once(':')?;
        let two = |text: &str| (text.len() == 2).then(|| text.parse::<u8>().ok()).flatten().map(i64::from);
        let (hours, minutes) = (two(hours)?, two(minutes)?);
        (hours <= 14 && minutes < 60).then_some(sign * (hours * 60 + minutes) * MINUTE)
    };
    parts().ok_or_else(|| "`utc_offset` has to be like +08:00.".into())
}

#[derive(Default)]
struct Sum {
    documents: u64,
    amount: Amount,
    /// In how many documents each of the phrases is.
    inside: Vec<u64>,
}

impl Sum {
    fn add(&mut self, amount: &Amount) {
        self.documents += 1;
        self.amount.add(amount);
        self.inside.resize(amount.found.len(), 0);
        for (sum, times) in self.inside.iter_mut().zip(&amount.found) {
            *sum += u64::from(*times > 0);
        }
    }

    fn told(&self, phrases: &[&str], several: bool) -> Json {
        let Amount { words, characters, blocks, kinds, todos, found } = &self.amount;
        let mut said = json!({ "words": words, "characters": characters, "blocks": blocks, "kinds": kinds });
        if several {
            said["documents"] = self.documents.into();
        }
        if todos.done + todos.open > 0 {
            said["todos"] = json!({ "done": todos.done, "open": todos.open });
        }
        if !phrases.is_empty() {
            let at = |list: &[u64], at: usize| list.get(at).copied().unwrap_or_default();
            let each = phrases.iter().enumerate().map(|(i, phrase)| {
                let mut one = json!({ "phrase": phrase, "times": at(found, i) });
                if several {
                    one["documents"] = at(&self.inside, i).into();
                }
                one
            });
            said["found"] = each.collect();
        }
        said
    }
}

fn count(view: &View<'_>, args: &Args, names: Names) -> Told<Answer> {
    let (created_after, created_before) = (date(args, "created_after")?, date(args, "created_before")?);
    let (updated_after, updated_before) = (date(args, "updated_after")?, date(args, "updated_before")?);
    let shift = shift(args)?;
    let folders = folders(view)?;
    let inside = text(args, "folder");
    if inside.is_some_and(|folder| !folders.contains_key(folder)) {
        return Err("There is no `folder` with this id, or this key may not see it.".into());
    }
    let mut ids = texts(args, "ids");
    ids.sort_unstable();
    ids.dedup();
    let mut documents = match ids.as_slice() {
        [] => view.documents()?,
        ids => ids.iter().map(|id| view.document(id)).collect::<Told<Vec<_>>>()?,
    };
    documents.retain(|Doc { info, .. }| {
        (match flag(args, "trashed") {
            // One that was asked for by its id counts, wherever it is.
            None => !ids.is_empty() || !info.trashed,
            Some(trashed) => info.trashed == trashed,
        }) && inside.is_none_or(|folder| info.folder.as_deref() == Some(folder))
            && created_after.is_none_or(|after| info.created >= after)
            && created_before.is_none_or(|before| info.created < before)
            && updated_after.is_none_or(|after| info.updated >= after)
            && updated_before.is_none_or(|before| info.updated < before)
    });

    let phrases = texts(args, "phrases");
    let whole = flag(args, "whole_words").unwrap_or(false);
    let by = text(args, "by");
    let mut all = Sum { inside: vec![0; phrases.len()], ..Sum::default() };
    let mut each = Vec::new();
    let mut groups: BTreeMap<String, Sum> = BTreeMap::new();
    let mut unreadable = Vec::new();
    for doc in &documents {
        view.go_on()?;
        // One that is damaged must not take the others with it, and is told of.
        let Ok(content) = view.text(doc) else {
            unreadable.push(doc.id());
            continue;
        };
        let passage =
            |it: &crate::view::Passage| json!({ "kind": it.kind, "text": it.text.as_str(), "done": it.done });
        let passages: Vec<Json> = content.passages.iter().map(passage).collect();
        let amount =
            view.script().amount(&passages, &phrases, whole).map_err(|error| crate::view::said(&error))?;
        all.add(&amount);
        let info = &doc.info;
        let key = match by {
            None => continue,
            Some(by) if by == names.document => {
                each.push((amount, doc));
                continue;
            }
            // Without a name where this key may not see it.
            Some(by) if names.folder.is_some_and(|(one, _)| by == one) => {
                info.folder.clone().filter(|id| folders.contains_key(id)).unwrap_or_default()
            }
            Some(by) => {
                let at = if by.starts_with("created") { info.created } else { info.updated };
                let most = if by.ends_with("day") {
                    10
                } else if by.ends_with("month") {
                    7
                } else {
                    4
                };
                format_date(at.saturating_add(shift)).chars().take(most).collect()
            }
        };
        groups.entry(key).or_default().add(&amount);
    }

    let mut answer = all.told(&phrases, true);
    let (offset, limit) = (number(args, "offset", 0), number(args, "limit", 100));
    let mut total = 0;
    let mut said: Vec<Json> = Vec::new();
    if by == Some(names.document) {
        let times = |amount: &Amount| amount.found.iter().sum::<u64>();
        each.sort_by_key(|(amount, doc)| (std::cmp::Reverse((times(amount), amount.words)), doc.id().to_owned()));
        total = each.len();
        for (amount, doc) in each.iter().skip(offset).take(limit) {
            let mut one = described(view, doc, &folders)?;
            let mut sum = Sum::default();
            sum.add(amount);
            if let (Some(one), Json::Object(counted)) = (one.as_object_mut(), sum.told(&phrases, false)) {
                one.extend(counted);
            }
            said.push(one);
        }
    } else if let Some(by) = by {
        total = groups.len();
        for (key, sum) in groups.iter().skip(offset).take(limit) {
            let mut one = sum.told(&phrases, true);
            if names.folder.is_none_or(|(one, _)| by != one) {
                one["date"] = key.as_str().into();
            } else if let Some(folder) = folders.get(key) {
                one["folder"] = json!({ "id": folder.id, "title": folder.info.title });
            }
            said.push(one);
        }
    }
    if by.is_some() {
        answer["groups"] = said.into();
        answer["total"] = total.into();
        if offset.saturating_add(limit) < total {
            answer["next"] = (offset + limit).into();
        }
    }
    if !unreadable.is_empty() {
        answer["unreadable"] = unreadable.into();
    }
    Ok(Answer::data(answer))
}
