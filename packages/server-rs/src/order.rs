//! Sort keys between any two others (the scheme of Figma and
//! rocicorp/fractional-indexing): an "integer" of growing length, then a
//! base-62 fraction. They compare byte by byte.

const DIGITS: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SMALLEST_INTEGER: &str = "A00000000000000000000000000";

/// A key that is none, or two that leave no room: stored data is damaged.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BadKey(pub String);

impl std::fmt::Display for BadKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "bad sort key: {}", self.0)
    }
}

type Key = Result<String, BadKey>;

fn digit(byte: u8) -> Option<usize> {
    DIGITS.iter().position(|each| *each == byte)
}

/// `a` and `b` are fractions of valid keys, `a < b`.
fn midpoint(a: &[u8], b: Option<&[u8]>, out: &mut Vec<u8>) {
    if let Some(b) = b {
        let same = b.iter().enumerate().take_while(|(i, byte)| a.get(*i).unwrap_or(&b'0') == *byte).count();
        if same > 0 {
            out.extend_from_slice(&b[..same]);
            return midpoint(a.get(same..).unwrap_or_default(), Some(&b[same..]), out);
        }
    }
    let low = a.first().and_then(|byte| digit(*byte)).unwrap_or(0);
    let high = b.and_then(|b| b.first()).and_then(|byte| digit(*byte)).unwrap_or(DIGITS.len());
    if high - low > 1 {
        return out.push(DIGITS[(low + high).div_ceil(2)]);
    }
    match b {
        Some(b) if b.len() > 1 => out.push(b[0]),
        _ => {
            out.push(DIGITS[low]);
            midpoint(a.get(1..).unwrap_or_default(), None, out);
        }
    }
}

fn fraction_between(integer: &str, a: &str, b: Option<&str>) -> String {
    let mut out = integer.as_bytes().to_vec();
    midpoint(a.as_bytes(), b.map(str::as_bytes), &mut out);
    String::from_utf8(out).expect("digits are ASCII")
}

/// The integer and the fraction of a valid key.
fn parts(key: &str) -> Result<(&str, &str), BadKey> {
    let bad = || BadKey(key.to_string());
    let length = match key.bytes().next() {
        Some(head @ b'a'..=b'z') => usize::from(head - b'a') + 2,
        Some(head @ b'A'..=b'Z') => usize::from(b'Z' - head) + 2,
        _ => return Err(bad()),
    };
    if length > key.len() || key == SMALLEST_INTEGER || !key.bytes().all(|b| digit(b).is_some()) {
        return Err(bad());
    }
    let (integer, fraction) = key.split_at(length);
    if fraction.ends_with('0') {
        return Err(bad());
    }
    Ok((integer, fraction))
}

/// The next integer up or down, or `None` at the end of all of them.
fn step(integer: &str, up: bool) -> Option<String> {
    let mut bytes = integer.as_bytes().to_vec();
    let (from, to) = if up { (b'z', b'0') } else { (b'0', b'z') };
    for byte in bytes[1..].iter_mut().rev() {
        if *byte == from {
            *byte = to;
            continue;
        }
        let at = digit(*byte)?;
        *byte = DIGITS[if up { at + 1 } else { at - 1 }];
        return String::from_utf8(bytes).ok();
    }
    let head = bytes[0];
    match (up, head) {
        (true, b'Z') => return Some("a0".into()),
        (false, b'a') => return Some("Zz".into()),
        (true, b'z') | (false, b'A') => return None,
        _ => {}
    }
    bytes[0] = if up { head + 1 } else { head - 1 };
    // Away from the middle integers get longer, towards it shorter.
    if up == (head >= b'a') {
        bytes.push(to);
    } else {
        bytes.pop();
    }
    String::from_utf8(bytes).ok()
}

/// A key between `a` and `b`; `None` is an open end.
pub fn key_between(a: Option<&str>, b: Option<&str>) -> Key {
    let spent = || BadKey("no more integers".into());
    match (a, b) {
        (None, None) => Ok("a0".into()),
        (None, Some(b)) => {
            let (integer, fraction) = parts(b)?;
            if integer == SMALLEST_INTEGER {
                return Ok(fraction_between(integer, "", Some(fraction)));
            }
            if !fraction.is_empty() {
                return Ok(integer.into());
            }
            step(integer, false).ok_or_else(spent)
        }
        (Some(a), None) => {
            let (integer, fraction) = parts(a)?;
            Ok(step(integer, true).unwrap_or_else(|| fraction_between(integer, fraction, None)))
        }
        (Some(a), Some(b)) => {
            let (low, low_fraction) = parts(a)?;
            let (high, high_fraction) = parts(b)?;
            if a >= b {
                return Err(BadKey(format!("{a} is not before {b}")));
            }
            if low == high {
                return Ok(fraction_between(low, low_fraction, Some(high_fraction)));
            }
            let next = step(low, true).ok_or_else(spent)?;
            if next.as_str() < b {
                return Ok(next);
            }
            Ok(fraction_between(low, low_fraction, None))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_keys() {
        let between = |a, b| key_between(a, b).unwrap();
        assert_eq!(between(None, None), "a0");
        assert_eq!(between(Some("a0"), None), "a1");
        assert_eq!(between(Some("az"), None), "b00");
        assert_eq!(between(Some("bzz"), None), "c000");
        assert_eq!(between(None, Some("a0")), "Zz");
        assert_eq!(between(None, Some("Z0")), "Yzz");
        assert_eq!(between(Some("Yzz"), None), "Z0");
        assert_eq!(between(Some("a0"), Some("a1")), "a0V");
        assert_eq!(between(Some("a0"), Some("a0V")), "a0G");
        assert_eq!(between(Some("a0V"), Some("a1")), "a0l");
        assert_eq!(between(Some("Zz"), Some("a1")), "a0");
        assert_eq!(between(None, Some("a0V")), "a0");
        assert_eq!(between(Some("a01"), Some("a02")), "a01V");
        for (a, b) in [(Some("a1"), Some("a0")), (Some("a00"), None), (Some(""), None), (Some("a!"), None)] {
            assert!(key_between(a, b).is_err(), "{a:?} {b:?}");
        }
    }

    #[test]
    fn always_room_between_two() {
        let mut keys: Vec<String> = Vec::new();
        let mut seed = 7u64;
        for _ in 0..4000 {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let at = (seed >> 33) as usize % (keys.len() + 1);
            let a = at.checked_sub(1).map(|i| keys[i].as_str());
            let b = keys.get(at).map(String::as_str);
            let key = key_between(a, b).unwrap();
            assert!(a.is_none_or(|a| a < key.as_str()) && b.is_none_or(|b| key.as_str() < b));
            keys.insert(at, key);
        }
    }
}
