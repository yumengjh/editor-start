//! Writes documents and items the way `createLibrarySync` does, sealed, for a
//! server that takes them with the same checks as from a device: what a device
//! wrote meanwhile is never lost, the write just does not happen.

use std::collections::{HashMap, HashSet};

use serde_json::json;
use yueditor_server::{Error, Result};

use crate::library::{Document, Index, Item, Library, Mark, Stand};
use crate::vault::Place;
use crate::Json;

/// Takes what is written, by the place of its user.
pub trait Keep: Send + Sync {
    /// `ServerCore::push`: the document, and the JSON of the request.
    fn push(&self, place: &str, doc: &str, body: &str) -> Result<String>;
    /// A sealed file, under its name.
    fn put(&self, place: &str, name: &str, bytes: &[u8]) -> Result<()>;
}

/// 128 bits, in the letters and digits that ids have.
pub fn new_id() -> Result<String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(Error::internal)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Writes to a library. `None` from any of these: a device was first, and all
/// of it has to be read again.
#[derive(Clone, Copy)]
pub struct Writer<'a> {
    pub library: Library<'a>,
    pub keep: &'a dyn Keep,
}

/// An item for [`Writer::items`].
pub struct NewItem<'a> {
    pub item: &'a Item,
    /// Of its document, when that was written just now.
    pub cursor: Option<&'a str>,
    /// Files in its properties that are left out: see [`Index::marks`].
    pub marks: &'a [Mark],
}

impl NewItem<'_> {
    fn block(&self, was: &Index) -> Json {
        let Self { item, cursor, .. } = self;
        let mut props = json!({ "item": item.props });
        if let Some(doc) = &item.doc {
            props["doc"] = doc.as_str().into();
        }
        if let Some(cursor) = cursor.or_else(|| was.cursors.get(&item.id).map(String::as_str)) {
            props["cursor"] = cursor.into();
        }
        json!({ "id": item.id, "type": item.kind, "props": props })
    }
}

/// One block that is not as it was.
struct Change<'a> {
    id: &'a str,
    /// `None`: only its place, or it goes.
    block: Option<&'a Json>,
    /// After which one; the inner `None` is the start. The outer: it stays there.
    after: Option<Option<&'a str>>,
}

