use std::collections::HashMap;

use base64::prelude::{Engine, BASE64_STANDARD};
use serde_json::json;

use super::{cut, id_schema, number, text, the, tool, version_schema, Args, Names, MOST};
use crate::http::{Answer, Picture, Tool};
use crate::policy::Action;
use crate::view::{Reader, Told, View};
use crate::Json;

/// What models can look at. The base64 of it, as clients refuse larger ones.
const PICTURES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_PICTURE: usize = 5 << 20;

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    vec![
        tool(
            names,
            Action::FilesRead,
            "list_files",
            "Files in a {document}",
            "The pictures and attachments that are in a {document}: the block each is in, and which one in it.",
            json!({ "required": ["id"], "properties": { "id": id_schema(), "version": version_schema() } }),
            list,
        ),
        tool(
            names,
            Action::FilesRead,
            "get_file",
            "Get a file",
            "A picture to look at, or the words of a text file, that is in a {document}. Of other files only what they are: PDFs cannot be read yet. In Markdown, `yueditor:file/<block>` says the block.",
            json!({ "required": ["id", "block"], "properties": {
                "id": id_schema(),
                "block": { "type": "string", "minLength": 1, "maxLength": 128, "description": "The id of the block it is in." },
                "index": { "type": "integer", "minimum": 0, "default": 0, "description": "Which one, where a block has several." },
                "version": version_schema(),
            } }),
            get,
        ),
    ]
}

fn list(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let (document, files) = view.files(&doc, text(args, "version"))?;
    let blocks: HashMap<&str, &Json> =
        document.blocks.iter().filter_map(|block| Some((block["id"].as_str()?, block))).collect();
    let mut seen: HashMap<&str, usize> = HashMap::new();
    let mut said = Vec::new();
    for file in &files {
        let index = seen.entry(&file.block).or_default();
        let Some(block) = blocks.get(file.block.as_str()) else { continue };
        let mut one = json!({ "block": file.block, "index": *index, "kind": block["type"] });
        *index += 1;
        for name in ["name", "alt", "caption"] {
            if let Some(text) = block["props"][name].as_str().filter(|text| !text.is_empty()) {
                one[name] = cut(text, 200).0.into();
            }
        }
        if let Some(size) = block["props"]["size"].as_u64() {
            one["size"] = size.into();
        }
        said.push(one);
    }
    Ok(Answer::data(json!({ "id": doc.id(), "files": said })))
}

fn get(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let block = text(args, "block").unwrap_or_default();
    let file = view.file(&doc, text(args, "version"), block, number(args, "index", 0))?;
    let Some((mime, data)) =
        file.get(..5).filter(|start| start.eq_ignore_ascii_case("data:")).and(file[5..].split_once(','))
    else {
        // A text that was long enough to be kept like a file.
        let (words, all) = cut(&file, MOST);
        return Ok(Answer::data(json!({ "block": block, "content": words, "whole": all })));
    };
    let is_base64 = mime.to_ascii_lowercase().ends_with(";base64");
    let mime = mime.split(';').next().unwrap_or_default().to_ascii_lowercase();
    let mime = if mime.is_empty() { "text/plain".into() } else { mime };
    if is_base64 && PICTURES.contains(&mime.as_str()) {
        if data.len() > MAX_PICTURE {
            return Err(
                "This picture is too large to be shown. That is not supported yet, but being worked on.".into()
            );
        }
        let about = json!({ "block": block, "type": mime, "size": data.len() / 4 * 3 });
        let pictures = vec![Picture { mime, base64: data.to_owned() }];
        return Ok(Answer { pictures, ..Answer::data(about) });
    }
    let bytes = if is_base64 {
        BASE64_STANDARD.decode(data.trim()).map_err(|_| "This file is damaged.")?
    } else {
        unescaped(data)
    };
    let mut answer = json!({ "block": block, "type": mime, "size": bytes.len() });
    let is_text =
        mime.starts_with("text/") || ["application/json", "image/svg+xml", "application/xml"].contains(&&*mime);
    match std::str::from_utf8(&bytes) {
        Ok(words) if is_text => {
            let (words, all) = cut(words, MOST);
            answer["content"] = words.into();
            answer["whole"] = all.into();
        }
        _ if mime == "application/pdf" => {
            answer["note"] = "PDFs cannot be read yet, this is being worked on. Say so to the user; do not guess what is in it.".into();
        }
        _ => answer["note"] = "The content of this kind of file cannot be shown.".into(),
    }
    Ok(Answer::data(answer))
}

/// `%20` and the like, in a data URL that is not base64.
fn unescaped(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while let Some(&byte) = bytes.get(at) {
        let digit = |at: usize| bytes.get(at).and_then(|it| char::from(*it).to_digit(16));
        match (byte, digit(at + 1), digit(at + 2)) {
            (b'%', Some(high), Some(low)) => {
                out.push((high * 16 + low) as u8);
                at += 3;
            }
            _ => {
                out.push(byte);
                at += 1;
            }
        }
    }
    out
}
