//! Explain differences in a stored input or output caused by media extraction.

use jiter::Jiter;

use super::data_uri::find_data_uri_candidates;
use super::encoding::{hex_digit, is_base64_character};
use super::json::validate_json;
use super::payload::{MediaEncoding, MediaSource};
use super::rules::{find_media_reference_prefix, is_media_reference};
use super::scanner::media_identity_from_encoded;

const INLINE_MEDIA: &str = "inline_media";

/// Return the rule that explains why a stored input or output differs, if any.
pub(crate) fn mismatch_rule(ts: &str, rust: &str) -> Option<&'static str> {
    if ts == rust {
        return None;
    }
    media_json_formatting(ts, rust).or_else(|| inline_media(ts, rust))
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

// TypeScript scans a stored string as written, while Rust also decodes JSON held in
// strings. Rust therefore replaces URIs that only end at an escaped quote or newline.
// Wherever the two values diverge, TypeScript must hold a data URI and Rust the reference
// derived from its bytes. Every other byte must agree.
fn inline_media(ts: &str, rust: &str) -> Option<&'static str> {
    let (ts, mut rust) = (ts.as_bytes(), rust.as_bytes());
    let mut at = 0;
    loop {
        let same = ts[at..]
            .iter()
            .zip(rust)
            .take_while(|(a, b)| a == b)
            .count();
        (at, rust) = (at + same, &rust[same..]);
        if at == ts.len() && rust.is_empty() {
            return Some(INLINE_MEDIA);
        }
        let (uri, reference) = inline_data_uri(&ts[at..])?;
        rust = rust.strip_prefix(reference.as_bytes())?;
        if !starts_media(&ts[..at]) || !ends_media(uri, &ts[at + uri.len()..]) {
            return None;
        }
        at += uri.len();
    }
}

/// The data URI that starts `text`, up to its last base64 character, with its reference.
fn inline_data_uri(text: &[u8]) -> Option<(&str, String)> {
    // The header ends at its first comma.
    let body = text.iter().position(|&byte| byte == b',')? + 1;
    let encoded = text[body..]
        .iter()
        .take_while(|&&byte| is_base64_character(byte))
        .count();
    let uri = std::str::from_utf8(&text[..body + encoded]).ok()?;
    // The production scanner must accept the span as one complete URI.
    let candidates = find_data_uri_candidates(uri);
    let [(range, content_type)] = candidates.as_slice() else {
        return None;
    };
    if *range != (0..uri.len()) {
        return None;
    }
    let (reference, _) = media_identity_from_encoded(
        uri.as_bytes(),
        content_type,
        MediaSource::Base64DataUri,
        MediaEncoding::Base64DataUri,
    )?;
    Some((uri, reference))
}

