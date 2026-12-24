//! The hash of a block, digit by digit the one `hashBlock` of
//! `@yumg/yueditor/versions` computes in the browser.
//!
//! JSON here follows JavaScript: every number is a double and printed as
//! `JSON.stringify` prints it, keys are sorted by UTF-16 code units, and
//! strings may hold half a surrogate pair.

use std::borrow::Cow;
use std::io::{self, Write};

use serde_json::value::RawValue;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

/// The marks of a text run that count, in the editor's `MARK_ORDER`.
const MARKS: [&str; 9] = ["color", "bg", "size", "link", "bold", "italic", "underline", "strike", "code"];

/// JSON, read. Remembers whether it had to make up characters, see [`mend`].
pub(crate) struct Json {
    pub value: Value,
    mended: bool,
}

impl Json {
    pub fn parse(raw: &RawValue) -> serde_json::Result<Self> {
        match mend(raw.get()) {
            Cow::Borrowed(text) => Ok(Self { value: serde_json::from_str(text)?, mended: false }),
            Cow::Owned(text) => Ok(Self { value: serde_json::from_str(&text)?, mended: true }),
        }
    }
}

/// A block's fields besides its id.
pub(crate) struct BlockContent {
    pub kind: String,
    pub props: Json,
    pub content: Option<Json>,
}

impl BlockContent {
    /// Without its id, and with its text runs in the one form they have.
    pub fn hash(mut self) -> String {
        if self.kind == "table" {
            if let Some(rows) = self.props.value.get_mut("rows").and_then(table_rows) {
                for cell in rows {
                    normalize(cell);
                }
            }
        }
        if let Some(Value::Array(runs)) = self.content.as_mut().map(|content| &mut content.value) {
            normalize(runs);
        }
        let mut hash = Hash::default();
        self.write(&mut hash, None);
        hash.finish()
    }

    /// Canonical JSON, with the id if there is one.
    pub fn write(&self, out: &mut Hash, id: Option<&str>) {
        out.text("{");
        if let Some(content) = &self.content {
            out.text("\"content\":");
            out.json(content);
            out.text(",");
        }
        if let Some(id) = id {
            out.text("\"id\":");
            out.string(id);
            out.text(",");
        }
        out.text("\"props\":");
        out.json(&self.props);
        out.text(",\"type\":");
        out.string(&self.kind);
        out.text("}");
    }
}

/// The cells of a table, if all of them are text runs.
fn table_rows(rows: &mut Value) -> Option<impl Iterator<Item = &mut Vec<Value>>> {
    let rows = rows.as_array_mut()?;
    let is_cell = |cell: &Value| {
        cell.as_array().is_some_and(|runs| {
            runs.iter().all(|run| run.as_object().is_some_and(|run| run.get("text").is_some_and(Value::is_string)))
        })
    };
    if !rows.iter().all(|row| row.as_array().is_some_and(|cells| cells.iter().all(is_cell))) {
        return None;
    }
    Some(rows.iter_mut().filter_map(Value::as_array_mut).flatten().filter_map(Value::as_array_mut))
}

/// What JavaScript takes for true.
fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(value) => *value,
        Value::Number(number) => number.as_f64() != Some(0.0),
        Value::String(text) => !text.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// `===`: two objects read from JSON are never the same one.
fn same_mark(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (Some(Value::Array(_) | Value::Object(_)), Some(_)) => false,
        (Some(Value::Number(a)), Some(Value::Number(b))) => a.as_f64() == b.as_f64(),
        (a, b) => a == b,
    }
}

