//! Keeps `Mcp-Param-*` headers consistent with guardrail-checked arguments.
//!
//! These headers mirror tool arguments, and servers must reject a call whose
//! headers do not match its body. Guardrails only check the body, so a mirrored
//! value takes its checked form and a value missing from the body is dropped.

use axum::http::{HeaderMap, HeaderValue};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::Value;

use super::protocol::MCP_PARAM_HEADER_PREFIX;

const BASE64_PREFIX: &str = "=?base64?";
const BASE64_SUFFIX: &str = "?=";

pub(super) fn has_param_headers(headers: &HeaderMap) -> bool {
    headers
        .keys()
        .any(|name| name.as_str().starts_with(MCP_PARAM_HEADER_PREFIX))
}

pub(super) fn sync_param_headers(
    headers: &HeaderMap,
    original_body: &[u8],
    checked_body: &[u8],
) -> HeaderMap {
    let original = parse_arguments(original_body);
    let checked = parse_arguments(checked_body);
    let mut synced = HeaderMap::with_capacity(headers.len());
    for (name, value) in headers {
        let value = if name.as_str().starts_with(MCP_PARAM_HEADER_PREFIX) {
            decode(value)
                .and_then(|mirrored| checked_value(&original, &checked, &mirrored))
                .and_then(|checked| encode(&checked))
        } else {
            Some(value.clone())
        };
        if let Some(value) = value {
            synced.append(name.clone(), value);
        }
    }
    synced
}

fn parse_arguments(body: &[u8]) -> Value {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|mut body| body.pointer_mut("/params/arguments").map(Value::take))
        .unwrap_or_default()
}

/// Returns the checked form of the argument equal to `mirrored`. The header does
/// not say which argument it mirrors, so a rewritten match wins over an unchanged one.
fn checked_value(original: &Value, checked: &Value, mirrored: &str) -> Option<String> {
    if let Value::Object(members) = original {
        let mut unchanged = None;
        for (key, member) in members {
            match checked_value(member, checked.get(key)?, mirrored) {
                Some(value) if value != mirrored => return Some(value),
                Some(value) => unchanged = Some(value),
                None => {}
            }
        }
        return unchanged;
    }
    if primitive_text(original)? == mirrored {
        primitive_text(checked)
    } else {
        None
    }
}

fn primitive_text(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Number(_) | Value::Bool(_) => Some(value.to_string()),
        Value::Null | Value::Array(_) | Value::Object(_) => None,
    }
}

fn base64_payload(text: &str) -> Option<&str> {
    text.strip_prefix(BASE64_PREFIX)?
        .strip_suffix(BASE64_SUFFIX)
}

fn decode(value: &HeaderValue) -> Option<String> {
    let text = value.to_str().ok()?.trim();
    match base64_payload(text) {
        Some(payload) => String::from_utf8(STANDARD.decode(payload).ok()?).ok(),
        None => Some(text.to_owned()),
    }
}

fn encode(text: &str) -> Option<HeaderValue> {
    let is_plain = text.bytes().all(|byte| matches!(byte, b' '..=b'~'))
        && text.trim() == text
        && base64_payload(text).is_none();
    if is_plain {
        HeaderValue::from_str(text).ok()
    } else {
        let payload = STANDARD.encode(text);
        HeaderValue::from_str(&format!("{BASE64_PREFIX}{payload}{BASE64_SUFFIX}")).ok()
    }
}
