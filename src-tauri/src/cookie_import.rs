//! Parser for cookies pasted by the user. Mirrors `CookieImport.cpp` from Han1meViewer-WinUI3.
//!
//! Accepted formats:
//! - a raw `Cookie` request header (`name=value; name2=value2`), optionally prefixed by `Cookie:`
//! - a JSON array exported by Cookie-Editor / EditThisCookie
//! - a JSON object containing a `cookies` array
//! - a single JSON cookie object `{ "name": ..., "value": ... }`
//! - a plain JSON map `{ "name": "value", ... }`

use serde::Serialize;
use serde_json::Value;

/// One cookie parsed from user input, in a format the backend can import into the reqwest jar.
#[derive(Debug, Clone, Serialize)]
pub struct CookieInput {
    pub name: String,
    pub value: String,
    pub domain: String,
    pub path: String,
    pub secure: bool,
    pub http_only: bool,
    /// Unix timestamp in seconds. 0 means a session cookie.
    pub expires: i64,
}

const MAX_EXPIRES: i64 = 253_402_300_799;

pub(crate) fn normalize_domain(raw: &str) -> String {
    raw.trim()
        .trim_matches('.')
        .to_ascii_lowercase()
}

pub(crate) fn normalize_path(raw: &str) -> String {
    let path = raw.trim();
    if path.is_empty() {
        "/".to_string()
    } else if path.starts_with('/') {
        path.to_string()
    } else {
        format!("/{path}")
    }
}

fn clean_value(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii() && (0x20..=0x7e).contains(&(*c as u8)))
        .collect()
}

fn is_cookie_name(name: &str) -> bool {
    !name.is_empty()
        && name.bytes().all(|b| {
            // RFC 6265 token characters.
            b.is_ascii_alphanumeric()
                || matches!(
                    b,
                    b'!' | b'#' | b'$' | b'%' | b'&' | b'\'' | b'*' | b'+' | b'-' | b'.'
                        | b'^' | b'_' | b'`' | b'|' | b'~'
                )
        })
}

fn expiry_from_value(value: Option<&Value>) -> i64 {
    let Some(value) = value else {
        return 0;
    };
    let seconds = match value {
        Value::Number(number) => number.as_f64(),
        Value::String(text) => text.trim().parse::<f64>().ok(),
        _ => None,
    };
    match seconds {
        Some(seconds) if seconds.is_finite() && seconds > 0.0 => {
            (seconds.floor() as i64).clamp(0, MAX_EXPIRES)
        }
        _ => 0,
    }
}

fn cookie_from_json(value: &Value) -> Option<CookieInput> {
    let object = value.as_object()?;
    let name = object.get("name")?.as_str()?.trim();
    let value = object.get("value")?.as_str()?;
    if !is_cookie_name(name) {
        return None;
    }
    let session = object
        .get("session")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let expires = if session {
        0
    } else {
        ["expirationDate", "expires", "expiry"]
            .iter()
            .map(|key| expiry_from_value(object.get(*key)))
            .find(|v| *v > 0)
            .unwrap_or(0)
    };
    let secure = object
        .get("secure")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let http_only = object
        .get("httpOnly")
        .or_else(|| object.get("httponly"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    Some(CookieInput {
        name: name.to_string(),
        value: clean_value(value),
        domain: normalize_domain(object.get("domain").and_then(|v| v.as_str()).unwrap_or("")),
        path: normalize_path(object.get("path").and_then(|v| v.as_str()).unwrap_or("")),
        secure,
        http_only,
        expires,
    })
}

fn parse_json(text: &str) -> Vec<CookieInput> {
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    let mut cookies = Vec::new();
    match &value {
        Value::Array(items) => {
            cookies.extend(items.iter().filter_map(cookie_from_json));
        }
        Value::Object(object) => {
            if let Some(Value::Array(items)) = object.get("cookies") {
                cookies.extend(items.iter().filter_map(cookie_from_json));
            } else if object.get("name").and_then(|v| v.as_str()).is_some()
                && object.get("value").and_then(|v| v.as_str()).is_some()
            {
                if let Some(cookie) = cookie_from_json(&value) {
                    cookies.push(cookie);
                }
            } else {
                for (name, raw) in object {
                    let Some(raw) = raw.as_str() else { continue };
                    if !is_cookie_name(name.trim()) {
                        continue;
                    }
                    cookies.push(CookieInput {
                        name: name.trim().to_string(),
                        value: clean_value(raw),
                        domain: String::new(),
                        path: "/".to_string(),
                        secure: true,
                        http_only: false,
                        expires: 0,
                    });
                }
            }
        }
        _ => {}
    }
    cookies
}

fn parse_raw(text: &str) -> Vec<CookieInput> {
    let mut cookies = Vec::new();
    for piece in text.split([';', '\r', '\n']) {
        let Some((name, value)) = piece.split_once('=') else {
            continue;
        };
        let name = name.trim();
        if !is_cookie_name(name) {
            continue;
        }
        cookies.push(CookieInput {
            name: name.to_string(),
            value: clean_value(value.trim()),
            domain: String::new(),
            path: "/".to_string(),
            secure: true,
            http_only: false,
            expires: 0,
        });
    }
    cookies
}

/// Parse pasted cookie text into individual cookies. Malformed input yields an empty list.
pub fn parse_cookie_import(raw: &str) -> Vec<CookieInput> {
    let text = raw.trim_start_matches('\u{feff}').trim();
    if text.is_empty() {
        return Vec::new();
    }
    if text.starts_with('[') || text.starts_with('{') {
        return parse_json(text);
    }
    let text = if let Some(prefix) = text.get(..7) {
        if prefix.eq_ignore_ascii_case("cookie:") {
            text[7..].trim()
        } else {
            text
        }
    } else {
        text
    };
    parse_raw(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_raw_header() {
        let cookies = parse_cookie_import("Cookie: a=1; b=hello%20world; bad; c=3");
        let names: Vec<_> = cookies.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, vec!["a", "b", "c"]);
        assert_eq!(cookies[1].value, "hello%20world");
        assert!(cookies[0].secure);
    }

    #[test]
    fn parses_json_export() {
        let raw = r#"[{"name":"session","value":"abc","domain":".Hanime1.me","path":"","secure":false,"httpOnly":true,"expirationDate":2000000000.5}]"#;
        let cookies = parse_cookie_import(raw);
        assert_eq!(cookies.len(), 1);
        let cookie = &cookies[0];
        assert_eq!(cookie.domain, "hanime1.me");
        assert_eq!(cookie.path, "/");
        assert!(!cookie.secure);
        assert!(cookie.http_only);
        assert_eq!(cookie.expires, 2_000_000_000);
    }

    #[test]
    fn parses_json_map_and_object() {
        let cookies = parse_cookie_import(r#"{"a":"1","b":2}"#);
        assert_eq!(cookies.len(), 1);
        assert_eq!(cookies[0].name, "a");

        let cookies = parse_cookie_import(r#"{"cookies":[{"name":"x","value":"y"}]}"#);
        assert_eq!(cookies.len(), 1);
        assert_eq!(cookies[0].name, "x");

        let cookies = parse_cookie_import(r#"{"name":"x","value":"y","expires":"4102444800"}"#);
        assert_eq!(cookies.len(), 1);
        assert_eq!(cookies[0].expires, 4_102_444_800);
    }

    #[test]
    fn rejects_malformed() {
        assert!(parse_cookie_import("").is_empty());
        assert!(parse_cookie_import("[not json").is_empty());
    }
}
