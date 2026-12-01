//! Explain the one known TypeScript/Rust stored-input mismatch.

use serde::Deserialize;
use serde_json::value::RawValue;

use super::payload::{MediaEncoding, MediaSource};
use super::rules::{may_contain_media_candidate, MIN_EARLY_MEDIA_BYTES};
use super::scanner::{find_data_uri_candidates, media_identity_from_encoded};

const INLINE_MEDIA_BEFORE_NEWLINE: &str = "inline_media_before_newline";

#[derive(Deserialize)]
struct StoredInput<'a> {
    #[serde(borrow, default)]
    messages: Option<Vec<&'a RawValue>>,
}

#[derive(Deserialize)]
struct Message<'a> {
    #[serde(borrow, default)]
    content: Option<&'a RawValue>,
}

/// Return the rule that explains a stored-input mismatch, if any.
pub(crate) fn input_mismatch_rule(ts: &str, rust: &str) -> Option<&'static str> {
    if ts == rust || !may_contain_media_candidate(ts.as_bytes()) {
        return None;
    }
    let expected = expected_inline_media_input(ts)?;
    (expected == rust).then_some(INLINE_MEDIA_BEFORE_NEWLINE)
}

fn expected_inline_media_input(ts: &str) -> Option<String> {
    if !ts.trim_start().starts_with('{') {
        return None;
    }
    let root = serde_json::from_str::<StoredInput<'_>>(ts).ok()?;
    let mut expected = String::with_capacity(ts.len());
    let mut cursor = 0;
    let mut changed = false;

    for raw_message in root.messages? {
        if !raw_message.get().trim_start().starts_with('{') {
            continue;
        }
        let Ok(message) = serde_json::from_str::<Message<'_>>(raw_message.get()) else {
            continue;
        };
        let Some(raw_content) = message.content else {
            continue;
        };
        let Ok(decoded) = serde_json::from_str::<String>(raw_content.get()) else {
            continue;
        };
        let Some(predicted) = predicted_content(&decoded) else {
            continue;
        };
        let canonical = serde_json::to_string(&decoded).ok()?;
        if canonical != raw_content.get() {
            continue;
        }
        let replacement = serde_json::to_string(&predicted).ok()?;
        let start = raw_offset(ts, raw_content)?;
        expected.push_str(ts.get(cursor..start)?);
        expected.push_str(&replacement);
        cursor = start + raw_content.get().len();
        changed = true;
    }
    if !changed {
        return None;
    }
    expected.push_str(ts.get(cursor..)?);
    Some(expected)
}

fn predicted_content(decoded: &str) -> Option<String> {
    let mut predicted = String::with_capacity(decoded.len());
    let mut cursor = 0;
    for (range, content_type) in find_data_uri_candidates(decoded) {
        if range.len() >= MIN_EARLY_MEDIA_BYTES
            || decoded.as_bytes().get(range.end) != Some(&b'\n')
            || is_wrapped_base64(decoded, range.end)
        {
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

fn raw_offset(input: &str, raw: &RawValue) -> Option<usize> {
    let start = (raw.get().as_ptr() as usize).checked_sub(input.as_ptr() as usize)?;
    input
        .get(start..start.checked_add(raw.get().len())?)
        .map(|_| start)
}

#[cfg(test)]
mod tests {
    use super::{input_mismatch_rule, INLINE_MEDIA_BEFORE_NEWLINE};

    #[test]
    fn accepts_repeated_sub_kib_media_before_message_newlines_only_when_exact() {
        let ts = r#"{"messages":[{"content":"hello"},{"content":"see data:image/png;base64,Kio=\ncaption see data:image/png;base64,Kio=\ncaption"}]}"#;
        let rust = r#"{"messages":[{"content":"hello"},{"content":"see @@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=base64_data_uri@@@\ncaption see @@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=base64_data_uri@@@\ncaption"}]}"#;

        assert_eq!(
            input_mismatch_rule(ts, rust),
            Some(INLINE_MEDIA_BEFORE_NEWLINE)
        );
        assert_eq!(input_mismatch_rule(ts, ts), None);
        assert_eq!(
            input_mismatch_rule(ts, &rust.replace("hello", "changed")),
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
