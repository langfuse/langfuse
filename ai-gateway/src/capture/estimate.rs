//! Token counts for a stream that ended before the provider reported its usage.
//! Every estimate goes through [`TokenEstimate`], so a tokenizer can replace the
//! byte heuristic in one place.
use std::borrow::Cow;

use serde::de::{DeserializeSeed, Deserializer, Error, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Value, json, value::RawValue};

use crate::resolution::ApiFormat;

/// Members that always hold base64, URL or encrypted payloads, which
/// providers do not bill as text tokens.
const OPAQUE_KEYS: [&str; 3] = ["file_data", "image_url", "encrypted_content"];
/// Members that hold such a payload only inside an object of an
/// [`OPAQUE_TYPES`] type or under `input_audio` or `audio`; elsewhere they are text.
const PAYLOAD_KEYS: [&str; 3] = ["data", "result", "signature"];
/// A base64 source, a replayed generated image, and signed or redacted thinking.
const OPAQUE_TYPES: [&str; 4] = [
    "base64",
    "image_generation_call",
    "thinking",
    "redacted_thinking",
];
/// Deepest nesting the walk reads. A payload member is re-read with its own
/// deserializer, whose recursion limit starts over, so the walk keeps its own.
const MAX_DEPTH: usize = 128;
/// Deepest nesting of payload members that are read again. Each re-read scans
/// the rest of its member, so deeper payloads are skipped to keep the walk linear.
const MAX_PAYLOAD_DEPTH: usize = 4;
/// Top-level Responses members that bill context stored at the provider, which
/// the request body does not carry.
const STORED_CONTEXT_KEYS: [&str; 3] = ["previous_response_id", "conversation", "prompt"];

/// Text the model read or wrote, counted as it streams.
#[derive(Default)]
pub(crate) struct TokenEstimate {
    bytes: usize,
}

impl TokenEstimate {
    pub(crate) fn add(&mut self, text: &str) {
        self.bytes = self.bytes.saturating_add(text.len());
    }

    /// About four bytes per token, `OpenAI`'s rule of thumb for English text.
    pub(crate) fn tokens(&self) -> u64 {
        u64::try_from(self.bytes.div_ceil(4)).unwrap_or(u64::MAX)
    }

    /// The text a request sends the model: object keys and strings, without
    /// opaque payloads. `None` when a Responses request also bills stored context.
    pub(crate) fn from_request(format: ApiFormat, body: &[u8]) -> Option<Self> {
        let mut estimate = Self::default();
        let mut stored_context = false;
        let stored_context_seen =
            (format == ApiFormat::OpenAiResponses).then_some(&mut stored_context);
        // A body the walk cannot read keeps the text counted before the error.
        let _ = Text::new(&mut estimate, stored_context_seen)
            .deserialize(&mut serde_json::Deserializer::from_slice(body));
        (!stored_context).then_some(estimate)
    }
}

/// Adds the counts a stream never reported: the input when missing or when
/// every reported count is zero, and the output when the reported one is
/// lower. An unknown input (`None`) is recorded as zero, as usage parsing needs
/// every counter to price the output. `total`, when the format has one, is
/// their sum.
pub(super) fn complete_usage(
    usage: &mut Map<String, Value>,
    input: (&str, Option<&TokenEstimate>),
    output: (&str, &TokenEstimate),
    total: Option<&str>,
) {
    let count = |usage: &Map<String, Value>, key: &str| usage.get(key).and_then(Value::as_u64);
    // Gateways such as Vercel report all zeros before the real counts; a zero
    // input next to cached input tokens is real.
    let placeholder = !reports_counts(usage);
    let input_tokens = count(usage, input.0)
        .filter(|_| !placeholder)
        .or_else(|| input.1.map(TokenEstimate::tokens))
        .unwrap_or(0);
    let output_tokens = count(usage, output.0).unwrap_or(0).max(output.1.tokens());
    usage.insert(input.0.to_owned(), json!(input_tokens));
    usage.insert(output.0.to_owned(), json!(output_tokens));
    if let Some(total) = total {
        usage.insert(
            total.to_owned(),
            json!(input_tokens.saturating_add(output_tokens)),
        );
    }
}

/// Whether `usage` holds any non-zero count, including nested details such as
/// `cached_tokens`, rather than placeholder zeros.
pub(super) fn reports_counts(usage: &Map<String, Value>) -> bool {
    usage.values().any(|value| match value {
        Value::Object(details) => reports_counts(details),
        value => value.as_u64().is_some_and(|n| n > 0),
    })
}

struct Text<'e> {
    estimate: &'e mut TokenEstimate,
    /// The value sits under `input_audio` or a replayed assistant `audio`,
    /// whose `data` is always audio.
    audio: bool,
    depth: usize,
    payload_depth: usize,
    /// Set on the body's top level only, to flag a non-null [`STORED_CONTEXT_KEYS`] member.
    stored_context: Option<&'e mut bool>,
}

