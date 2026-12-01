//! Explain stored-input differences caused by media extraction.

use indexmap::IndexMap;
use jiter::Jiter;
use serde::Deserialize;
use serde_json::value::RawValue;

use super::json::validate_json;
use super::payload::{MediaEncoding, MediaSource};
use super::rules::{
    find_media_reference_prefix, is_media_reference, may_contain_media_candidate,
    MIN_EARLY_MEDIA_BYTES,
};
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
    if ts == rust {
        return None;
    }
    media_json_formatting(ts, rust).or_else(|| small_inline_media(ts, rust))
}

// A changed structured media body makes TS parse and stringify its containing document.
// Compare the serialized tokens in order so duplicate keys and number spellings survive.
fn media_json_formatting(ts: &str, rust: &str) -> Option<&'static str> {
    if !ts.trim_ascii_start().starts_with(['{', '[']) || find_media_reference_prefix(ts).is_none() {
        return None;
    }
    validate_json(ts).ok()?;
    validate_json(rust).ok()?;
    let (mut left, mut right) = (ts.as_bytes(), rust.as_bytes());
    let mut has_attachment = false;
    loop {
        left = left.trim_ascii_start();
        right = right.trim_ascii_start();
        match (left.split_first(), right.split_first()) {
            (None, None) => return has_attachment.then_some("media_json_formatting"),
            (Some((b'"', _)), Some((b'"', _))) => {
                let (mut a, mut b) = (Jiter::new(left), Jiter::new(right));
                let value = a.next_str().ok()?;
                if value != b.next_str().ok()? {
                    return None;
                }
                let attachment = !has_attachment
                    && is_media_reference(value)
                    && (value.ends_with("|source=bytes@@@")
                        || value.ends_with("|source=base64_data_uri@@@"));
                left = &left[a.current_index()..];
                right = &right[b.current_index()..];
                has_attachment |= attachment && !left.trim_ascii_start().starts_with(b":");
            }
            (Some((a, rest_a)), Some((b, rest_b))) if a == b => {
                left = rest_a;
                right = rest_b;
            }
            _ => return None,
        }
    }
}

fn small_inline_media(ts: &str, rust: &str) -> Option<&'static str> {
    if !may_contain_media_candidate(ts.as_bytes()) {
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
    fn explains_media_json_layout_and_escapes_only() {
        let ts = r#"{"text":"✅/🛑/⚠️/❓","media":"@@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=bytes@@@","n":1}"#;
        let rust = r#"{ "text": "\u2705/\ud83d\uded1/\u26a0\ufe0f/\u2753", "media": "@@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=bytes@@@", "n": 1 }"#;

        assert_eq!(input_mismatch_rule(ts, rust), Some("media_json_formatting"));
        assert_eq!(
            input_mismatch_rule(&ts.replace(":1}", ":10}"), &rust.replace("1 }", "1 0 }")),
            None
        );
        for changed in [
            rust.replace(r"\ufe0f", ""),
            rust.replace(r"\u2705", r"\\u2705"),
            rust.replace("id=mD", "id=xx"),
            rust.replace("1 }", "1.0 }"),
            rust.replace(r#""n": 1"#, r#""n": 0, "n": 1"#),
            rust.replace(r#""text":"#, r#""n": 1, "text":"#)
                .replace(r#", "n": 1 }"#, " }"),
            rust.replace("1 }", "1, }"),
        ] {
            assert_eq!(input_mismatch_rule(ts, &changed), None);
        }
        assert_eq!(
            input_mismatch_rule(r#"{"text":"✅"}"#, r#"{ "text": "\u2705" }"#),
            None
        );
    }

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
