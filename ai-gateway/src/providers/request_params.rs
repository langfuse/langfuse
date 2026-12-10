//! Per-target request body parameter shaping (`default_params` -> `override_params` -> `drop_params`).
//!
//! Only called when a target configures parameter edits; targets without edits stay
//! on the zero-copy `[prefix, model, suffix]` forwarding path. Top-level JSON members
//! not touched by any edit remain unparsed `RawValue` slices so large conversation
//! histories (`messages`, `input`) are never materialized as `serde_json::Value` trees.
use std::fmt;

use axum::body::Bytes;
use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, Visitor},
};
use serde_json::{Map, Value, value::RawValue};

use crate::{resolution::TargetRequestConfig, transport::ProviderError};

const RESERVED_PARAM_KEYS: &[&str] = &["model", "stream"];
/// Caps deserialization of a single mutated top-level JSON member into a `Value` tree.
const MAX_MUTATED_MEMBER_BYTES: usize = 2 * 1024 * 1024;

/// Applies `default_params` -> `override_params` -> `drop_params` to a JSON object body.
pub(super) fn apply_param_edits(
    body: &[u8],
    config: &TargetRequestConfig,
) -> Result<Bytes, ProviderError> {
    let mut members = serde_json::from_slice::<Members>(body)
        .map_err(|_| ProviderError::Configuration)?
        .0;

    if let Some(defaults) = &config.default_params {
        for (key, default_value) in defaults {
            if is_reserved(key) {
                continue;
            }
            apply_default_member(&mut members, key, default_value)?;
        }
    }

    if let Some(overrides) = &config.override_params {
        for (key, override_value) in overrides {
            if is_reserved(key) {
                continue;
            }
            apply_override_member(&mut members, key, override_value)?;
        }
    }

    for path in &config.drop_params {
        apply_drop_path(&mut members, path)?;
    }

    let serialized = serialize_object(&members, body.len())?;
    Ok(Bytes::from(serialized))
}

/// Applies the same `default_params` -> `override_params` -> `drop_params` edits to
/// an in-memory `model_parameters` map so telemetry and spend-limit tier matching
/// reflect the actual parameters sent on the serving attempt.
pub(crate) fn apply_param_edits_to_map(
    params: &mut Map<String, Value>,
    config: &TargetRequestConfig,
) {
    if let Some(defaults) = &config.default_params {
        for (key, default_value) in defaults {
            if is_reserved(key) {
                continue;
            }
            match params.get_mut(key) {
                Some(existing) => merge_defaults_into_value(existing, default_value),
                None => {
                    params.insert(key.clone(), default_value.clone());
                }
            }
        }
    }

    if let Some(overrides) = &config.override_params {
        for (key, override_value) in overrides {
            if is_reserved(key) {
                continue;
            }
            match params.get_mut(key) {
                Some(existing) => merge_overrides_into_value(existing, override_value),
                None => {
                    params.insert(key.clone(), override_value.clone());
                }
            }
        }
    }

    for path in &config.drop_params {
        let segments = parse_drop_segments(path);
        let Some((first, rest)) = segments.split_first() else {
            continue;
        };
        if is_reserved(first.key) {
            continue;
        }
        if rest.is_empty() && !first.wildcard {
            params.remove(first.key);
        } else if let Some(value) = params.get_mut(first.key) {
            if first.wildcard {
                drop_from_array(value, rest);
            } else {
                drop_from_value(value, rest);
            }
        }
    }
}

fn is_reserved(key: &str) -> bool {
    RESERVED_PARAM_KEYS.contains(&key)
}

fn to_raw_value(value: &Value) -> Result<Box<RawValue>, ProviderError> {
    serde_json::value::to_raw_value(value).map_err(|_| ProviderError::Configuration)
}

fn parse_member_value(raw: &RawValue) -> Result<Value, ProviderError> {
    if raw.get().len() > MAX_MUTATED_MEMBER_BYTES {
        return Err(ProviderError::Configuration);
    }
    serde_json::from_str(raw.get()).map_err(|_| ProviderError::Configuration)
}

