//! Per-target top-level request body parameter shaping (`override_params` -> `drop_params`).
//!
//! Only called when a target needs parameter edits; targets without edits stay
//! on the zero-copy `[prefix, model, suffix]` forwarding path. When edits apply,
//! top-level JSON members are deserialized as borrowed `&RawValue` slices into the
//! original `Bytes` buffer and emitted as zero-copy `Bytes::slice` chunks so untouched
//! fields (`messages`, `input`, `tools`) are never copied or parsed into `Value` trees
//! (~1x memory usage).
use std::{borrow::Cow, fmt};

use axum::body::Bytes;
use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, Visitor},
};
use serde_json::{Map, Value, value::RawValue};

use super::forward::MAX_CLIENT_METADATA_BYTES;
use crate::{resolution::TargetRequestConfig, transport::ProviderError};

const RESERVED_PARAM_KEYS: &[&str] = &[
    "model",
    "stream",
    "stream_options",
    "messages",
    "input",
    "prompt",
];
/// Untouched borrowed members at or above this size are emitted as zero-copy
/// `Bytes::slice` chunks instead of copied into the small glue buffer.
const ZERO_COPY_SLICE_THRESHOLD: usize = 1024;

/// Owned parameter-only slice of [`TargetRequestConfig`] passed to `CpuWork` so
/// secret headers and unrelated target settings are never cloned onto the pool.
#[derive(Default)]
pub(super) struct ParamEdits {
    override_params: Option<Map<String, Value>>,
    drop_params: Vec<String>,
}

impl ParamEdits {
    pub(super) fn from_config(config: &TargetRequestConfig) -> Self {
        Self {
            override_params: config.override_params.clone(),
            drop_params: config.drop_params.clone(),
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        self.override_params.as_ref().is_none_or(Map::is_empty) && self.drop_params.is_empty()
    }

    /// Claude Code sends a JSON object as the `metadata.user_id` string. Anthropic
    /// accepts it, but Bedrock's Anthropic Messages endpoint rejects the whole
    /// request with a 400, so Claude Code cannot work there unless it is removed.
    pub(super) fn drop_json_user_id(&mut self, body: &[u8]) {
        #[derive(Deserialize)]
        struct MetadataOnly<'a> {
            #[serde(borrow)]
            metadata: Option<&'a RawValue>,
        }
        let Some(mut metadata) = serde_json::from_slice::<MetadataOnly<'_>>(body)
            .ok()
            .and_then(|body| body.metadata)
            .filter(|raw| raw.get().len() <= MAX_CLIENT_METADATA_BYTES)
            .and_then(|raw| serde_json::from_str::<Map<String, Value>>(raw.get()).ok())
        else {
            return;
        };
        let is_json_object = metadata
            .get("user_id")
            .and_then(Value::as_str)
            .is_some_and(|id| serde_json::from_str::<Map<String, Value>>(id).is_ok());
        if !is_json_object {
            return;
        }
        metadata.remove("user_id");
        let overrides = self.override_params.get_or_insert_default();
        // A configured `metadata` override already replaces the caller's value.
        if overrides.contains_key("metadata") {
            return;
        }
        if metadata.is_empty() {
            self.drop_params.push("metadata".to_owned());
        } else {
            overrides.insert("metadata".to_owned(), Value::Object(metadata));
        }
    }
}

/// Zero-copy chunked upstream body produced by [`apply_param_edits`].
pub(super) struct EditedBody {
    pub chunks: Vec<Bytes>,
    pub content_length: usize,
}