/// Merge adjacent runs with equal marks and drop empty ones.
fn normalize(runs: &mut Vec<Value>) {
    let mut out: Vec<(String, Map<String, Value>)> = Vec::with_capacity(runs.len());
    for run in std::mem::take(runs) {
        let Value::Object(mut run) = run else { continue };
        let Some(Value::String(text)) = run.remove("text").filter(truthy) else { continue };
        let mut marks = Map::new();
        if let Some(Value::Object(mut all)) = run.remove("marks") {
            for name in MARKS {
                if let Some(value) = all.remove(name).filter(truthy) {
                    marks.insert(name.into(), value);
                }
            }
        }
        match out.last_mut() {
            Some((last, before)) if MARKS.iter().all(|name| same_mark(before.get(*name), marks.get(*name))) => {
                last.push_str(&text);
            }
            _ => out.push((text, marks)),
        }
    }
    runs.extend(out.into_iter().map(|(text, marks)| {
        let mut run = Map::new();
        run.insert("text".into(), Value::String(text));
        if !marks.is_empty() {
            run.insert("marks".into(), Value::Object(marks));
        }
        Value::Object(run)
    }));
}

/* ------------------------------- writing --------------------------------- */

/// The first 128 bits of the SHA-256 of what is written to it.
#[derive(Default)]
pub(crate) struct Hash(Sha256);

impl Hash {
    pub fn text(&mut self, text: &str) {
        self.0.update(text.as_bytes());
    }

    pub fn string(&mut self, text: &str) {
        // Neither writing to a hash nor a string can fail.
        let _ = serde_json::to_writer(&mut self.0, text);
    }

    pub fn json(&mut self, json: &Json) {
        let _ = write_value(&mut self.0, &json.value, json.mended);
    }

    pub fn finish(self) -> String {
        self.0.finalize()[..16].iter().map(|byte| format!("{byte:02x}")).collect()
    }
}

fn write_value(out: &mut impl Write, value: &Value, mended: bool) -> io::Result<()> {
    match value {
        Value::Null => out.write_all(b"null"),
        Value::Bool(value) => write!(out, "{value}"),
        Value::Number(number) => out.write_all(number_text(number.as_f64()).as_bytes()),
        Value::String(text) => write_string(out, text, mended),
        Value::Array(items) => {
            out.write_all(b"[")?;
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.write_all(b",")?;
                }
                write_value(out, item, mended)?;
            }
            out.write_all(b"]")
        }
        Value::Object(fields) => {
            let mut sorted: Vec<_> = fields.iter().collect();
            sorted.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));
            out.write_all(b"{")?;
            for (i, (key, item)) in sorted.into_iter().enumerate() {
                if i > 0 {
                    out.write_all(b",")?;
                }
                write_string(out, key, mended)?;
                out.write_all(b":")?;
                write_value(out, item, mended)?;
            }
            out.write_all(b"}")
        }
    }
}

/// `String(number)` of JavaScript, or `null` for what JSON cannot hold.
fn number_text(number: Option<f64>) -> String {
    let Some(number) = number.filter(|number| number.is_finite()) else { return "null".into() };
    if number == 0.0 {
        return "0".into();
    }
    // The shortest digits that mean this number, and where the point goes.
    let text = format!("{:e}", number.abs());
    let (mantissa, exponent) = text.split_once('e').expect("written with an exponent");
    let digits = mantissa.replace('.', "");
    let count = digits.len() as i32;
    let point = exponent.parse::<i32>().expect("a small number") + 1;
    let sign = if number < 0.0 { "-" } else { "" };
    let zeros = |n: i32| "0".repeat(n as usize);
    if (count..=21).contains(&point) {
        format!("{sign}{digits}{}", zeros(point - count))
    } else if (1..=21).contains(&point) {
        let (whole, rest) = digits.split_at(point as usize);
        format!("{sign}{whole}.{rest}")
    } else if (-5..=0).contains(&point) {
        format!("{sign}0.{}{digits}", zeros(-point))
    } else {
        let (first, rest) = digits.split_at(1);
        let dot = if rest.is_empty() { "" } else { "." };
        format!("{sign}{first}{dot}{rest}e{:+}", point - 1)
    }
}

/* ------------------------- half surrogate pairs --------------------------- */

