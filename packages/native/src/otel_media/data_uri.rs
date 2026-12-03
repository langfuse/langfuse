//! Recognize base64 Data URI spans inside decoded strings.

use std::ops::Range;

use super::encoding::{
    base64_unpadded_prefix_len, has_data_uri_boundary, is_base64_character, is_data_uri_terminator,
    is_valid_content_type, is_valid_data_uri_parameters,
};
use super::rules::{
    find_data_uri_prefix, is_supported_content_type, BASE64_MARKER, DATA_URI_PREFIX,
};

pub(super) struct ParsedDataUri<'a> {
    pub(super) start: usize,
    pub(super) end: usize,
    pub(super) valid: Option<&'a str>,
}

pub(super) fn parse_data_uri(value: &str, mut start: usize) -> Option<ParsedDataUri<'_>> {
    let bytes = value.as_bytes();
    let mut header_cursor = start + DATA_URI_PREFIX.len();
    let marker_start = loop {
        let Some(&byte) = bytes.get(header_cursor) else {
            return Some(ParsedDataUri {
                start,
                end: bytes.len(),
                valid: None,
            });
        };
        if byte == b',' {
            return Some(ParsedDataUri {
                start,
                end: header_cursor + 1,
                valid: None,
            });
        }
        if byte == b'd' && bytes[header_cursor..].starts_with(DATA_URI_PREFIX.as_bytes()) {
            if has_data_uri_boundary(value, header_cursor) {
                start = header_cursor;
            }
            header_cursor += DATA_URI_PREFIX.len();
            continue;
        }
        if byte == b';' && bytes[header_cursor..].starts_with(BASE64_MARKER.as_bytes()) {
            break header_cursor;
        }
        header_cursor += 1;
    };
    let after_prefix = start + DATA_URI_PREFIX.len();
    let content_type_end = bytes
        .get(after_prefix..marker_start)?
        .iter()
        .position(|byte| *byte == b';')
        .map(|offset| after_prefix + offset)
        .unwrap_or(marker_start);
    let content_type = value.get(after_prefix..content_type_end)?;
    let parameters = value.get(content_type_end..marker_start)?;
    if !is_valid_content_type(content_type)
        || !is_valid_data_uri_parameters(parameters)
        || !is_supported_content_type(content_type)
    {
        return Some(ParsedDataUri {
            start,
            end: marker_start + BASE64_MARKER.len(),
            valid: None,
        });
    }
    let data_start = marker_start + BASE64_MARKER.len();
    let mut end = data_start + base64_unpadded_prefix_len(&bytes[data_start..]);
    let mut padding = 0;
    let mut valid = true;
    while end < value.len() && is_base64_character(value.as_bytes()[end]) {
        match value.as_bytes()[end] {
            b'=' => {
                padding += 1;
                if padding > 2 {
                    valid = false;
                }
            }
            _ if padding > 0 => valid = false,
            _ => {}
        }
        end += 1;
    }
    if end < value.len() && !is_data_uri_terminator(value.as_bytes()[end]) {
        valid = false;
    }
    let encoded = &value[data_start..end];
    let valid = (valid && !encoded.is_empty() && encoded.len() % 4 != 1).then_some(content_type);
    Some(ParsedDataUri { start, end, valid })
}

pub(super) fn find_data_uri_candidates(value: &str) -> Vec<(Range<usize>, &str)> {
    let mut candidates = Vec::new();
    let mut cursor = 0;
    while let Some(relative) = find_data_uri_prefix(&value[cursor..]) {
        let start = cursor + relative;
        if !has_data_uri_boundary(value, start) {
            cursor = start + DATA_URI_PREFIX.len();
            continue;
        }
        let Some(candidate) = parse_data_uri(value, start) else {
            cursor = start + DATA_URI_PREFIX.len();
            continue;
        };
        if let Some(content_type) = candidate.valid {
            if !wraps_onto_next_line(&value.as_bytes()[candidate.end..]) {
                candidates.push((candidate.start..candidate.end, content_type));
            }
        }
        cursor = candidate.end.max(start + DATA_URI_PREFIX.len());
    }
    candidates
}

/// Whether a Data URI whose line ends right after it has certainly ended there.
/// Base64 can wrap across lines, so `after` may hold more of the same attachment.
/// Spaces and tabs may trail the URI before the line break.
pub(super) fn ends_before(uri: &str, after: &str) -> bool {
    let after = after.trim_start_matches([' ', '\t']).as_bytes();
    !matches!(after.first(), Some(b'\n' | b'\r'))
        || !line_continues_base64(uri, after.trim_ascii_start())
}

/// Whether `next_line` can continue the base64 of `uri`, which ended at a line break.
pub(super) fn line_continues_base64(uri: &str, next_line: &[u8]) -> bool {
    if !uri.ends_with('=') {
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

/// Whether the payload of `uri` is long enough to be an image. A few bytes labelled
/// as an image are a placeholder or an example; other types can be that short.
pub(super) fn can_hold_file(content_type: &str, uri: &str) -> bool {
    const SMALLEST_IMAGE_BYTES: usize = 16;
    !content_type.starts_with("image/")
        || uri.split_once(BASE64_MARKER).is_some_and(|(_, payload)| {
            payload.trim_end_matches('=').len() * 3 / 4 >= SMALLEST_IMAGE_BYTES
        })
}

/// Whether the base64 of a Data URI wraps onto the next line, given the text `after`
/// it: the URI's line ends there, and the next line starts with a long base64 run or
/// a shorter one that ends in padding. Such a URI is one line of a larger attachment.
/// A line break counts whether it is a character or still written as a JSON escape.
pub(super) fn wraps_onto_next_line(after: &[u8]) -> bool {
    const LONG_RUN: usize = 20;
    let line_end = after
        .iter()
        .position(|byte| !matches!(byte, b' ' | b'\t'))
        .unwrap_or(after.len());
    let after = &after[line_end..];
    if !matches!(after.first(), Some(b'\n' | b'\r'))
        && !matches!(escaped_whitespace(after), Some((b'n' | b'r', _)))
    {
        return false;
    }
    let mut next_line = after;
    loop {
        next_line = next_line.trim_ascii_start();
        match escaped_whitespace(next_line) {
            Some((_, length)) => next_line = &next_line[length..],
            None => break,
        }
    }
    let run = next_line
        .iter()
        .take(LONG_RUN)
        .take_while(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
        .count();
    run == LONG_RUN || (run > 0 && next_line.get(run) == Some(&b'='))
}

/// The letter and length of a JSON whitespace escape (`\n`, `\r` or `\t`) that starts
/// `text`. Each layer of JSON held in a string adds backslashes before the letter.
fn escaped_whitespace(text: &[u8]) -> Option<(u8, usize)> {
    let backslashes = text.iter().take_while(|&&byte| byte == b'\\').count();
    match text.get(backslashes) {
        Some(&letter @ (b'n' | b'r' | b't')) if backslashes > 0 => Some((letter, backslashes + 1)),
        _ => None,
    }
}