impl Writer<'_> {
    /// Makes the document what `after` is: its blocks in order, `marks` for
    /// the files that are left out in them. Only what differs is sent. Gives
    /// the new cursor.
    pub fn document(&self, doc: &str, was: &Document, after: &[Json], marks: &[Mark]) -> Result<Option<String>> {
        let id_of = |block: &'_ Json| block["id"].as_str().map(str::to_owned).unwrap_or_default();
        let old: HashMap<&str, (usize, &Json)> =
            was.blocks.iter().enumerate().filter_map(|(at, it)| Some((it["id"].as_str()?, (at, it)))).collect();
        let places: Vec<Option<usize>> =
            after.iter().map(|it| old.get(it["id"].as_str()?).map(|(at, _)| *at)).collect();
        let stays = in_order(&places);
        let mut there = HashSet::new();
        let mut changes = Vec::new();
        let mut before = None;
        for (at, block) in after.iter().enumerate() {
            let id = block["id"].as_str().unwrap_or_default();
            if !there.insert(id) {
                return Err(Error::bad_request("Two blocks have the same id"));
            }
            let same = old.get(id).is_some_and(|(_, was)| *was == block);
            if !same || !stays.contains(&at) {
                let place = (!stays.contains(&at)).then_some(before);
                changes.push(Change { id, block: (!same).then_some(block), after: place });
            }
            before = Some(id);
        }
        let gone: Vec<String> = was.blocks.iter().map(id_of).filter(|id| !there.contains(id.as_str())).collect();
        changes.extend(gone.iter().map(|id| Change { id, block: None, after: None }));
        self.push(doc, &was.stand, &changes, marks)
    }

    /// Adds items, or gives those that are there other properties, all at once.
    pub fn items(&self, was: &Index, items: &[NewItem<'_>]) -> Result<Option<String>> {
        self.exchange(was, items, &[])
    }

    /// The same, and removes those with the ids in `gone`, that have to be there.
    pub fn exchange(&self, was: &Index, items: &[NewItem<'_>], gone: &[String]) -> Result<Option<String>> {
        let blocks: Vec<Json> = items.iter().map(|it| it.block(was)).collect();
        let changes = items.iter().zip(&blocks).map(|(NewItem { item, .. }, block)| {
            let after = (!was.stand.hashes.contains_key(&item.id)).then_some(None);
            Change { id: &item.id, block: Some(block), after }
        });
        let changes = changes.chain(gone.iter().map(|id| Change { id, block: None, after: None }));
        let marks: Vec<Mark> = items.iter().flat_map(|it| it.marks).cloned().collect();
        self.push(self.library.name, &was.stand, &changes.collect::<Vec<_>>(), &marks)
    }

    /// Puts one block into a document of blocks that have no order of their
    /// own, such as the versions of an item.
    pub fn block(&self, doc: &str, was: &Stand, block: &Json, marks: &[Place]) -> Result<Option<String>> {
        let id = block["id"].as_str().unwrap_or_default();
        let place = (!was.hashes.contains_key(id)).then_some(None);
        let mark = |(path, file): &Place| Mark { block: id.to_owned(), path: path.clone(), file: file.clone() };
        let marks: Vec<Mark> = marks.iter().map(mark).collect();
        self.push(doc, was, &[Change { id, block: Some(block), after: place }], &marks)
    }

    fn push(&self, doc: &str, was: &Stand, changes: &[Change<'_>], marks: &[Mark]) -> Result<Option<String>> {
        if changes.is_empty() {
            return Ok(Some(was.cursor.clone()));
        }
        let mut files: HashMap<&str, Vec<Place>> = HashMap::new();
        for mark in marks {
            files.entry(&mark.block).or_default().push((mark.path.clone(), mark.file.clone()));
        }
        let mut sent = HashSet::new();
        let mut parts = Vec::with_capacity(changes.len());
        for Change { id, block, after } in changes {
            let hash = was.hashes.get(*id);
            let mut part = match block {
                Some(block) => {
                    let known = files.get(id).map_or(&[][..], Vec::as_slice);
                    let sealed = self.library.keys.seal_block(doc, block, known)?;
                    for (name, bytes) in sealed.files {
                        if !sent.contains(&name) {
                            self.keep.put(self.library.place, &name, &bytes)?;
                            sent.insert(name);
                        }
                    }
                    let block: Json = serde_json::from_str(&sealed.json).map_err(Error::internal)?;
                    json!({ "op": "put", "id": id, "block": block, "baseHash": hash })
                }
                None if after.is_some() => json!({ "op": "move", "id": id }),
                None => json!({ "op": "delete", "id": id, "baseHash": hash }),
            };
            if let Some(after) = after {
                part["after"] = (*after).into();
            }
            parts.push(part);
        }
        let body = json!({
            "v": yueditor_server::PROTOCOL_VERSION,
            "model": yueditor_server::BLOCKS_MODEL,
            "pushId": new_id()?,
            "base": was.cursor,
            "changes": parts,
        });
        let answer = self.keep.push(self.library.place, doc, &body.to_string())?;
        let answer: Json = serde_json::from_str(&answer).map_err(Error::internal)?;
        match answer["status"].as_str() {
            Some("ok") => Ok(answer["cursor"].as_str().map(String::from)),
            _ => Ok(None),
        }
    }
}

/// The indices of those that can stay where they are, as many as possible:
/// the longest run of growing places. The others are new, or moved.
fn in_order(places: &[Option<usize>]) -> HashSet<usize> {
    // Of each length, the run that ends smallest; and what came before each.
    let mut ends: Vec<usize> = Vec::new();
    let mut before: Vec<Option<usize>> = vec![None; places.len()];
    for (at, place) in places.iter().enumerate() {
        if place.is_none() {
            continue;
        }
        let length = ends.partition_point(|end| places[*end] < *place);
        before[at] = length.checked_sub(1).map(|last| ends[last]);
        if length == ends.len() {
            ends.push(at);
        } else {
            ends[length] = at;
        }
    }
    let mut stays = HashSet::new();
    let mut next = ends.last().copied();
    while let Some(at) = next {
        stays.insert(at);
        next = before[at];
    }
    stays
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn as_many_as_possible_stay() {
        let stays = |places: &[Option<usize>]| {
            let mut all: Vec<_> = in_order(places).into_iter().collect();
            all.sort_unstable();
            all
        };
        assert_eq!(stays(&[Some(0), Some(1), Some(2)]), [0, 1, 2]);
        assert_eq!(stays(&[Some(2), Some(0), None, Some(1)]), [1, 3]);
        assert_eq!(stays(&[None, None]), [0; 0]);
        assert_eq!(stays(&[]), [0; 0]);
    }
}
