//! Per-target request body parameter shaping (`default_params` -> `override_params` -> `drop_params`).
//!
//! Only called when a target configures parameter edits; targets without edits stay
//! on the zero-copy `[prefix, model, suffix]` forwarding path. When edits apply,
//! top-level JSON members are deserialized as borrowed `&RawValue` slices into the
//! original `Bytes` buffer and emitted as zero-copy `Bytes::slice` chunks so large
//! untouched fields (`messages`, `input`, `tools`) are never copied or materialized
//! into `serde_json::Value` trees (~1x memory usage).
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
/// Untouched borrowed members at or above this size are emitted as zero-copy
/// `Bytes::slice` chunks instead of copied into the small glue buffer.
const ZERO_COPY_SLICE_THRESHOLD: usize = 1024;

/// Zero-copy chunked upstream body produced by [`apply_param_edits`].
#[derive(Clone)]
pub(super) struct EditedBody {
    pub chunks: Vec<Bytes>,
    pub content_length: usize,
}

enum MemberValue<'a> {
    Borrowed(&'a RawValue),
    Owned(Box<RawValue>),
}

impl MemberValue<'_> {
    fn as_str(&self) -> &str {
        match self {
            Self::Borrowed(raw) => raw.get(),
            Self::Owned(raw) => raw.get(),
        }
    }
}