/// JavaScript text can be cut in the middle of a character, and is sent as
/// `\ud83d` then. Rust text cannot hold that. For the hash it is swapped for a
/// character nobody uses, and written as it came; what is stored is the
/// original.
const STAND_IN: u32 = 0x10_0000;

fn mend(text: &str) -> Cow<'_, str> {
    let bytes = text.as_bytes();
    let unit = |at: usize| -> Option<u32> {
        let hex = bytes.get(at..at + 6).filter(|hex| hex.starts_with(b"\\u"))?;
        u32::from_str_radix(std::str::from_utf8(&hex[2..]).ok()?, 16).ok()
    };
    let mut out = String::new();
    let mut copied = 0;
    let mut at = 0;
    while let Some(next) = bytes[at..].iter().position(|byte| *byte == b'\\') {
        at += next;
        at += match unit(at) {
            None => 2,
            Some(0xd800..=0xdbff) if matches!(unit(at + 6), Some(0xdc00..=0xdfff)) => 12,
            Some(half @ 0xd800..=0xdfff) => {
                out.push_str(&text[copied..at]);
                out.extend(char::from_u32(STAND_IN + half));
                copied = at + 6;
                6
            }
            Some(_) => 6,
        };
        if at >= bytes.len() {
            break;
        }
    }
    if copied == 0 {
        return Cow::Borrowed(text);
    }
    out.push_str(&text[copied..]);
    Cow::Owned(out)
}

fn write_string(out: &mut impl Write, text: &str, mended: bool) -> io::Result<()> {
    if !mended {
        return Ok(serde_json::to_writer(out, text)?);
    }
    let json = serde_json::to_string(text)?;
    for char in json.chars() {
        match (char as u32).checked_sub(STAND_IN) {
            Some(half @ 0xd800..=0xdfff) => write!(out, "\\u{half:04x}")?,
            _ => write!(out, "{char}")?,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn canonical(json: &str) -> String {
        let raw = RawValue::from_string(json.into()).unwrap();
        let json = Json::parse(&raw).unwrap();
        let mut out = Vec::new();
        write_value(&mut out, &json.value, json.mended).unwrap();
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn numbers_as_javascript_prints_them() {
        for (json, js) in [
            ("1.0", "1"),
            ("-0", "0"),
            ("0.1", "0.1"),
            ("1e21", "1e+21"),
            ("123456789012345680000", "123456789012345680000"),
            ("9007199254740993", "9007199254740992"),
            ("18446744073709551615", "18446744073709552000"),
            ("0.000001", "0.000001"),
            ("0.0000001", "1e-7"),
            ("-1.5e-9", "-1.5e-9"),
            ("5e-324", "5e-324"),
            ("1.7976931348623157e308", "1.7976931348623157e+308"),
            ("1234.5678", "1234.5678"),
            ("100", "100"),
        ] {
            assert_eq!(canonical(json), js, "{json}");
        }
    }

    #[test]
    fn keys_sort_by_utf16_and_text_keeps_its_escapes() {
        assert_eq!(canonical(r#"{"b":1,"a":[true,null],"a":2}"#), r#"{"a":2,"b":1}"#);
        // U+1F600 sorts before U+FF01 by code units, after it by code points.
        assert_eq!(canonical("{\"\u{ff01}\":1,\"\u{1f600}\":2}"), "{\"\u{1f600}\":2,\"\u{ff01}\":1}");
        assert_eq!(canonical(r#""\u000b\u001f\n\"\\\/é\u007f""#), "\"\\u000b\\u001f\\n\\\"\\\\/é\u{7f}\"");
    }

    #[test]
    fn half_characters_stay_as_they_came() {
        assert_eq!(canonical(r#""a\ud83dz""#), r#""a\ud83dz""#);
        assert_eq!(canonical(r#""\ude00\ud83d\ude00""#), "\"\\ude00\u{1f600}\"");
        assert_eq!(canonical(r#""\\ud83d""#), r#""\\ud83d""#);
        assert_eq!(canonical(r#""\ud83d""#), r#""\ud83d""#);
    }
}