fn apply_default_member(
    members: &mut Vec<(String, Box<RawValue>)>,
    key: &str,
    default_value: &Value,
) -> Result<(), ProviderError> {
    let existing_index = members.iter().rposition(|(name, _)| name == key);
    let Some(index) = existing_index else {
        members.push((key.to_owned(), to_raw_value(default_value)?));
        return Ok(());
    };
    if !default_value.is_object() {
        return Ok(());
    }
    let Some((_, existing_raw)) = members.get(index) else {
        return Ok(());
    };
    if !existing_raw.get().trim_start().starts_with('{') {
        return Ok(());
    }
    let mut parsed = parse_member_value(existing_raw)?;
    merge_defaults_into_value(&mut parsed, default_value);
    let updated = to_raw_value(&parsed)?;
    if let Some((_, slot)) = members.get_mut(index) {
        *slot = updated;
    }
    Ok(())
}

fn apply_override_member(
    members: &mut Vec<(String, Box<RawValue>)>,
    key: &str,
    override_value: &Value,
) -> Result<(), ProviderError> {
    let existing_raw = members
        .iter()
        .rposition(|(name, _)| name == key)
        .and_then(|index| members.get(index))
        .map(|(_, raw)| raw.clone());
    // Remove any existing (or duplicate) entries for `key` so upstream never
    // sees ambiguous duplicate keys.
    members.retain(|(name, _)| name != key);
    let next_raw = match existing_raw {
        Some(raw) if override_value.is_object() && raw.get().trim_start().starts_with('{') => {
            let mut parsed = parse_member_value(&raw)?;
            merge_overrides_into_value(&mut parsed, override_value);
            to_raw_value(&parsed)?
        }
        _ => to_raw_value(override_value)?,
    };
    members.push((key.to_owned(), next_raw));
    Ok(())
}

fn apply_drop_path(
    members: &mut Vec<(String, Box<RawValue>)>,
    path: &str,
) -> Result<(), ProviderError> {
    let segments = parse_drop_segments(path);
    let Some((first, rest)) = segments.split_first() else {
        return Ok(());
    };
    if is_reserved(first.key) {
        return Ok(());
    }
    if rest.is_empty() && !first.wildcard {
        members.retain(|(name, _)| name != first.key);
        return Ok(());
    }
    for (name, raw) in members.iter_mut() {
        if name != first.key {
            continue;
        }
        let mut parsed = parse_member_value(raw)?;
        if first.wildcard {
            drop_from_array(&mut parsed, rest);
        } else {
            drop_from_value(&mut parsed, rest);
        }
        *raw = to_raw_value(&parsed)?;
    }
    Ok(())
}

struct DropSegment<'a> {
    key: &'a str,
    wildcard: bool,
}

fn parse_drop_segments(path: &str) -> Vec<DropSegment<'_>> {
    path.split('.')
        .filter(|segment| !segment.is_empty())
        .map(|segment| match segment.strip_suffix("[*]") {
            Some(key) => DropSegment {
                key,
                wildcard: true,
            },
            None => DropSegment {
                key: segment,
                wildcard: false,
            },
        })
        .collect()
}

