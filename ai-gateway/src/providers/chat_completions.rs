//! Chat Completions only reports streamed usage when the caller opts in, so the
//! gateway opts in on the caller's behalf. The resulting usage chunk is relayed.
use std::{borrow::Cow, fmt, ops::Range};

use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, Visitor},
};
use serde_json::value::RawValue;

use crate::transport::ProviderError;

const APPEND_STREAM_OPTIONS: &[u8] = br#","stream_options":{"include_usage":true}"#;
const REPLACE_STREAM_OPTIONS: &[u8] = br#"{"include_usage":true}"#;
const APPEND_INCLUDE_USAGE: &[u8] = br#","include_usage":true"#;
const REPLACE_INCLUDE_USAGE: &[u8] = b"true";

/// A byte range of the request body and its static replacement bytes.
pub(super) type StreamUsageEdit = (Range<usize>, &'static [u8]);

/// The precomputed edit that opts a streamed Chat Completions request into usage,
/// planned once during the request parse on `CpuWork` with zero heap allocations.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum StreamOptions {
    /// No edit needed (non-streamed, another route, or caller already sent `"include_usage": true`).
    #[default]
    Unchanged,
    /// Replace `range` in the request body with static JSON bytes.
    Splice {
        range: Range<usize>,
        replacement: &'static [u8],
    },
}

impl StreamOptions {
    /// Plans the usage opt-in edit from the top-level `stream_options` value of a
    /// streamed Chat Completions request. Returns `None` when `stream_options` is
    /// malformed (not `null` or a JSON object) or has duplicate / case-variant
    /// `include_usage` keys so the caller gets `400`.
    pub(crate) fn plan(body: &[u8], raw: Option<&RawValue>) -> Option<Self> {
        let Some(raw) = raw else {
            // Appended before the closing brace; the object has a `model`, so never empty.
            let close = body.iter().rposition(|byte| !byte.is_ascii_whitespace())?;
            return (body.get(close) == Some(&b'}')).then_some(Self::Splice {
                range: close..close,
                replacement: APPEND_STREAM_OPTIONS,
            });
        };
        let range = crate::http::value_range(body, raw)?;
        if raw.get() == "null" {
            return Some(Self::Splice {
                range,
                replacement: REPLACE_STREAM_OPTIONS,
            });
        }
        // Single streaming pass over raw members: zero Vec or Value allocations.
        let scan: OptionsScan<'_> = serde_json::from_slice(raw.get().as_bytes()).ok()?;
        match scan.include_usage {
            Seen::Duplicated => None,
            Seen::Once(value) if value.get() == "true" => Some(Self::Unchanged),
            Seen::Once(value) => Some(Self::Splice {
                range: crate::http::value_range(body, value)?,
                replacement: REPLACE_INCLUDE_USAGE,
            }),
            Seen::Absent if scan.member_count == 0 => Some(Self::Splice {
                range,
                replacement: REPLACE_STREAM_OPTIONS,
            }),
            Seen::Absent => {
                let close = range.end.checked_sub(1)?;
                (body.get(close) == Some(&b'}')).then_some(Self::Splice {
                    range: close..close,
                    replacement: APPEND_INCLUDE_USAGE,
                })
            }
        }
    }

    /// Returns the validated splice edit for `body`, failing closed if the recorded
    /// range no longer fits `body`.
    pub(super) fn edit(&self, body: &[u8]) -> Result<Option<StreamUsageEdit>, ProviderError> {
        match self {
            Self::Unchanged => Ok(None),
            Self::Splice { range, replacement } => {
                if range.start > range.end || range.end > body.len() {
                    return Err(ProviderError::Configuration);
                }
                Ok(Some((range.clone(), *replacement)))
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn from_body(body: &[u8]) -> Self {
        Self::try_from_body(body).unwrap()
    }

    #[cfg(test)]
    fn try_from_body(body: &[u8]) -> Option<Self> {
        // `Option<&RawValue>` alone would read `null` as absent.
        fn present<'de, D: Deserializer<'de>>(
            deserializer: D,
        ) -> Result<Option<&'de RawValue>, D::Error> {
            <&RawValue>::deserialize(deserializer).map(Some)
        }
        #[derive(Deserialize)]
        struct Site<'a> {
            #[serde(borrow, default, deserialize_with = "present")]
            stream_options: Option<&'a RawValue>,
        }
        let site = serde_json::from_slice::<Site<'_>>(body).ok()?;
        Self::plan(body, site.stream_options)
    }
}

enum Seen<'a> {
    Absent,
    Once(&'a RawValue),
    Duplicated,
}

impl<'a> Seen<'a> {
    fn record(&mut self, value: &'a RawValue) {
        *self = match self {
            Self::Absent => Self::Once(value),
            Self::Once(_) | Self::Duplicated => Self::Duplicated,
        };
    }
}

struct OptionsScan<'a> {
    member_count: usize,
    include_usage: Seen<'a>,
}

