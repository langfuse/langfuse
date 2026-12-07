//! Token counts for a stream that ended before the provider reported its usage.
//! Every estimate goes through [`TokenEstimate`], so a tokenizer can replace the
//! byte heuristic in one place.
use std::{borrow::Cow, collections::BTreeMap};

use serde::de::{DeserializeSeed, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Value, json, value::RawValue};

/// Members holding base64, URL or encrypted payloads, which providers do not
/// bill as text tokens: media, a replayed generated image (`result`), and
/// encrypted reasoning or its signature.
const OPAQUE_KEYS: [&str; 6] = [
    "data",
    "file_data",
    "image_url",
    "result",
    "encrypted_content",
    "signature",
];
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
    /// opaque payloads. `None` when the request also bills stored context.
    pub(crate) fn from_request(
        body: &[u8],
        members: &BTreeMap<String, Box<RawValue>>,
    ) -> Option<Self> {
        let stored_context = STORED_CONTEXT_KEYS
            .iter()
            .any(|key| members.get(*key).is_some_and(|value| value.get() != "null"));
        if stored_context {
            return None;
        }
        let mut estimate = Self::default();
        // A body the walk cannot read keeps the text counted before the error.
        let _ = Text(&mut estimate).deserialize(&mut serde_json::Deserializer::from_slice(body));
        Some(estimate)
    }
}

/// Adds the counts a stream never reported: the input when missing or when
/// every reported count is zero, and the output when the reported one is lower. An unknown input (`None`) is
/// recorded as zero, as usage parsing needs every counter to price the output.
/// `total`, when the format has one, is their sum.
pub(super) fn complete_usage(
    usage: &mut Map<String, Value>,
    input: (&str, Option<&TokenEstimate>),
    output: (&str, &TokenEstimate),
    total: Option<&str>,
) {
    let count = |usage: &Map<String, Value>, key: &str| usage.get(key).and_then(Value::as_u64);
    // Gateways such as Vercel report all zeros before the real counts; a zero
    // input next to cached input tokens is real.
    let placeholder = usage
        .values()
        .all(|value| value.as_u64().is_none_or(|n| n == 0));
    let input_tokens = count(usage, input.0)
        .filter(|_| !placeholder)
        .or_else(|| input.1.map(TokenEstimate::tokens));
    let output_tokens = count(usage, output.0).unwrap_or(0).max(output.1.tokens());
    let input_tokens = input_tokens.unwrap_or(0);
    usage.insert(input.0.to_owned(), json!(input_tokens));
    usage.insert(output.0.to_owned(), json!(output_tokens));
    if let Some(total) = total {
        usage.insert(
            total.to_owned(),
            json!(input_tokens.saturating_add(output_tokens)),
        );
    }
}

struct Text<'e>(&'e mut TokenEstimate);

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
        self.0.add(text);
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

    fn visit_seq<A: SeqAccess<'de>>(self, mut items: A) -> Result<(), A::Error> {
        while items.next_element_seed(Text(&mut *self.0))?.is_some() {}
        Ok(())
    }

    fn visit_map<A: MapAccess<'de>>(self, mut members: A) -> Result<(), A::Error> {
        while let Some(key) = members.next_key::<Cow<'de, str>>()? {
            if OPAQUE_KEYS.contains(&key.as_ref()) {
                members.next_value::<IgnoredAny>()?;
            } else {
                self.0.add(&key);
                members.next_value_seed(Text(&mut *self.0))?;
            }
        }
        Ok(())
    }
}