impl<'e> Text<'e> {
    fn new(estimate: &'e mut TokenEstimate, stored_context: Option<&'e mut bool>) -> Self {
        Self {
            estimate,
            audio: false,
            depth: 0,
            payload_depth: 0,
            stored_context,
        }
    }

    fn child(&mut self, audio: bool) -> Text<'_> {
        Text {
            estimate: &mut *self.estimate,
            audio,
            depth: self.depth + 1,
            payload_depth: self.payload_depth,
            stored_context: None,
        }
    }

    fn payload(&mut self) -> Text<'_> {
        let mut child = self.child(false);
        child.payload_depth += 1;
        child
    }

    fn check_depth<E: Error>(&self) -> Result<(), E> {
        if self.depth >= MAX_DEPTH {
            return Err(E::custom("request nested too deep to estimate"));
        }
        Ok(())
    }
}

impl<'de> DeserializeSeed<'de> for Text<'_> {
    type Value = ();

    fn deserialize<D: Deserializer<'de>>(self, deserializer: D) -> Result<(), D::Error> {
        deserializer.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Text<'_> {
    type Value = ();

    fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("JSON")
    }

    fn visit_str<E>(self, text: &str) -> Result<(), E> {
        self.estimate.add(text);
        Ok(())
    }

    fn visit_bool<E>(self, _: bool) -> Result<(), E> {
        Ok(())
    }

    fn visit_i64<E>(self, _: i64) -> Result<(), E> {
        Ok(())
    }

    fn visit_u64<E>(self, _: u64) -> Result<(), E> {
        Ok(())
    }

    fn visit_f64<E>(self, _: f64) -> Result<(), E> {
        Ok(())
    }

    fn visit_unit<E>(self) -> Result<(), E> {
        Ok(())
    }

    fn visit_seq<A: SeqAccess<'de>>(mut self, mut items: A) -> Result<(), A::Error> {
        self.check_depth()?;
        while items.next_element_seed(self.child(false))?.is_some() {}
        Ok(())
    }

    fn visit_map<A: MapAccess<'de>>(mut self, mut members: A) -> Result<(), A::Error> {
        self.check_depth()?;
        // A payload member is counted once the object's `type` is known. The
        // members borrow the body, so a large payload is not copied.
        let mut payloads: Vec<&'de RawValue> = Vec::new();
        let mut opaque_type = false;
        while let Some(key) = members.next_key::<Cow<'de, str>>()? {
            if let Some(seen) = self.stored_context.as_deref_mut()
                && STORED_CONTEXT_KEYS.contains(&key.as_ref())
            {
                self.estimate.add(&key);
                *seen |= members.next_value::<&RawValue>()?.get() != "null";
                continue;
            }
            if OPAQUE_KEYS.contains(&key.as_ref()) {
                members.next_value::<IgnoredAny>()?;
                continue;
            }
            self.estimate.add(&key);
            if PAYLOAD_KEYS.contains(&key.as_ref()) {
                payloads.push(members.next_value()?);
            } else if key == "type" {
                let kind: &'de RawValue = members.next_value()?;
                match serde_json::from_str::<Cow<'de, str>>(kind.get()) {
                    Ok(kind) => {
                        opaque_type |= OPAQUE_TYPES.contains(&kind.as_ref());
                        self.estimate.add(&kind);
                    }
                    // A schema property named `type` holds an object, counted as text.
                    Err(_) => payloads.push(kind),
                }
            } else {
                members
                    .next_value_seed(self.child(matches!(key.as_ref(), "input_audio" | "audio")))?;
            }
        }
        if !(self.audio || opaque_type || self.payload_depth >= MAX_PAYLOAD_DEPTH) {
            for payload in payloads {
                let mut payload = serde_json::Deserializer::from_str(payload.get());
                // A payload member is valid JSON the body parse already read.
                let _ = self.payload().deserialize(&mut payload);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_nested_count_makes_reported_zeros_real() {
        let mut usage = json!({"input_tokens": 0, "output_tokens": 0, "input_tokens_details": {"cached_tokens": 500}});
        let mut text = TokenEstimate::default();
        text.add("a long prompt the provider served from its cache");
        let mut output = TokenEstimate::default();
        output.add("abcd");
        complete_usage(
            usage.as_object_mut().unwrap(),
            ("input_tokens", Some(&text)),
            ("output_tokens", &output),
            Some("total_tokens"),
        );
        assert_eq!(
            usage,
            json!({"input_tokens": 0, "output_tokens": 1, "total_tokens": 1, "input_tokens_details": {"cached_tokens": 500}})
        );
    }

    #[test]
    fn deeply_nested_payload_members_are_cut_off_without_overflowing_the_stack() {
        let depth = 200_000;
        let body = format!(
            r#"{{"model":"m","x":{}"hi"{}}}"#,
            r#"{"data":{"type":"#.repeat(depth),
            "}}".repeat(depth)
        );
        let estimate =
            TokenEstimate::from_request(ApiFormat::OpenAiChatCompletions, body.as_bytes()).unwrap();
        assert!(estimate.tokens() > 0);
    }
}