#[derive(Clone, Copy)]
enum MemberValue<'a> {
    Borrowed(&'a RawValue),
    Model(&'a str),
    Override(&'a Value),
}

/// Applies `model` rewrite plus top-level `override_params` -> `drop_params` to
/// `base_body`, returning zero-copy `Bytes` slices for untouched large members.
pub(super) fn apply_param_edits(
    base_body: &Bytes,
    provider_model: &str,
    edits: &ParamEdits,
) -> Result<EditedBody, ProviderError> {
    let mut members = serde_json::from_slice::<BorrowedMembers<'_>>(base_body.as_ref())
        .map_err(|_| ProviderError::Configuration)?
        .0;

    // Rewrite top-level `model` in place so the edited body carries the target's model.
    let mut replaced_model = false;
    for (key, value) in &mut members {
        if key == "model" {
            *value = MemberValue::Model(provider_model);
            replaced_model = true;
        }
    }
    if !replaced_model {
        members.push((Cow::Borrowed("model"), MemberValue::Model(provider_model)));
    }

    if let Some(overrides) = &edits.override_params {
        for (key, override_value) in overrides {
            if is_reserved(key) {
                continue;
            }
            // Remove any existing (or duplicate) entries for `key` so upstream
            // never sees ambiguous duplicate keys.
            members.retain(|(name, _)| name != key);
            members.push((
                Cow::Borrowed(key.as_str()),
                MemberValue::Override(override_value),
            ));
        }
    }

    for key in &edits.drop_params {
        if is_reserved(key) {
            continue;
        }
        members.retain(|(name, _)| name != key);
    }

    build_chunked_object(base_body, &members)
}

/// Applies the same top-level `override_params` -> `drop_params` edits to an
/// in-memory `model_parameters` map so telemetry and spend-limit tier matching
/// reflect the actual parameters sent on the serving attempt.
pub(crate) fn apply_param_edits_to_map(
    params: &mut Map<String, Value>,
    config: &TargetRequestConfig,
    mut allow_insert: impl FnMut(&str, &Value) -> bool,
) {
    if let Some(overrides) = &config.override_params {
        for (key, override_value) in overrides {
            if is_reserved(key) {
                continue;
            }
            if allow_insert(key, override_value) {
                params.insert(key.clone(), override_value.clone());
            } else {
                params.remove(key);
            }
        }
    }

    for key in &config.drop_params {
        if is_reserved(key) {
            continue;
        }
        params.remove(key);
    }
}

fn is_reserved(key: &str) -> bool {
    RESERVED_PARAM_KEYS.contains(&key)
}

fn build_chunked_object(
    base_body: &Bytes,
    members: &[(Cow<'_, str>, MemberValue<'_>)],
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
        serde_json::to_writer(&mut glue, key.as_ref()).map_err(|_| ProviderError::Configuration)?;
        glue.push(b':');

        match *value {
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
            MemberValue::Borrowed(raw) => glue.extend_from_slice(raw.get().as_bytes()),
            MemberValue::Model(model) => {
                serde_json::to_writer(&mut glue, model)
                    .map_err(|_| ProviderError::Configuration)?;
            }
            MemberValue::Override(val) => {
                serde_json::to_writer(&mut glue, val).map_err(|_| ProviderError::Configuration)?;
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
struct BorrowedMembers<'a>(Vec<(Cow<'a, str>, MemberValue<'a>)>);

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
                while let Some((key, value)) = map.next_entry::<Cow<'de, str>, &'de RawValue>()? {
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
    fn executes_override_then_drop_and_zero_copy_slices_large_members() {
        let large_text = "a".repeat(ZERO_COPY_SLICE_THRESHOLD + 256);
        let raw_json = format!(
            r#"{{"model":"route:coding","messages":[{{"role":"user","content":"1.0e2 \u00e9 {large_text}"}}],"temperature":0.7,"output_config":{{"format":"json"}},"thinking":{{"type":"enabled","budget_tokens":4000}}}}"#
        );
        let raw = Bytes::from(raw_json);
        let config: TargetRequestConfig = serde_json::from_value(json!({
            "override_params": {
                "max_tokens": 8192,
                "output_config": { "effort": "medium" },
                "service_tier": "priority"
            },
            "drop_params": ["thinking"]
        }))
        .unwrap();

        let edited =
            apply_param_edits(&raw, "claude-sonnet-4-6", &ParamEdits::from_config(&config))
                .unwrap();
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
        assert_eq!(parsed["output_config"], json!({ "effort": "medium" }));
        assert_eq!(parsed["service_tier"], "priority");
        assert!(parsed.get("thinking").is_none());
    }

    #[test]
    fn drop_params_wins_over_override_params_and_preserves_reserved_keys() {
        let raw = Bytes::from_static(
            br#"{"model":"route:coding","stream":true,"stream_options":{"include_usage":true},"messages":[{"role":"user","content":"hi"}],"reasoning":{"effort":"high"}}"#,
        );
        let config: TargetRequestConfig = serde_json::from_value(json!({
            "override_params": {
                "model": "evil",
                "stream": false,
                "stream_options": { "include_usage": false },
                "messages": [],
                "reasoning": { "effort": "max" }
            },
            "drop_params": ["model", "stream", "stream_options", "messages", "reasoning"]
        }))
        .unwrap();

        let edited = apply_param_edits(&raw, "gpt-5", &ParamEdits::from_config(&config)).unwrap();
        let mutated = concat_chunks(&edited);
        let parsed: Value = serde_json::from_slice(&mutated).unwrap();
        assert_eq!(parsed["model"], "gpt-5");
        assert_eq!(parsed["stream"], true);
        assert_eq!(parsed["stream_options"], json!({ "include_usage": true }));
        assert_eq!(
            parsed["messages"],
            json!([{ "role": "user", "content": "hi" }])
        );
        assert!(parsed.get("reasoning").is_none());
    }
}