impl<'de> Deserialize<'de> for OptionsScan<'de> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct OptionsVisitor;
        impl<'de> Visitor<'de> for OptionsVisitor {
            type Value = OptionsScan<'de>;
            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a JSON object")
            }
            fn visit_map<A: MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<OptionsScan<'de>, A::Error> {
                let mut member_count = 0usize;
                let mut include_usage = Seen::Absent;
                while let Some((key, value)) = map.next_entry::<Cow<'de, str>, &'de RawValue>()? {
                    member_count += 1;
                    if key.as_ref() == "include_usage" {
                        include_usage.record(value);
                    } else if key.as_ref().eq_ignore_ascii_case("include_usage") {
                        include_usage = Seen::Duplicated;
                    }
                }
                Ok(OptionsScan {
                    member_count,
                    include_usage,
                })
            }
        }
        deserializer.deserialize_map(OptionsVisitor)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rewrite(body: &str) -> Result<Option<String>, ProviderError> {
        let planned =
            StreamOptions::try_from_body(body.as_bytes()).ok_or(ProviderError::Configuration)?;
        let Some((range, replacement)) = planned.edit(body.as_bytes())? else {
            return Ok(None);
        };
        let mut rewritten = body.as_bytes().to_vec();
        rewritten.splice(range, replacement.iter().copied());
        Ok(Some(String::from_utf8(rewritten).unwrap()))
    }

    #[test]
    fn streamed_requests_gain_include_usage_without_touching_other_members() {
        assert_eq!(
            rewrite(r#"{"model":"m", "messages":[{"role":"user","content":"1.0e2 \u00e9"}],"stream":true} "#)
                .unwrap()
                .as_deref(),
            Some(
                r#"{"model":"m", "messages":[{"role":"user","content":"1.0e2 \u00e9"}],"stream":true,"stream_options":{"include_usage":true}} "#
            )
        );
        assert_eq!(
            rewrite(r#"{"stream_options":{"include_obfuscation":false,"include_usage":false},"stream":true,"model":"m"}"#)
                .unwrap()
                .as_deref(),
            Some(
                r#"{"stream_options":{"include_obfuscation":false,"include_usage":true},"stream":true,"model":"m"}"#
            )
        );
        assert_eq!(
            rewrite(
                r#"{"stream_options":{"include_obfuscation":false},"stream":true,"model":"m"}"#
            )
            .unwrap()
            .as_deref(),
            Some(
                r#"{"stream_options":{"include_obfuscation":false,"include_usage":true},"stream":true,"model":"m"}"#
            )
        );
        assert_eq!(
            rewrite(r#"{"model":"m","stream":true,"stream_options":{}}"#)
                .unwrap()
                .as_deref(),
            Some(r#"{"model":"m","stream":true,"stream_options":{"include_usage":true}}"#)
        );
        assert_eq!(
            rewrite(r#"{"model":"m","stream":true,"stream_options":null}"#)
                .unwrap()
                .as_deref(),
            Some(r#"{"model":"m","stream":true,"stream_options":{"include_usage":true}}"#)
        );
    }

    #[test]
    fn already_opted_in_body_is_forwarded_unchanged() {
        assert_eq!(
            rewrite(r#"{"model":"m","stream":true,"stream_options":{"include_usage":true}}"#),
            Ok(None)
        );
    }

    #[test]
    fn malformed_or_duplicate_stream_options_fail_closed() {
        for body in [
            r#"{"model":"m","stream":true,"stream_options":"invalid"}"#,
            r#"{"model":"m","stream":true,"stream_options":[]}"#,
            r#"{"model":"m","stream":true,"stream_options":{"include_usage":false,"include_usage":false}}"#,
            r#"{"model":"m","stream":true,"stream_options":{"include_usage":true,"include_usage":false}}"#,
            r#"{"model":"m","stream":true,"stream_options":{"include_usage":true,"Include_Usage":false}}"#,
            r#"{"model":"m","stream":true,"stream_options":{"INCLUDE_USAGE":false}}"#,
        ] {
            assert!(rewrite(body).is_err(), "{body}");
        }
    }
}
