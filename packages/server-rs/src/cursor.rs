//! Cursors and page tokens mean nothing to clients, who only send them back.

use crate::error::{Error, Result};

const PREFIX: &str = "1.";
/// What JavaScript counts exactly.
const MAX_SAFE: i64 = (1 << 53) - 1;

pub fn encode_cursor(rev: i64) -> String {
    let mut digits = Vec::new();
    let mut rest = rev;
    loop {
        digits.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(rest % 36) as usize]);
        rest /= 36;
        if rest == 0 {
            break;
        }
    }
    digits.reverse();
    format!("{PREFIX}{}", String::from_utf8_lossy(&digits))
}

/// The commit a cursor stands for; the empty one, never synced, is 0.
pub fn decode_cursor(cursor: &str) -> Result<i64> {
    if cursor.is_empty() {
        return Ok(0);
    }
    cursor
        .strip_prefix(PREFIX)
        .filter(|body| {
            (1..=11).contains(&body.len()) && body.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase())
        })
        .and_then(|body| i64::from_str_radix(body, 36).ok())
        .filter(|rev| *rev <= MAX_SAFE)
        .ok_or_else(|| Error::bad_request("Bad cursor"))
}

pub(crate) struct Page {
    pub reset: bool,
    pub since: i64,
    pub up_to: i64,
    pub after: (String, String),
}

impl Page {
    pub fn encode(&self) -> String {
        let flag = u8::from(self.reset);
        let state = (flag, self.since, self.up_to, &self.after.0, &self.after.1);
        let json = serde_json::to_vec(&state).expect("a page is plain JSON");
        json.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    pub fn decode(token: &str) -> Result<Self> {
        Self::parse(token).ok_or_else(|| Error::bad_request("Bad page token"))
    }

    fn parse(token: &str) -> Option<Self> {
        if !token.is_ascii() || token.len() % 2 != 0 {
            return None;
        }
        let bytes: Vec<u8> = (0..token.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&token[i..i + 2], 16).ok())
            .collect::<Option<_>>()?;
        let (flag, since, up_to, key, id): (u8, i64, i64, String, String) = serde_json::from_slice(&bytes).ok()?;
        (flag <= 1).then_some(Self { reset: flag == 1, since, up_to, after: (key, id) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursors_survive_the_trip() {
        for rev in [0, 1, 35, 36, 12345, MAX_SAFE] {
            assert_eq!(decode_cursor(&encode_cursor(rev)).unwrap(), rev);
        }
        assert_eq!(encode_cursor(36), "1.10");
        assert_eq!(decode_cursor("").unwrap(), 0);
        for bad in ["1.", "2.1", "bad", "1.A", "1.-1", "1.zzzzzzzzzzz", "1.é"] {
            assert!(decode_cursor(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn pages_survive_the_trip() {
        let page = Page { reset: true, since: 3, up_to: 9, after: ("a0V".into(), "é\"".into()) };
        let back = Page::decode(&page.encode()).unwrap();
        assert!(back.reset && back.since == 3 && back.up_to == 9 && back.after == page.after);
        for bad in ["", "zz", "5b5d", "é", "123"] {
            assert!(Page::decode(bad).is_err(), "{bad}");
        }
    }
}