fn drop_from_array(value: &mut Value, rest: &[DropSegment<'_>]) {
    let Some(items) = value.as_array_mut() else {
        return;
    };
    if rest.is_empty() {
        items.clear();
        return;
    }
    for item in items {
        drop_from_value(item, rest);
    }
}

fn drop_from_value(value: &mut Value, segments: &[DropSegment<'_>]) {
    let Some((first, rest)) = segments.split_first() else {
        return;
    };
    let Some(object) = value.as_object_mut() else {
        return;
    };
    if rest.is_empty() && !first.wildcard {
        object.remove(first.key);
        return;
    }
    if let Some(child) = object.get_mut(first.key) {
        if first.wildcard {
            drop_from_array(child, rest);
        } else {
            drop_from_value(child, rest);
        }
    }
}

fn merge_defaults_into_value(target: &mut Value, default_value: &Value) {
    let (Some(target_map), Some(default_map)) = (target.as_object_mut(), default_value.as_object())
    else {
        return;
    };
    for (key, value) in default_map {
        match target_map.get_mut(key) {
            Some(existing) => merge_defaults_into_value(existing, value),
            None => {
                target_map.insert(key.clone(), value.clone());
            }
        }
    }
}

fn merge_overrides_into_value(target: &mut Value, override_value: &Value) {
    let (Some(target_map), Some(override_map)) =
        (target.as_object_mut(), override_value.as_object())
    else {
        *target = override_value.clone();
        return;
    };
    for (key, value) in override_map {
        match target_map.get_mut(key) {
            Some(existing) => merge_overrides_into_value(existing, value),
            None => {
                target_map.insert(key.clone(), value.clone());
            }
        }
    }
}

fn serialize_object(
    members: &[(String, Box<RawValue>)],
    capacity: usize,
) -> Result<Vec<u8>, ProviderError> {
    let mut bytes = Vec::with_capacity(capacity);
    bytes.push(b'{');
    for (index, (key, raw)) in members.iter().enumerate() {
        if index > 0 {
            bytes.push(b',');
        }
        serde_json::to_writer(&mut bytes, key).map_err(|_| ProviderError::Configuration)?;
        bytes.push(b':');
        bytes.extend_from_slice(raw.get().as_bytes());
    }
    bytes.push(b'}');
    Ok(bytes)
}

/// A top-level JSON object in source order, with each value left unparsed.
struct Members(Vec<(String, Box<RawValue>)>);

impl<'de> Deserialize<'de> for Members {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct MembersVisitor;
        impl<'de> Visitor<'de> for MembersVisitor {
            type Value = Members;
            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a JSON object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Members, A::Error> {
                let mut members = Vec::with_capacity(map.size_hint().unwrap_or(0));
                while let Some(member) = map.next_entry()? {
                    members.push(member);
                }
                Ok(Members(members))
            }
        }
        deserializer.deserialize_map(MembersVisitor)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn executes_default_then_override_then_drop_without_touching_raw_messages() {
        let raw = br#"{"model":"claude-sonnet-4-6","messages":[{"role":"user","content":"1.0e2 \u00e9"}],"temperature":0.7,"output_config":{"format":"json"},"thinking":{"type":"enabled","budget_tokens":4000},"tools":[{"type":"function","function":{"name":"lookup","strict":true}}]}"#;
        let config: TargetRequestConfig = serde_json::from_value(json!({
            "default_params": {
                "max_tokens": 8192,
                "temperature": 0.1,
                "output_config": { "effort": "low", "format": "text" }
            },
            "override_params": {
                "output_config": { "effort": "medium" },
                "service_tier": "priority"
            },
            "drop_params": [
                "thinking",
                "tools[*].function.strict"
            ]
        }))
        .unwrap();

        let mutated = apply_param_edits(raw, &config).unwrap();
        let text = std::str::from_utf8(&mutated).unwrap();
        // Raw message bytes must stay byte-for-byte intact (not re-parsed/re-encoded).
        assert!(text.contains(r#""content":"1.0e2 \u00e9""#));

        let parsed: Value = serde_json::from_slice(&mutated).unwrap();
        assert_eq!(parsed["model"], "claude-sonnet-4-6");
        assert_eq!(parsed["max_tokens"], 8192);
        // Caller's temperature beats default_params.
        assert_eq!(parsed["temperature"], 0.7);
        // output_config kept caller's format, override_params overwrote effort.
        assert_eq!(parsed["output_config"]["format"], "json");
        assert_eq!(parsed["output_config"]["effort"], "medium");
        assert_eq!(parsed["service_tier"], "priority");
        // drop_params stripped top-level `thinking` and nested wildcard `tools[*].function.strict`.
        assert!(parsed.get("thinking").is_none());
        assert!(parsed["tools"][0]["function"].get("strict").is_none());
        assert_eq!(parsed["tools"][0]["function"]["name"], "lookup");
    }

    #[test]
    fn drop_params_wins_over_override_params_and_preserves_reserved_keys() {
        let raw =
            br#"{"model":"gpt-5","stream":true,"reasoning":{"effort":"high","summary":"auto"}}"#;
        let config: TargetRequestConfig = serde_json::from_value(json!({
            "override_params": {
                "model": "evil",
                "stream": false,
                "reasoning": { "effort": "max" }
            },
            "drop_params": ["model", "stream", "reasoning.effort"]
        }))
        .unwrap();

        let mutated = apply_param_edits(raw, &config).unwrap();
        let parsed: Value = serde_json::from_slice(&mutated).unwrap();
        assert_eq!(parsed["model"], "gpt-5");
        assert_eq!(parsed["stream"], true);
        assert!(parsed["reasoning"].get("effort").is_none());
        assert_eq!(parsed["reasoning"]["summary"], "auto");
    }
}
