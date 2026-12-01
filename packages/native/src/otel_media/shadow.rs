//! Verify stored inputs that differ only by small inline media replacements.

use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::value::RawValue;

use super::payload::{MediaEncoding, MediaSource};
use super::rules::{may_contain_media_candidate, MIN_EARLY_MEDIA_BYTES};
use super::scanner::{find_data_uri_candidates, media_identity_from_encoded};
use super::structural_walk::{self, Candidate};

const SMALL_INLINE_MEDIA: &str = "small_inline_media";

#[derive(Deserialize)]
struct StoredInput<'a> {
    #[serde(borrow, default)]
    messages: Option<Vec<&'a RawValue>>,
}

/// Return the rule that explains a stored-input mismatch, if any.
pub(crate) fn input_mismatch_rule(ts: &str, rust: &str) -> Option<&'static str> {
    if ts == rust || !may_contain_media_candidate(ts.as_bytes()) {
        return None;
    }
    if !ts.trim_start().starts_with('{') {
        return None;
    }
    let root = serde_json::from_str::<StoredInput<'_>>(ts).ok()?;
    let mut cursor = 0;
    let mut remaining = rust;
    for message in root.messages? {
        let raw = message.get();
        if !raw.starts_with('{') || !may_contain_media_candidate(raw.as_bytes()) {
            continue;
        }
        for (token, direct_content) in message_media_strings(raw)? {
            let Some(replacement) = predicted_token(token, direct_content) else {
                continue;
            };
            // Consume both inputs in lockstep. Every byte between edits and after
            // the final edit must agree, including fields outside the messages.
            let start = (token.as_ptr() as usize).checked_sub(ts.as_ptr() as usize)?;
            remaining = remaining
                .strip_prefix(ts.get(cursor..start)?)?
                .strip_prefix(&replacement)?;
            cursor = start + token.len();
        }
    }
    (cursor > 0 && ts.get(cursor..)? == remaining).then_some(SMALL_INLINE_MEDIA)
}

fn message_media_strings(message: &str) -> Option<Vec<(&str, bool)>> {
    let fields: IndexMap<String, &RawValue> = serde_json::from_str(message).ok()?;
    let mut tokens = Vec::new();
    for (key, field) in fields {
        let field = field.get();
        if !may_contain_media_candidate(field.as_bytes()) {
            continue;
        }
        if key == "content" && field.starts_with('"') {
            tokens.push((field, true));
        } else if field.starts_with('[') {
            for candidate in
                structural_walk::scan(field.as_bytes(), false, 0, &mut Default::default()).ok()?
            {
                let range = match candidate {
                    Candidate::String(range) | Candidate::Text(range) => range,
                    Candidate::Structured { token_range, .. } => token_range,
                };
                tokens.push((field.get(range)?, false));
            }
        }
    }
    Some(tokens)
}

fn predicted_token(token: &str, direct_content: bool) -> Option<String> {
    let decoded: String = serde_json::from_str(token).ok()?;
    let predicted = predicted_content(&decoded, direct_content)?;
    // Re-encoding must preserve the original spelling outside the replaced URIs.
    if serde_json::to_string(&decoded).ok()? != token {
        return None;
    }
    serde_json::to_string(&predicted).ok()
}

fn predicted_content(decoded: &str, direct_content: bool) -> Option<String> {
    let mut predicted = String::with_capacity(decoded.len());
    let mut cursor = 0;
    for (range, content_type) in find_data_uri_candidates(decoded) {
        let eligible_boundary = match decoded.as_bytes().get(range.end) {
            Some(b'\n') => direct_content && !is_wrapped_base64(decoded, range.end),
            Some(b'"') | None => true, // A quote within the text or the JSON string's closing quote.
            _ => false,
        };
        if range.len() >= MIN_EARLY_MEDIA_BYTES || !eligible_boundary {
            continue;
        }
        let Some((reference, _)) = media_identity_from_encoded(
            decoded.as_bytes().get(range.clone())?,
            content_type,
            MediaSource::Base64DataUri,
            MediaEncoding::Base64DataUri,
        ) else {
            continue;
        };
        predicted.push_str(decoded.get(cursor..range.start)?);
        predicted.push_str(&reference);
        cursor = range.end;
    }
    if cursor == 0 {
        return None;
    }
    predicted.push_str(decoded.get(cursor..)?);
    Some(predicted)
}

fn is_wrapped_base64(value: &str, uri_end: usize) -> bool {
    let next_line = value[uri_end..].trim_ascii_start().as_bytes();
    if !value[..uri_end].ends_with('=') {
        // With no terminal padding, even a short final line can supply more media bytes.
        return next_line
            .first()
            .is_some_and(|&byte| super::encoding::is_base64_character(byte));
    }
    // A long base64-looking line stays ambiguous even after terminal padding.
    next_line.first_chunk::<20>().is_some_and(|prefix| {
        prefix
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
    })
}

#[cfg(test)]
mod tests {
    use super::{input_mismatch_rule, SMALL_INLINE_MEDIA};

    #[test]
    fn accepts_repeated_sub_kib_media_before_message_newlines_only_when_exact() {
        let ts = r#"{"messages":[{"content":"hello"},{"content":"see data:image/png;base64,Kio=\ncaption see data:image/png;base64,Kio=\ncaption"}]}"#;
        let rust = r#"{"messages":[{"content":"hello"},{"content":"see @@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=base64_data_uri@@@\ncaption see @@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=base64_data_uri@@@\ncaption"}]}"#;

        assert_eq!(input_mismatch_rule(ts, rust), Some(SMALL_INLINE_MEDIA));
        assert_eq!(input_mismatch_rule(ts, ts), None);
        assert_eq!(
            input_mismatch_rule(ts, &rust.replace("hello", "changed")),
            None
        );
    }

    #[test]
    fn verifies_quoted_media_across_message_fields_against_the_entire_row() {
        let uri = "data:image/png;base64,Kip="; // Same two bytes as canonical Kio=.
        let reference =
            "@@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=base64_data_uri@@@";
        let ts = serde_json::json!({"messages":[
            {"content": format!("image=\"{uri}\"")},
            {"attachments":[{"items":[uri]}]}
        ]})
        .to_string();
        let rust = ts.replace(uri, reference);

        assert_eq!(input_mismatch_rule(&ts, &rust), Some(SMALL_INLINE_MEDIA));
        assert_eq!(
            input_mismatch_rule(&ts.replace("Kip=", "Kio="), &rust),
            Some(SMALL_INLINE_MEDIA)
        );
        assert_eq!(
            input_mismatch_rule(&ts, &rust.replace("items", "parts")),
            None
        );
        assert_eq!(
            input_mismatch_rule(&ts, &rust.replacen("id=mD", "id=xx", 1)),
            None
        );
    }

    #[test]
    fn does_not_explain_short_wrapped_base64_as_a_truncated_reference() {
        let ts = r#"{"messages":[{"content":"see data:image/png;base64,QUJD\nREVG"}]}"#;
        let rust = r#"{"messages":[{"content":"see @@@langfuseMedia:type=image/png|id=tdQEXD9Gb6kf4sxqvnkjKh|source=base64_data_uri@@@\nREVG"}]}"#;

        for tail in ["REVG", "RA==", "RA", "  RA=="] {
            assert_eq!(
                input_mismatch_rule(&ts.replace("REVG", tail), &rust.replace("REVG", tail)),
                None,
                "{tail}"
            );
        }
    }
}
