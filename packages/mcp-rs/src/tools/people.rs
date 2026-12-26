use std::collections::HashMap;
use std::sync::Arc;

use serde_json::json;

use super::write::deed;
use super::{flag, text, texts, token_schema, tool, why_schema, writing, Args, Names};
use crate::http::{Answer, Tool};
use crate::manage::told;
use crate::policy::Action;
use crate::requests::About;
use crate::view::{Doc, Reader, Told, View};
use crate::Json;

/// Requests in one answer.
const MOST: usize = 50;

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    let (action, listed) = tool(
        names,
        Action::BlocksAppend,
        "get_requests",
        "How requests went",
        "What you asked the user for and what they decided, change by change, the newest first. With `wait` the answer comes when something is decided, or after about 50 seconds; then ask again, or go on with something else.",
        json!({ "properties": {
            "request": { "type": "string", "maxLength": 128, "description": "Only this one." },
            "waiting": { "type": "boolean", "default": false, "description": "Only those that still wait." },
            "done": { "type": "boolean", "default": false, "description": "Also what you did in the last days without having to ask: `done`." },
            "wait": { "type": "boolean", "default": false },
        } }),
        requests,
    );
    // It may run several times for one call.
    let look = listed.run.clone();
    let listed = Tool {
        run: Arc::new(move |context, args| {
            let mut answer = look(context, args)?;
            let all = answer.data.as_ref().map_or(Json::Null, |data| data["requests"].clone());
            let waits = |it: &Json| matches!(it["status"].as_str(), Some("pending" | "partly_decided"));
            let some = all.as_array().is_some_and(|all| all.iter().any(waits));
            answer.again = flag(args, "wait") == Some(true) && some && context.kept(all.clone()) == all;
            Ok(answer)
        }),
        ..listed
    };
    vec![
        (action, listed),
        writing(
            false,
            tool(
                names,
                Action::BlocksAppend,
                "withdraw_request",
                "Withdraw a request",
                "Take back something you asked for that still waits. What was decided already stays.",
                json!({ "required": ["request"], "properties": {
                    "request": { "type": "string", "minLength": 1, "maxLength": 128 },
                } }),
                |view, args| {
                    view.withdraw(text(args, "request").unwrap_or_default())?;
                    Ok(Answer::data(json!({ "status": "withdrawn" })))
                },
            ),
        ),
        writing(
            true,
            tool(
                names,
                Action::BlocksAppend,
                "ask_user",
                "Ask the user",
                "Ask the user something you need to know to go on. They see it in the application, maybe much later: `get_requests` has the answer. If the user is talking with you right now, ask there instead. For several versions of a passage there is `offer_versions`: those are shown where the passage is.",
                json!({ "required": ["question"], "properties": {
                    "question": { "type": "string", "minLength": 1, "maxLength": 1000 },
                    "choices": { "type": "array", "minItems": 2, "maxItems": 8, "items": { "type": "string", "minLength": 1, "maxLength": 100 }, "description": "Answers to choose from. They can always write one of their own." },
                    "many": { "type": "boolean", "default": false, "description": "More than one can be chosen." },
                    "id": { "type": "string", "maxLength": 128, "description": "The {document} it is about, if there is one." },
                    "request_id": token_schema(),
                } }),
                |view, args| {
                    let (question, many) = (text(args, "question").unwrap_or_default(), flag(args, "many") == Some(true));
                    let choices = texts(args, "choices");
                    let done = view.ask_person(question, &choices, many, text(args, "id"), text(args, "request_id"))?;
                    Ok(deed(done, Json::Null))
                },
            ),
        ),
        writing(
            true,
            tool(
                names,
                Action::BlocksAppend,
                "request_access",
                "Ask for access",
                "Ask the user to let you see or change more than you may. Say in words what you need: what you cannot see you cannot name by its id.",
                json!({ "required": ["what", "why"], "properties": {
                    "what": { "type": "string", "minLength": 1, "maxLength": 300 },
                    "change": { "type": "boolean", "default": false, "description": "To change it, not only to read it." },
                    "why": why_schema(), "request_id": token_schema(),
                } }),
                |view, args| {
                    let said = |name| text(args, name).unwrap_or_default();
                    let change = flag(args, "change") == Some(true);
                    Ok(deed(view.ask_for_more(said("what"), change, said("why"), text(args, "request_id"))?, Json::Null))
                },
            ),
        ),
    ]
}

fn requests(view: &View<'_>, args: &Args) -> Told<Answer> {
    let one = text(args, "request");
    let (waiting, done) = (flag(args, "waiting") == Some(true), flag(args, "done") == Some(true));
    let own = view.requests()?;
    let now = view.now();
    let shown = own.iter().filter(|it| {
        let is_done = it.about() == Some(About::Done);
        let fits = if waiting { it.status(now).waits() } else { done || !is_done };
        one.map_or(fits, |id| it.id() == id)
    });
    let mut said: Vec<Json> = shown.take(MOST).map(|it| told(it, now)).collect();
    // With their names, for telling the user about it. Not of what it may not see, or not any more.
    let documents: HashMap<String, Doc> =
        view.documents()?.into_iter().map(|doc| (doc.id().to_owned(), doc)).collect();
    let title = |id: &Json| documents.get(id.as_str()?).and_then(|doc| view.title(doc).ok());
    for one in &mut said {
        view.go_on()?;
        if let Some(title) = title(&one["id"]) {
            one["title"] = title.into();
        }
        let titles = one["ids"].as_array().map(|ids| ids.iter().map(title).collect::<Vec<_>>());
        if let Some(titles) = titles {
            one["titles"] = titles.into();
        }
    }
    if one.is_some() && said.is_empty() {
        return Err("You have no such request.".into());
    }
    Ok(Answer::data(json!({ "requests": said })))
}