/// Applies `model` rewrite plus `default_params` -> `override_params` -> `drop_params`
/// to `base_body`, returning zero-copy `Bytes` slices for untouched large members.
pub(super) fn apply_param_edits(
    base_body: &Bytes,
    provider_model: &str,
    config: &TargetRequestConfig,
) -> Result<EditedBody, ProviderError> {
    let mut members = serde_json::from_slice::<BorrowedMembers<'_>>(base_body.as_ref())
        .map_err(|_| ProviderError::Configuration)?
        .0;

    // Rewrite top-level `model` in place so the edited body carries the target's model.
    let model_raw = to_raw_value(&Value::String(provider_model.to_owned()))?;
    let mut replaced_model = false;
    for (key, value) in &mut members {
        if key == "model" {
            *value = MemberValue::Owned(model_raw.clone());
            replaced_model = true;
        }
    }
    if !replaced_model {
        members.push(("model".to_owned(), MemberValue::Owned(model_raw)));
    }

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

    build_chunked_object(base_body, &members)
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

fn parse_member_str(raw: &str) -> Result<Value, ProviderError> {
    if raw.len() > MAX_MUTATED_MEMBER_BYTES {
        return Err(ProviderError::Configuration);
    }
    serde_json::from_str(raw).map_err(|_| ProviderError::Configuration)
}

fn apply_default_member(
    members: &mut Vec<(String, MemberValue<'_>)>,
    key: &str,
    default_value: &Value,
) -> Result<(), ProviderError> {
    let existing_index = members.iter().rposition(|(name, _)| name == key);
    let Some(index) = existing_index else {
        members.push((
            key.to_owned(),
            MemberValue::Owned(to_raw_value(default_value)?),
        ));
        return Ok(());
    };
    if !default_value.is_object() {
        return Ok(());
    }
    let Some((_, existing_val)) = members.get(index) else {
        return Ok(());
    };
    let raw = existing_val.as_str();
    if !raw.trim_start().starts_with('{') {
        return Ok(());
    }
    let mut parsed = parse_member_str(raw)?;
    merge_defaults_into_value(&mut parsed, default_value);
    let updated = to_raw_value(&parsed)?;
    if let Some((_, slot)) = members.get_mut(index) {
        *slot = MemberValue::Owned(updated);
    }
    Ok(())
}

fn apply_override_member(
    members: &mut Vec<(String, MemberValue<'_>)>,
    key: &str,
    override_value: &Value,
) -> Result<(), ProviderError> {
    // Only parse/merge the existing member when overriding with a JSON object;
    // scalar/array overrides replace directly without touching existing bytes.
    let merged_object = if override_value.is_object() {
        members
            .iter()
            .rposition(|(name, _)| name == key)
            .and_then(|index| members.get(index))
            .map(|(_, val)| val.as_str())
            .filter(|raw| raw.trim_start().starts_with('{'))
            .map(parse_member_str)
            .transpose()?
    } else {
        None
    };

    // Remove any existing (or duplicate) entries for `key` so upstream never
    // sees ambiguous duplicate keys.
    members.retain(|(name, _)| name != key);
    let next_raw = match merged_object {
        Some(mut parsed) => {
            merge_overrides_into_value(&mut parsed, override_value);
            to_raw_value(&parsed)?
        }
        None => to_raw_value(override_value)?,
    };
    members.push((key.to_owned(), MemberValue::Owned(next_raw)));
    Ok(())
}

fn apply_drop_path(
    members: &mut Vec<(String, MemberValue<'_>)>,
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
    for (name, value) in members.iter_mut() {
        if name != first.key {
            continue;
        }
        let mut parsed = parse_member_str(value.as_str())?;
        if first.wildcard {
            drop_from_array(&mut parsed, rest);
        } else {
            drop_from_value(&mut parsed, rest);
        }
        *value = MemberValue::Owned(to_raw_value(&parsed)?);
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

fn build_chunked_object(
    base_body: &Bytes,
    members: &[(String, MemberValue<'_>)],
) -> Result<EditedBody, ProviderError> {
    let base_addr = base_body.as_ptr().addr();
    let base_len = base_body.len();
    let mut chunks: Vec<Bytes> = Vec::with_capacity(4);
    let mut glue: Vec<u8> = Vec::with_capacity(256);
    let mut content_length = 0usize;

    glue.push(b'{');
    for (index, (key, value)) in members.iter().enumerate() {
        if index > 0 {
            glue.push(b',');
        }
        serde_json::to_writer(&mut glue, key).map_err(|_| ProviderError::Configuration)?;
        glue.push(b':');

        match value {
            MemberValue::Borrowed(raw) if raw.get().len() >= ZERO_COPY_SLICE_THRESHOLD => {
                let raw_str = raw.get();
                let start = raw_str
                    .as_ptr()
                    .addr()
                    .checked_sub(base_addr)
                    .ok_or(ProviderError::Configuration)?;
                let end = start
                    .checked_add(raw_str.len())
                    .filter(|end| *end <= base_len)
                    .ok_or(ProviderError::Configuration)?;
                if !glue.is_empty() {
                    content_length = content_length
                        .checked_add(glue.len())
                        .ok_or(ProviderError::Configuration)?;
                    chunks.push(Bytes::from(std::mem::take(&mut glue)));
                }
                content_length = content_length
                    .checked_add(raw_str.len())
                    .ok_or(ProviderError::Configuration)?;
                chunks.push(base_body.slice(start..end));
            }
            MemberValue::Borrowed(raw) => {
                glue.extend_from_slice(raw.get().as_bytes());
            }
            MemberValue::Owned(raw) => {
                glue.extend_from_slice(raw.get().as_bytes());
            }
        }
    }
    glue.push(b'}');
    content_length = content_length
        .checked_add(glue.len())
        .ok_or(ProviderError::Configuration)?;
    chunks.push(Bytes::from(glue));

    Ok(EditedBody {
        chunks,
        content_length,
    })
}

/// Top-level JSON object in source order, borrowing each raw value slice from the input.
struct BorrowedMembers<'a>(Vec<(String, MemberValue<'a>)>);

impl<'de> Deserialize<'de> for BorrowedMembers<'de> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct MembersVisitor;
        impl<'de> Visitor<'de> for MembersVisitor {
            type Value = BorrowedMembers<'de>;
            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a JSON object")
            }
            fn visit_map<A: MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<BorrowedMembers<'de>, A::Error> {
                let mut members = Vec::with_capacity(map.size_hint().unwrap_or(0));
                while let Some((key, value)) = map.next_entry::<String, &'de RawValue>()? {
                    members.push((key, MemberValue::Borrowed(value)));
                }
                Ok(BorrowedMembers(members))
            }
        }
        deserializer.deserialize_map(MembersVisitor)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn concat_chunks(edited: &EditedBody) -> Vec<u8> {
        let mut out = Vec::with_capacity(edited.content_length);
        for chunk in &edited.chunks {
            out.extend_from_slice(chunk);
        }
        assert_eq!(out.len(), edited.content_length);
        out
    }

    #[test]
    fn executes_default_then_override_then_drop_and_zero_copy_slices_large_members() {
        let large_text = "a".repeat(ZERO_COPY_SLICE_THRESHOLD + 256);
        let raw_json = format!(
            r#"{{"model":"route:coding","messages":[{{"role":"user","content":"1.0e2 \u00e9 {large_text}"}}],"temperature":0.7,"output_config":{{"format":"json"}},"thinking":{{"type":"enabled","budget_tokens":4000}},"tools":[{{"type":"function","function":{{"name":"lookup","strict":true}}}}]}}"#
        );
        let raw = Bytes::from(raw_json);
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

        let edited = apply_param_edits(&raw, "claude-sonnet-4-6", &config).unwrap();
        // Verify the large untouched `messages` slice shares the exact underlying buffer.
        let raw_range = raw.as_ptr().addr()..raw.as_ptr().addr() + raw.len();
        assert!(
            edited
                .chunks
                .iter()
                .any(|chunk| chunk.len() >= ZERO_COPY_SLICE_THRESHOLD
                    && raw_range.contains(&chunk.as_ptr().addr())),
            "expected large untouched member to be a zero-copy slice of base_body"
        );

        let mutated = concat_chunks(&edited);
        let text = std::str::from_utf8(&mutated).unwrap();
        assert!(text.contains(r"1.0e2 \u00e9"));

        let parsed: Value = serde_json::from_slice(&mutated).unwrap();
        assert_eq!(parsed["model"], "claude-sonnet-4-6");
        assert_eq!(parsed["max_tokens"], 8192);
        assert_eq!(parsed["temperature"], 0.7);
        assert_eq!(parsed["output_config"]["format"], "json");
        assert_eq!(parsed["output_config"]["effort"], "medium");
        assert_eq!(parsed["service_tier"], "priority");
        assert!(parsed.get("thinking").is_none());
        assert!(parsed["tools"][0]["function"].get("strict").is_none());
        assert_eq!(parsed["tools"][0]["function"]["name"], "lookup");
    }

    #[test]
    fn drop_params_wins_over_override_params_and_preserves_reserved_keys() {
        let raw = Bytes::from_static(
            br#"{"model":"route:coding","stream":true,"reasoning":{"effort":"high","summary":"auto"}}"#,
        );
        let config: TargetRequestConfig = serde_json::from_value(json!({
            "override_params": {
                "model": "evil",
                "stream": false,
                "reasoning": { "effort": "max" }
            },
            "drop_params": ["model", "stream", "reasoning.effort"]
        }))
        .unwrap();

        let edited = apply_param_edits(&raw, "gpt-5", &config).unwrap();
        let mutated = concat_chunks(&edited);
        let parsed: Value = serde_json::from_slice(&mutated).unwrap();
        assert_eq!(parsed["model"], "gpt-5");
        assert_eq!(parsed["stream"], true);
        assert!(parsed["reasoning"].get("effort").is_none());
        assert_eq!(parsed["reasoning"]["summary"], "auto");
    }
}
