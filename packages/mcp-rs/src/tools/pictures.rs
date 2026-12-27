use base64::prelude::{Engine, BASE64_STANDARD};
use serde_json::json;

use super::write::{answer, wish};
use super::{common, id_schema, rev_schema, text, the, token_schema, tool, writing, Args, Names};
use crate::change::Edit;
use crate::http::{Answer, Tool};
use crate::picture::Picture;
use crate::policy::Action;
use crate::view::{said, Reader, Told, View};

pub fn tools(names: Names) -> Vec<(Action, Tool<Reader>)> {
    let crops = common(
        "crop_picture",
        &["id", "rev"],
        json!({ "id": id_schema(), "rev": rev_schema(), "request_id": token_schema() }),
    );
    let crop = tool(names, Action::BlocksEdit, "crop_picture", "Cut a picture", &crops.about, crops.schema, crop);
    vec![writing(false, crop)]
}

/// The bytes of a data URL.
pub(super) fn bytes_of(url: &str) -> Option<Vec<u8>> {
    let start = url.get(..5).filter(|start| start.eq_ignore_ascii_case("data:"))?;
    let (head, data) = url[start.len()..].split_once(',')?;
    head.to_ascii_lowercase().ends_with(";base64").then(|| BASE64_STANDARD.decode(data.trim()).ok())?
}

fn crop(view: &View<'_>, args: &Args) -> Told<Answer> {
    let doc = the(view, args)?;
    let id = text(args, "block").unwrap_or_default();
    let content = view.content(&doc, None)?;
    let block = content.blocks.iter().find(|block| block["id"] == id);
    let block = block.ok_or_else(|| format!("There is no block {id} here."))?;
    if block["type"] != "image" {
        return Err(format!("{id} is not a picture."));
    }
    let file = view
        .file(&doc, None, id, 0)
        .map_err(|_| "This picture is not in the {document} itself, so it cannot be cut.")?;
    let bytes = bytes_of(&file).ok_or("This is a drawing (SVG) or damaged: it cannot be cut.")?;
    let picture = Picture::read(&bytes)?;
    let cut = view.script().cut(picture.size(), args).map_err(|error| said(&error))??;
    let (kind, made) = picture.cut(cut)?;
    let src = format!("data:{kind};base64,{}", BASE64_STANDARD.encode(made));
    let edit = json!({ "do": "picture", "picture": id, "src": src });
    Ok(answer(view.change(&doc, &wish(args, Action::BlocksEdit, vec![Edit::new(edit)]))?))
}
