//! Keeps `Mcp-Param-*` headers consistent with guardrail-checked arguments.
//!
//! These headers mirror tool arguments, and servers must reject a call whose
//! headers do not match its body. Guardrails only check the body, so a mirrored
//! value takes its checked form and a value missing from the body is dropped.

use std::collections::HashMap;

use axum::http::{HeaderMap, HeaderName, HeaderValue};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::value::RawValue;

use super::protocol::MCP_PARAM_HEADER_PREFIX;

const BASE64_PREFIX: &str = "=?base64?";
const BASE64_SUFFIX: &str = "?=";

pub(super) fn has_param_headers(headers: &HeaderMap) -> bool {
    headers.keys().any(is_param_header)
}

pub(super) fn sync_param_headers(
    headers: &HeaderMap,
    original_body: &[u8],
    checked_body: &[u8],
) -> HeaderMap {
    let mut checked_values: HashMap<String, Option<String>> = headers
        .iter()
        .filter(|(name, _)| is_param_header(name))
        .filter_map(|(_, value)| Some((decode(value)?, None)))
        .collect();
    if let Some(original) = arguments(original_body)
        && let Some(checked) = arguments(checked_body)
    {
        match_arguments(original, checked, &mut checked_values);
    }

    let mut synced = HeaderMap::with_capacity(headers.len());
    for (name, value) in headers {
        let value = if is_param_header(name) {
            decode(value)
                .and_then(|mirrored| checked_values.get(&mirrored)?.as_deref())
                .and_then(encode)
        } else {
            Some(value.clone())
        };
        if let Some(value) = value {
            synced.append(name.clone(), value);
        }
    }
    synced
}

fn is_param_header(name: &HeaderName) -> bool {
    name.as_str().starts_with(MCP_PARAM_HEADER_PREFIX)
}

fn arguments(body: &[u8]) -> Option<&RawValue> {
    #[derive(Deserialize)]
    struct Envelope<'a> {
        #[serde(borrow)]
        params: Params<'a>,
    }
    #[derive(Deserialize)]
    struct Params<'a> {
        #[serde(borrow)]
        arguments: &'a RawValue,
    }
    let envelope: Envelope<'_> = serde_json::from_slice(body).ok()?;
    Some(envelope.params.arguments)
}

/// Records the checked form of every argument a header mirrors. Guardrails only
/// rewrite string contents, so both bodies list their members in the same order.
/// The header does not say which argument it mirrors, so a rewritten match wins
/// over an unchanged one.
fn match_arguments(
    original: &RawValue,
    checked: &RawValue,
    checked_values: &mut HashMap<String, Option<String>>,
) {
    for (original, checked) in member_values(original).zip(member_values(checked)) {
        if let Some(mirrored) = primitive_text(original)
            && let Some(slot) = checked_values.get_mut(&mirrored)
            && let Some(value) = primitive_text(checked)
            && (slot.is_none() || value != mirrored)
        {
            *slot = Some(value);
        }
    }
}

/// Every member value of `object` and its nested objects, arrays as one value.
/// Reads forward only, since parsing each nested object again would let deep
/// nesting multiply the cost of a large body.
fn member_values(object: &RawValue) -> impl Iterator<Item = &RawValue> {
    let mut rest = object.get();
    std::iter::from_fn(move || {
        loop {
            rest = rest.trim_start_matches([' ', '\t', '\r', '\n', '{', '}', ',', ':']);
            let mut values = serde_json::Deserializer::from_str(rest).into_iter::<&RawValue>();
            let value = values.next()?.ok()?;
            rest = rest.get(values.byte_offset()..)?;
            let is_key = rest.trim_ascii_start().starts_with(':');
            if !is_key {
                return Some(value);
            }
        }
    })
}

/// Numbers keep their raw text, so large or exponent-form values still match.
fn primitive_text(value: &RawValue) -> Option<String> {
    let raw = value.get();
    match raw.as_bytes().first()? {
        b'"' => serde_json::from_str(raw).ok(),
        b'[' | b'{' | b'n' => None,
        _ => Some(raw.to_owned()),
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