/// Whether a data URI can start after `before`: not inside a longer word, as in production.
fn starts_media(before: &[u8]) -> bool {
    let byte = match before {
        // Literal backslashes before the decoded delimiter do not separate it from the URI.
        [.., b'\\', b'u', b'0', b'0', hi, lo] => hex_byte(*hi, *lo).unwrap_or(*lo),
        // An escaped line break or tab, as written.
        [.., b'\\', b'n' | b'r' | b't'] | [] => return true,
        [.., byte] => *byte,
    };
    !(byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn hex_byte(hi: u8, lo: u8) -> Option<u8> {
    Some(hex_digit(hi)? << 4 | hex_digit(lo)?)
}

/// Whether the media certainly ends where `uri` does, given the text after it.
/// Escapes are read as written. JSON held in a string doubles the backslashes of
/// each level: a quote takes 1, 3 or 7 of them and a line break 1, 2 or 4.
fn ends_media(uri: &str, after: &[u8]) -> bool {
    let escapes = after.iter().take_while(|&&byte| byte == b'\\').count();
    match &after[escapes..] {
        [] => escapes == 0,
        [b'"', ..] => (escapes + 1).is_power_of_two(),
        // A closing delimiter must touch the URI. Extra literal backslashes can interrupt it.
        [b'u', b'0', b'0', hi, lo, ..] if escapes.is_power_of_two() => {
            matches!(
                hex_byte(*hi, *lo),
                Some(b'"' | b'\'' | b')' | b']' | b'}' | b'>')
            )
        }
        // A line break can also wrap one attachment across lines.
        [b'\n' | b'\r', tail @ ..] if escapes == 0 => !continues_base64(uri, tail),
        [b'n' | b'r', tail @ ..] if escapes.is_power_of_two() => !continues_base64(uri, tail),
        _ => false,
    }
}

fn continues_base64(uri: &str, after_line_break: &[u8]) -> bool {
    let next_line = skip_whitespace(after_line_break);
    // An escape other than a quote can spell a base64 character, such as `\\/`.
    let escapes = next_line.iter().take_while(|&&byte| byte == b'\\').count();
    if escapes > 0 && next_line.get(escapes) != Some(&b'"') {
        return true;
    }
    if !uri.ends_with('=') {
        if next_line.starts_with(b"=") {
            // Padding can finish a partial base64 group. After a full group it belongs to the surrounding text.
            return !uri
                .split_once(',')
                .is_some_and(|(_, body)| body.len().is_multiple_of(4));
        }
        // With no terminal padding, even a short final line can supply more media bytes.
        return next_line
            .first()
            .is_some_and(|&byte| is_base64_character(byte));
    }
    // A long base64-looking line stays ambiguous even after terminal padding.
    next_line.first_chunk::<20>().is_some_and(|prefix| {
        prefix
            .iter()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
    })
}

/// Skip whitespace, written literally or as a JSON escape.
fn skip_whitespace(mut text: &[u8]) -> &[u8] {
    loop {
        let literal = text.trim_ascii_start();
        let escapes = literal.iter().take_while(|&&byte| byte == b'\\').count();
        match literal.get(escapes) {
            Some(b'n' | b'r' | b't') if escapes > 0 => text = &literal[escapes + 1..],
            _ => return literal,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{mismatch_rule, INLINE_MEDIA};

    #[test]
    fn explains_media_json_layout_and_escapes_only() {
        let ts = r#"{"text":"✅/🛑/⚠️/❓","media":"@@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=bytes@@@","n":1}"#;
        let rust = r#"{ "text": "\u2705/\ud83d\uded1/\u26a0\ufe0f/\u2753", "media": "@@@langfuseMedia:type=image/png|id=mDmHAz8OEXAR5THcM62bsV|source=bytes@@@", "n": 1 }"#;

        assert_eq!(mismatch_rule(ts, rust), Some("media_json_formatting"));
        assert_eq!(
            mismatch_rule(&ts.replace(":1}", ":10}"), &rust.replace("1 }", "1 0 }")),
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
            assert_eq!(mismatch_rule(ts, &changed), None);
        }
        assert_eq!(
            mismatch_rule(r#"{"text":"✅"}"#, r#"{ "text": "\u2705" }"#),
            None
        );
    }

    #[test]
    fn accepts_repeated_media_before_newlines_only_when_exact() {
        let ts = r#"{"messages":[{"content":"hello"},{"content":"see data:image/png;base64,KioqKioqKioqKioqKioqKg==\ncaption see data:image/png;base64,KioqKioqKioqKioqKioqKg==\ncaption"}]}"#;
        let rust = r#"{"messages":[{"content":"hello"},{"content":"see @@@langfuseMedia:type=image/png|id=vfi-Mj_Z8oLZbO3u4ycsiY|source=base64_data_uri@@@\ncaption see @@@langfuseMedia:type=image/png|id=vfi-Mj_Z8oLZbO3u4ycsiY|source=base64_data_uri@@@\ncaption"}]}"#;

        assert_eq!(mismatch_rule(ts, rust), Some(INLINE_MEDIA));
        assert_eq!(mismatch_rule(ts, ts), None);
        assert_eq!(mismatch_rule(ts, &rust.replace("hello", "changed")), None);
    }

    #[test]
    fn verifies_quoted_media_across_message_fields_against_the_entire_row() {
        let uri = "data:image/png;base64,KioqKioqKioqKioqKioqKh=="; // Same bytes as the canonical Kg==.
        let reference =
            "@@@langfuseMedia:type=image/png|id=vfi-Mj_Z8oLZbO3u4ycsiY|source=base64_data_uri@@@";
        let ts = serde_json::json!({"messages":[
            {"content": format!("image=\"{uri}\"")},
            {"attachments":[{"items":[uri]}]}
        ]})
        .to_string();
        let rust = ts.replace(uri, reference);

        assert_eq!(mismatch_rule(&ts, &rust), Some(INLINE_MEDIA));
        assert_eq!(
            mismatch_rule(&ts.replace("Kh==", "Kg=="), &rust),
            Some(INLINE_MEDIA)
        );
        assert_eq!(mismatch_rule(&ts, &rust.replace("items", "parts")), None);
        assert_eq!(
            mismatch_rule(&ts, &rust.replacen("id=vf", "id=xx", 1)),
            None
        );
    }

    #[test]
    fn distinguishes_a_separator_from_wrapped_base64_padding() {
        let compare = |body: &str, id: &str, next_line: &str| {
            let ts = format!(
                r#"{{"text":"data:application/json;charset=utf-8;base64,{body}\n{next_line}"}}"#
            );
            let rust = format!(
                r#"{{"text":"@@@langfuseMedia:type=application/json|id={id}|source=base64_data_uri@@@\n{next_line}"}}"#
            );
            mismatch_rule(&ts, &rust)
        };
        assert_eq!(
            compare("YWJj", "ungWv48Bz-pBQUDeXa4iI7", "==="),
            Some(INLINE_MEDIA)
        );
        assert_eq!(compare("YWI", "-44g_C5MPySMYMOb1lLzwT", "="), None);
    }

    #[test]
    fn does_not_explain_short_wrapped_base64_as_a_truncated_reference() {
        let ts = r#"{"messages":[{"content":"see data:image/png;base64,QUJDQUJDQUJDQUJDQUJDQUJD\nREVG"}]}"#;
        let rust = r#"{"messages":[{"content":"see @@@langfuseMedia:type=image/png|id=3Vx8O2ngn37jSc5VK1QH_l|source=base64_data_uri@@@\nREVG"}]}"#;

        for tail in [
            "REVG",
            "RA==",
            "RA",
            "  RA==",
            r"\/EVG",
            r"\u0052EVG",
            r"\fREVG",
        ] {
            assert_eq!(
                mismatch_rule(&ts.replace("REVG", tail), &rust.replace("REVG", tail)),
                None,
                "{tail}"
            );
        }
    }

    #[test]
    fn explains_inline_media_in_any_shape_only_when_the_reference_derives_from_it() {
        let uri = "data:image/png;base64,KioqKioqKioqKioqKioqKg==";
        let reference =
            "@@@langfuseMedia:type=image/png|id=vfi-Mj_Z8oLZbO3u4ycsiY|source=base64_data_uri@@@";
        let arguments = serde_json::json!({"image": uri, "note": "x"}).to_string();
        let apostrophes = format!(r#"{{"text":"\u0027{uri}\u0027"}}"#);
        let prefixed_apostrophe = format!(r#"{{"text":"\\\u0027{uri}"}}"#);
        for ts in [
            // A root array, with the URI in quoted text.
            serde_json::json!([{"role": "tool", "content": [{"text": format!("image=\"{uri}\"")}]}])
                .to_string(),
            // Tool-call arguments: a document in a string, one and two layers deep.
            serde_json::json!({"tool_calls": [{"function": {"arguments": arguments}}]}).to_string(),
            serde_json::json!([{"args": serde_json::json!({"inner": arguments}).to_string()}])
                .to_string(),
            serde_json::json!({"arguments": apostrophes}).to_string(),
            apostrophes,
            serde_json::json!({"arguments": prefixed_apostrophe}).to_string(),
            prefixed_apostrophe,
            format!(r#"["\u0022{uri}\u0022","\u003c{uri}\u003E"]"#),
            // A string output stored with its JSON quotes.
            serde_json::json!(format!("first line\n{uri}")).to_string(),
            serde_json::json!(format!("see \"{uri}\" above")).to_string(),
        ] {
            let rust = ts.replace(uri, reference);
            assert_eq!(mismatch_rule(&ts, &rust), Some(INLINE_MEDIA), "{ts}");
            for changed in [
                rust.replace("id=vf", "id=xx"),
                rust.replace("type=image/png", "type=image/jpeg"),
                rust.replace(reference, &format!("{reference} ")),
                format!("{rust} "),
            ] {
                assert_eq!(mismatch_rule(&ts, &changed), None, "{changed}");
            }
            // Rust referenced only the first half of the media body.
            let truncated = ts.replace(
                uri,
                "@@@langfuseMedia:type=image/png|id=3Vx8O2ngn37jSc5VK1QH_l|source=base64_data_uri@@@REVG",
            );
            let whole = ts.replace(uri, "data:image/png;base64,QUJDQUJDQUJDQUJDQUJDQUJDREVG");
            assert_eq!(mismatch_rule(&whole, &truncated), None, "{truncated}");
        }
    }

    #[test]
    fn explains_one_replaced_uri_only_at_a_media_boundary() {
        let replaced = "data:image/png;base64,KioqKioqKioqKioqKioqKg==";
        let kept = "data:image/png;base64,QUJDQUJDQUJDQUJDQUJDQUJD";
        let ts =
            serde_json::json!([{"text": format!("a \"{replaced}\" b \"{kept}\"")}]).to_string();
        let reference =
            "@@@langfuseMedia:type=image/png|id=vfi-Mj_Z8oLZbO3u4ycsiY|source=base64_data_uri@@@";

        assert_eq!(
            mismatch_rule(&ts, &ts.replace(replaced, reference)),
            Some(INLINE_MEDIA)
        );
        // A header of any length the ingestion parser accepts.
        let long = format!(
            "data:image/png;name={};base64,KioqKioqKioqKioqKioqKg==",
            "a".repeat(600)
        );
        let (_, long_reference) = super::inline_data_uri(long.as_bytes()).expect("a data URI");
        assert_eq!(
            mismatch_rule(
                &format!(r#"["{long}"]"#),
                &format!(r#"["{long_reference}"]"#)
            ),
            Some(INLINE_MEDIA)
        );
        // Production replaces neither a URI inside a longer word nor one that text follows.
        for ts in [
            format!(r#"["x{replaced}"]"#),
            format!(r#"["{replaced}tail"]"#),
            format!(r#"["{replaced} tail"]"#),
            format!(r#"["\u0041{replaced}"]"#),
            format!(r#"["{replaced}\u002f"]"#),
            format!(r#"["{replaced}\u002e.."]"#),
            format!(r#"["{replaced}\u000aREVG"]"#),
            format!(r#"["{replaced}\\\u0027"]"#),
            format!(r#"["{replaced}\\""]"#),
        ] {
            assert_eq!(
                mismatch_rule(&ts, &ts.replace(replaced, reference)),
                None,
                "{ts}"
            );
        }
        // The second URI holds other bytes, so the first one's reference does not stand for it.
        assert_eq!(
            mismatch_rule(
                &ts,
                &ts.replace(replaced, reference).replace(kept, reference)
            ),
            None
        );
    }
}
