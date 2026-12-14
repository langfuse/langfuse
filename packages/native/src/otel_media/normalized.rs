//! Scan normalized Rust `Value`s and replace recognized media with temporary references.
//!
//! This handles provider objects assembled from OTLP attributes and embedded JSON strings.
//! `MediaReferenceCollector` maps references in input, output, and metadata to media-record
//! indices for upload requests.

use std::collections::HashMap;

use crate::otel::value::{JsString, Object, Value};

use super::encoding::{is_python_bytes_literal, is_valid_base64_syntax};
use super::normalized_shapes::{structured_target, StructuredTarget};
use super::payload::{
    EarlyMediaError, ExtractedMedia, MediaEncoding, MediaOccurrenceIds, MediaPayloadKind,
    MediaSource,
};
use super::rules::{
    contains_unicode_escape, find_data_uri_prefix, is_media_reference, is_supported_content_type,
    may_be_serialized_json, may_contain_serialized_media, DATA_URI_PREFIX,
};
use super::scanner::{find_data_uri_candidates, parse_data_uri};
use super::source_text::for_each_media_reference;
use super::{extract_media_at_depth, MAX_EMBEDDED_JSON_DEPTH, MAX_LEGACY_MEDIA_DEPTH};

/// Map temporary references found in values to indices in the media list supplied to `new`.
pub struct MediaReferenceCollector {
    registry: HashMap<String, usize>,
    eligible: Vec<usize>,
}

impl MediaReferenceCollector {
    pub fn new<'a, I>(media: I) -> Self
    where
        I: IntoIterator<Item = &'a ExtractedMedia>,
    {
        let registry = media
            .into_iter()
            .enumerate()
            .map(|(index, entry)| (entry.reference(), index))
            .collect();
        Self {
            registry,
            eligible: Vec::new(),
        }
    }

    /// Return media-list indices in traversal order. Each call clears and reuses the result buffer.
    pub fn collect<'a, I>(&mut self, values: I) -> &[usize]
    where
        I: IntoIterator<Item = &'a Value>,
    {
        self.eligible.clear();
        for value in values {
            Self::visit(&self.registry, value, &mut self.eligible);
        }
        &self.eligible
    }

    fn visit(registry: &HashMap<String, usize>, value: &Value, eligible: &mut Vec<usize>) {
        match value {
            Value::String(text) => Self::collect_text(registry, text.as_str(), eligible),
            Value::Array(values) => {
                for value in values {
                    Self::visit(registry, value, eligible);
                }
            }
            Value::Object(object) => {
                for value in object.values() {
                    Self::visit(registry, value, eligible);
                }
            }
            _ => {}
        }
    }

    fn collect_text(registry: &HashMap<String, usize>, text: &str, eligible: &mut Vec<usize>) {
        for_each_media_reference(text, |reference| {
            if let Some(index) = registry.get(reference) {
                eligible.push(*index);
                true
            } else {
                false
            }
        });
    }
}

pub fn extract_normalized_media(
    value: &mut Value,
    registry: &mut Vec<ExtractedMedia>,
) -> Result<(), EarlyMediaError> {
    let mut extractor = NormalizedExtractor {
        registry,
        ids: MediaOccurrenceIds::default(),
        extract_embedded: extract_media_at_depth,
    };
    extractor.visit(value, 0, 0)
}

struct NormalizedExtractor<'a, F> {
    registry: &'a mut Vec<ExtractedMedia>,
    ids: MediaOccurrenceIds,
    extract_embedded: F,
}

impl<F> NormalizedExtractor<'_, F>
where
    F: FnMut(
        &[u8],
        usize,
        usize,
        &mut MediaOccurrenceIds,
    ) -> Result<Option<super::EarlyMediaResult>, EarlyMediaError>,
{
    fn visit(
        &mut self,
        value: &mut Value,
        structural_depth: usize,
        embedded_depth: usize,
    ) -> Result<(), EarlyMediaError> {
        if structural_depth >= MAX_LEGACY_MEDIA_DEPTH {
            return Ok(());
        }
        match value {
            Value::String(text) => self.visit_string(text, embedded_depth),
            Value::Array(values) => {
                for value in values {
                    self.visit(value, structural_depth + 1, embedded_depth)?;
                }
                Ok(())
            }
            Value::Object(object) => self.visit_object(object, structural_depth, embedded_depth),
            _ => Ok(()),
        }
    }

    fn visit_object(
        &mut self,
        object: &mut Object,
        structural_depth: usize,
        embedded_depth: usize,
    ) -> Result<(), EarlyMediaError> {
        // A recognized provider object supplies one media body. Return after processing it so
        // sibling fields remain untouched.
        if let Some(target) = structured_target(object) {
            match target {
                StructuredTarget::Direct {
                    property,
                    content_type,
                    kind,
                } => {
                    let content_type = content_type.to_owned();
                    if let Some(Value::String(text)) = object.get_mut(property) {
                        self.extract_provider_text(text, &content_type, kind)?;
                    }
                }
                StructuredTarget::Nested {
                    container,
                    property,
                    content_type,
                    kind,
                } => {
                    let content_type = content_type.to_owned();
                    if let Some(Value::Object(nested)) = object.get_mut(container) {
                        if let Some(Value::String(text)) = nested.get_mut(property) {
                            self.extract_provider_text(text, &content_type, kind)?;
                        }
                    }
                }
            }
            return Ok(());
        }

        for value in object.values_mut() {
            self.visit(value, structural_depth + 1, embedded_depth)?;
        }
        Ok(())
    }

    fn visit_string(
        &mut self,
        text: &mut JsString,
        embedded_depth: usize,
    ) -> Result<(), EarlyMediaError> {
        let checkpoint = self.registry.len();
        if let Err(error) = self.scan_string(text, embedded_depth) {
            // Keep this string and discard its pending uploads if extraction fails.
            // Other fields can still be processed without retrying the ingestion batch.
            self.registry.truncate(checkpoint);
            report_extraction_error(&error);
        }
        Ok(())
    }

    fn scan_string(
        &mut self,
        text: &mut JsString,
        embedded_depth: usize,
    ) -> Result<(), EarlyMediaError> {
        if is_media_reference(text.as_str()) {
            return Ok(());
        }

        // Match the TS detector's order: retain literal URI spelling before JSON
        // parsing can decode its escapes or hide it in a key/provider sibling.
        let mut replacement = self.extract_data_uris(text)?;
        let source = replacement.as_ref().unwrap_or(text);
        if may_be_serialized_json(source.as_str())
            && source.as_utf8().is_some()
            && embedded_depth < MAX_EMBEDDED_JSON_DEPTH
            && (find_data_uri_prefix(source.as_str()).is_some()
                || contains_unicode_escape(source.as_str())
                || may_contain_serialized_media(source.as_str()))
        {
            match (self.extract_embedded)(source.as_bytes(), embedded_depth + 1, 0, &mut self.ids) {
                Ok(Some(extracted)) => {
                    replacement = Some(extracted.compact_json.into());
                    self.registry.extend(extracted.media);
                }
                Ok(None) => {}
                Err(
                    EarlyMediaError::InvalidJson { .. } | EarlyMediaError::TrailingBytes { .. },
                ) => {
                    // Malformed JSON can still contain a usable URI in ordinary text.
                }
                Err(error) => return Err(error),
            }
        }
        if let Some(replacement) = replacement {
            *text = replacement;
        }
        Ok(())
    }

    fn extract_provider_text(
        &mut self,
        text: &mut JsString,
        content_type: &str,
        kind: MediaPayloadKind,
    ) -> Result<(), EarlyMediaError> {
        if text.as_utf8().is_none() {
            return Ok(());
        }

        let (content_type, kind, source, encoding) = if text.as_str().starts_with(DATA_URI_PREFIX) {
            let Some(candidate) = parse_data_uri(text.as_str(), 0) else {
                return Ok(());
            };
            let Some(uri_content_type) = candidate
                .valid
                .filter(|_| candidate.start == 0 && candidate.end == text.as_str().len())
            else {
                return Ok(());
            };
            (
                uri_content_type.to_owned(),
                MediaPayloadKind::DataUri,
                MediaSource::Base64DataUri,
                MediaEncoding::Base64DataUri,
            )
        } else {
            if !is_supported_content_type(content_type) {
                return Ok(());
            }
            let (encoding, valid) = provider_encoding(text.as_str());
            if !valid {
                return Ok(());
            }
            (content_type.to_owned(), kind, MediaSource::Bytes, encoding)
        };

        let media = ExtractedMedia::from_owned(
            text.as_bytes().to_vec(),
            &content_type,
            kind,
            source,
            encoding,
            &mut self.ids,
        );
        let media = match media {
            Ok(Some(media)) => media,
            Ok(None) => return Ok(()),
            Err(error) => {
                report_extraction_error(&error);
                return Ok(());
            }
        };
        *text = media.reference().into();
        self.registry.push(media);
        Ok(())
    }

    fn extract_data_uris(&mut self, text: &JsString) -> Result<Option<JsString>, EarlyMediaError> {
        let candidates = find_data_uri_candidates(text.as_str());
        if candidates.is_empty() {
            return Ok(None);
        }

        let mut replacements = Vec::with_capacity(candidates.len());
        for (range, content_type) in candidates {
            // Keep a Data URI containing a lone surrogate code unit inline; continue
            // scanning this string for other URIs.
            let Ok(encoded) = std::str::from_utf8(&text.as_bytes()[range.clone()]) else {
                continue;
            };
            let Some(media) = ExtractedMedia::from_owned(
                encoded.as_bytes().to_vec(),
                content_type,
                MediaPayloadKind::DataUri,
                MediaSource::Base64DataUri,
                MediaEncoding::Base64DataUri,
                &mut self.ids,
            )?
            else {
                continue;
            };
            let reference = media.reference();
            self.registry.push(media);
            replacements.push((range, reference));
        }

        if replacements.is_empty() {
            return Ok(None);
        }
        let mut output = JsString::with_capacity(text.len());
        let mut end = 0;
        for (range, replacement) in replacements {
            output.push_slice(text, end..range.start);
            output.push_str(&replacement);
            end = range.end;
        }
        output.push_slice(text, end..text.len());
        Ok(Some(output))
    }
}

fn report_extraction_error(error: &EarlyMediaError) {
    metrics::counter!("langfuse.native.otel_media.extraction_errors", "stage" => "normalized")
        .increment(1);
    tracing::warn!(%error, "media extraction failed; retaining original field text");
}

fn provider_encoding(value: &str) -> (MediaEncoding, bool) {
    if is_python_bytes_literal(value) {
        return (MediaEncoding::PythonBytesLiteral, true);
    }
    (
        MediaEncoding::Base64,
        is_valid_base64_syntax(value.as_bytes()),
    )
}

#[cfg(test)]
mod tests {
    use super::super::encoding::BASE64;
    use super::super::scanner::MIN_EARLY_MEDIA_BYTES;
    use super::*;
    use crate::otel::value::json;
    use base64::Engine;

    #[test]
    fn extracts_provider_media_and_preserves_sibling_fields() {
        let mut value = json!({
            "type": "base64",
            "media_type": "image/png",
            "data": BASE64.encode(b"provider"),
            "sibling": data_uri(b"a sibling data uri"),
        });
        let mut registry = Vec::new();

        extract_normalized_media(&mut value, &mut registry).expect("extract provider media");

        assert_eq!(registry.len(), 1);
        assert_eq!(registry[0].kind, MediaPayloadKind::Anthropic);
        assert_eq!(registry[0].decode().unwrap(), b"provider");
        assert!(value["data"]
            .as_str()
            .unwrap()
            .starts_with(super::super::rules::MEDIA_REFERENCE_PREFIX));
        assert_eq!(
            value["sibling"],
            Value::from(data_uri(b"a sibling data uri"))
        );
    }

    #[test]
    fn extracts_data_uri_and_embedded_provider_media_from_owned_values() {
        let direct_body = vec![b'd'; MIN_EARLY_MEDIA_BYTES];
        let nested_body = vec![b'n'; MIN_EARLY_MEDIA_BYTES];
        let nested = format!(r#"{{"content":"{}","number":1.0}}"#, data_uri(&nested_body));
        let mut value = json!({
            "input": data_uri(&direct_body),
            "serialized": nested,
        });
        let mut registry = Vec::new();

        extract_normalized_media(&mut value, &mut registry).expect("extract normalized media");

        assert_eq!(registry.len(), 2);
        assert!(value["input"]
            .as_str()
            .unwrap()
            .starts_with(super::super::rules::MEDIA_REFERENCE_PREFIX));
        assert!(value["serialized"]
            .as_str()
            .unwrap()
            .contains("@@@langfuseMedia:type=image/png|id="));
        assert_eq!(registry[0].decode().unwrap(), direct_body);
        assert_eq!(registry[1].decode().unwrap(), nested_body);
    }

    #[test]
    fn repeated_media_keeps_distinct_occurrences_across_raw_and_embedded_strings() {
        let uri = data_uri(b"the same content");
        let escaped = uri.replacen("data:", r"\u0064ata:", 1);
        let mut value = json!([
            format!("{uri} {uri}"),
            format!(r#"["{escaped}","{escaped}"]"#),
            uri
        ]);
        let mut registry = Vec::new();
        extract_normalized_media(&mut value, &mut registry).unwrap();
        assert_eq!(registry.len(), 5);
        super::super::validate_media_registry(&[], &registry).unwrap();
        let mut collector = MediaReferenceCollector::new(&registry);
        assert_eq!(collector.collect([&value]), &[0, 1, 2, 3, 4]);
    }

    #[test]
    fn extracts_small_inline_media_between_existing_references() {
        let first = "@@@langfuseMedia:type=image/png|id=first|source=bytes@@@";
        let last = "@@@langfuseMedia:type=image/png|id=last|source=bytes@@@";
        let uri = data_uri(b"tiny inline image");
        let escaped = uri.replacen("data:", r"\u0064ata:", 1);
        for (source, inline) in [
            (format!("{first} caption {uri} {last}"), uri),
            (
                format!(r#"{{"text":"{first} caption {escaped} {last}"}}"#),
                escaped,
            ),
        ] {
            let mut value = Value::String(source.clone().into());
            let mut registry = Vec::new();
            extract_normalized_media(&mut value, &mut registry).unwrap();
            assert_eq!(registry.len(), 1);
            assert_eq!(registry[0].decode().unwrap(), b"tiny inline image");
            assert_eq!(
                value.as_str().unwrap(),
                source.replace(&inline, &registry[0].reference()),
            );
        }
    }

    #[test]
    fn late_escaped_provider_media_decodes_and_restores_each_retained_layer() {
        let mut original = json!({
            "type": "file", "mediaType": "image/png", "data": r"b'\x80\x00\xFF'"
        })
        .to_string();
        for layers in 1..=MAX_EMBEDDED_JSON_DEPTH as u32 {
            let mut value = Value::String(original.clone().into());
            let mut registry = Vec::new();
            extract_normalized_media(&mut value, &mut registry).unwrap();
            assert_eq!(registry.len(), 1);
            let media = &registry[0];
            assert_eq!(media.decode().unwrap(), [0x80, 0x00, 0xff]);
            let restored = value.as_str().unwrap().replace(
                &media.reference(),
                &media.original_value_for_layers(Some(layers)).unwrap(),
            );
            assert_eq!(restored, original);
            original = serde_json::to_string(&original).unwrap();
        }
    }

    #[test]
    fn surrogate_text_survives_media_replacement() {
        let mut text =
            Value::parse(r#""\ud800 data:image/png;base64,YSAxNi1ieXRlIHNhbXBsZQ== \udfff""#)
                .unwrap();
        let mut registry = Vec::new();
        extract_normalized_media(&mut text, &mut registry).unwrap();
        assert_eq!(registry.len(), 1);
        assert_eq!(registry[0].decode().unwrap(), b"a 16-byte sample");
        assert_eq!(
            text.to_json_string(),
            format!(r#""\ud800 {} \udfff""#, registry[0].reference())
        );

        let source = r#""data:image/png;name=\ud800;base64,YSAxNi1ieXRlIHNhbXBsZQ==""#;
        let mut text = Value::parse(source).unwrap();
        registry.clear();
        extract_normalized_media(&mut text, &mut registry).unwrap();
        assert!(registry.is_empty());
        assert_eq!(text.to_json_string(), source);
    }

    #[test]
    fn empty_embedded_documents_do_not_allocate_media_ids() {
        for original in [
            r#"{"prompt":"\u3053\u3093\u306b\u3061\u306f"}"#,
            r#"{"value":"data:application/x-not-supported;base64,aGk="}"#,
            r#"{"type":"file","mediaType":"image/png","data":"not base64!"}"#,
            r#"{"number":1.0,"value":"data:image/png;base64,not#base64"}"#,
        ] {
            let mut registry = Vec::new();
            let mut value = Value::from(original);
            let mut extractor = NormalizedExtractor {
                registry: &mut registry,
                ids: MediaOccurrenceIds::default(),
                extract_embedded: extract_media_at_depth,
            };
            extractor.visit(&mut value, 0, 0).unwrap();
            assert_eq!(extractor.ids, MediaOccurrenceIds::default(), "{original}");
            assert!(registry.is_empty());
            assert_eq!(value, Value::from(original));
        }
    }

    #[test]
    fn reports_internal_embedded_failures_without_changing_the_string() {
        use crate::otel::metadata::tests::CapturingRecorder;
        use std::sync::atomic::Ordering;

        for error in [
            EarlyMediaError::RandomnessUnavailable,
            EarlyMediaError::InvalidEditPlan { entry: 0 },
        ] {
            let original = r#"{"image":"data:image/png;base64,YSAxNi1ieXRlIHNhbXBsZQ==","type":"file","mediaType":"image/png","data":"b2s="}"#;
            let uri = "data:image/png;base64,YSAxNi1ieXRlIHNhbXBsZQ==";
            let mut value = json!([uri, original, uri]);
            let mut registry = Vec::new();
            let recorder = CapturingRecorder::default();
            metrics::with_local_recorder(&recorder, || {
                let mut extractor = NormalizedExtractor {
                    registry: &mut registry,
                    ids: MediaOccurrenceIds::default(),
                    extract_embedded: |_: &[u8], _, _, _: &mut MediaOccurrenceIds| {
                        Err(error.clone())
                    },
                };
                extractor.visit(&mut value, 0, 0).unwrap();
            });
            assert_eq!(value[1], Value::from(original));
            assert_eq!(registry.len(), 2);
            assert_eq!(value[0], Value::from(registry[0].reference()));
            assert_eq!(value[2], Value::from(registry[1].reference()));
            let recorded = recorder.0.into_inner().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(
                recorded[0].0.name(),
                "langfuse.native.otel_media.extraction_errors"
            );
            assert_eq!(recorded[0].1.load(Ordering::Relaxed), 1);
        }
    }

    #[test]
    fn stringified_documents_extract_media_and_restore_verbatim() {
        // Each row is the text of one string value and the bodies it yields, in order.
        let mut rows: Vec<(String, Vec<&[u8]>)> = Vec::new();
        // A Data URI with an escaped header parameter beside an undecodable escape, alone or
        // with a second URI, as a document and under one and two further JSON string layers.
        for header in [r"name=\u00e9", r"name=\\path", r"name=\ud800"] {
            for (sibling, bodies) in [
                ("", vec![b"a 16-byte sample".as_slice()]),
                (
                    r#", "other":"data:image/png;base64,YW5vdGhlciAxNiBieXRlcw== ""#,
                    vec![b"a 16-byte sample".as_slice(), b"another 16 bytes"],
                ),
            ] {
                let mut source = format!(
                    r#"{{"value":"\ud800 data:image/png;{header};base64,YSAxNi1ieXRlIHNhbXBsZQ== "{sibling}}}"#
                );
                for _ in 0..3 {
                    rows.push((source.clone(), bodies.clone()));
                    source = serde_json::to_string(&source).unwrap();
                }
            }
        }
        let small_uri = data_uri(b"tiny inline image");
        let small_provider = BASE64.encode(b"small-provider");
        rows.extend([
            // Media below the early size cutoff, as a Data URI and in a provider object.
            (
                format!(
                    r#"{{"uri":"{small_uri}","provider":{{"type":"file","mediaType":"image/png","data":"{small_provider}"}}}}"#
                ),
                vec![b"tiny inline image".as_slice(), b"small-provider"],
            ),
            // The string holding the URI cannot be decoded as part of the embedded document.
            (
                r#"{"value":"\ud800 data:image/png;base64,YSAxNi1ieXRlIHNhbXBsZQ=="}"#.to_owned(),
                vec![b"a 16-byte sample".as_slice()],
            ),
            // The `data:` marker is spelled with a Unicode escape.
            (
                r#"{"image":"\u0064ata:image/png;base64,YSAxNi1ieXRlIHNhbXBsZQ=="}"#.to_owned(),
                vec![b"a 16-byte sample".as_slice()],
            ),
            // Text that looks like JSON but is not valid JSON.
            (
                r#"{"broken":data:image/png;base64,YSAxNi1ieXRlIHNhbXBsZQ==}"#.to_owned(),
                vec![b"a 16-byte sample".as_slice()],
            ),
        ]);

        for (source, bodies) in rows {
            let mut value = Value::from(source.clone());
            let mut registry = Vec::new();
            extract_normalized_media(&mut value, &mut registry).unwrap();
            let decoded = registry
                .iter()
                .map(|media| media.decode().unwrap())
                .collect::<Vec<_>>();
            assert_eq!(decoded, bodies, "{source}");
            let Value::String(text) = &mut value else {
                unreachable!()
            };
            assert_eq!(
                text.as_str()
                    .matches(super::super::rules::MEDIA_REFERENCE_PREFIX)
                    .count(),
                bodies.len(),
                "{source}"
            );
            for media in &registry {
                let reference = media.reference();
                assert!(reference.starts_with("@@@langfuseMedia:type=image/png|id="));
                assert!(text.as_str().contains(&reference), "{source}");
            }
            super::super::source_text::rewrite_known_references(
                text,
                |reference| registry.iter().any(|media| media.reference() == reference),
                |_| true,
                |reference, depth| {
                    registry
                        .iter()
                        .find(|media| media.reference() == reference)
                        .unwrap()
                        .original_value_for_layers(Some(depth))
                },
            )
            .unwrap();
            assert_eq!(text.as_str(), source);
        }
    }

    #[test]
    fn uses_data_uri_metadata_inside_provider_values() {
        let data_uri = data_uri(b"provider data uri");
        let mut value = json!({
            "type": "file",
            "mediaType": "image/jpeg",
            "data": data_uri,
        });
        let mut registry = Vec::new();

        extract_normalized_media(&mut value, &mut registry).expect("extract provider URI");

        assert_eq!(registry.len(), 1);
        assert_eq!(registry[0].kind, MediaPayloadKind::DataUri);
        assert_eq!(registry[0].metadata.content_type, "image/png");
        assert_eq!(registry[0].metadata.source, MediaSource::Base64DataUri);
    }

    #[test]
    fn falls_back_to_camel_case_gemini_mime_when_snake_case_is_null() {
        let mut value = json!({
            "inline_data": {
                "mime_type": null,
                "mimeType": "image/png",
                "data": BASE64.encode(b"gemini"),
            },
        });
        let mut registry = Vec::new();

        extract_normalized_media(&mut value, &mut registry).expect("extract Gemini media");

        assert_eq!(registry.len(), 1);
        assert_eq!(registry[0].kind, MediaPayloadKind::Gemini);
        assert_eq!(registry[0].decode().unwrap(), b"gemini");
    }

    // One transparent pixel.
    const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    /// Extract from an input string holding a JSON document whose message is `content`.
    fn extract_from_stringified_message(content: &str) -> (String, Vec<ExtractedMedia>) {
        let mut value = Value::from(serde_json::json!({ "content": content }).to_string());
        let mut registry = Vec::new();
        extract_normalized_media(&mut value, &mut registry).expect("extract media");
        (value.as_str().unwrap().to_owned(), registry)
    }

    #[test]
    fn keeps_media_wrapped_across_lines_inline() {
        // The line break falls inside the image data chunk, or leaves a short last line
        // that is not a whole number of base64 groups.
        for split in [60, PNG.len() - 6] {
            let (first_line, rest) = PNG.split_at(split);
            // In a plain string, where the line break is a real character.
            for line_break in ["\n", "\r\n", " \n", "\n\t"] {
                let text = format!("see data:image/png;base64,{first_line}{line_break}{rest} end");
                let mut value = Value::from(text.clone());
                let mut registry = Vec::new();
                extract_normalized_media(&mut value, &mut registry).expect("extract media");
                assert_eq!(registry.len(), 0, "{split} {line_break:?}");
                assert_eq!(value.as_str().unwrap(), text);
            }
            // In a document held in a string, where it is an escape.
            for line_break in ["\n", "\r\n", "\n  ", " \n", "\t\r\n"] {
                let content =
                    format!("see data:image/png;base64,{first_line}{line_break}{rest} end");
                let (text, media) = extract_from_stringified_message(&content);
                assert_eq!(media.len(), 0, "{split} {line_break:?}");
                assert_eq!(text, serde_json::json!({ "content": content }).to_string());
            }
        }

        // A short last line with no padding may be the rest of the attachment. Each
        // prefix of this one-pixel GIF is a cut-off file.
        let gif = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAkQBADs";
        for split in 1..gif.len() {
            let (first_line, rest) = gif.split_at(split);
            let content = format!("data:image/gif;base64,{first_line}\n{rest}");
            let mut value = Value::from(content.clone());
            let mut registry = Vec::new();
            extract_normalized_media(&mut value, &mut registry).expect("extract media");
            assert_eq!(registry.len(), 0, "{split}");
            assert_eq!(value.as_str().unwrap(), content);
            let (text, media) = extract_from_stringified_message(&content);
            assert_eq!(media.len(), 0, "{split}");
            assert_eq!(text, serde_json::json!({ "content": content }).to_string());
        }
        // The same image ends where its line does when no base64 follows.
        for after in ["", "\n", "\n(one pixel)"] {
            let (_, media) =
                extract_from_stringified_message(&format!("data:image/gif;base64,{gif}{after}"));
            assert_eq!(media.len(), 1, "{after:?}");
        }

        // Padding ends the base64, so whatever the next line holds is not more of it.
        for caption in ["the end", "/home/user/projects/app/out.png"] {
            let (text, media) = extract_from_stringified_message(&format!(
                "see data:image/png;base64,{PNG}\n{caption}"
            ));
            assert_eq!(media.len(), 1, "{caption}");
            assert_eq!(media[0].decode().unwrap(), BASE64.decode(PNG).unwrap());
            let expected = format!("see {}\n{caption}", media[0].reference());
            assert_eq!(text, serde_json::json!({ "content": expected }).to_string());
        }
    }

    #[test]
    fn keeps_an_image_of_a_few_bytes_inline() {
        let literal = "data:image/png;base64,aGk";
        let quoted = format!(r#"set src to "{literal}" in the example"#);
        let document = |content: &str| serde_json::json!({ "content": content }).to_string();
        for original in [
            // In a plain string.
            Value::from(quoted.clone()),
            // In a document held in a string: a quoted example, and a whole value.
            Value::from(document(&quoted)),
            Value::from(document(literal)),
            // Nested in an object value.
            json!({ "messages": [{ "content": literal }] }),
        ] {
            let mut value = original.clone();
            let mut registry = Vec::new();
            extract_normalized_media(&mut value, &mut registry).expect("extract media");
            assert_eq!(registry.len(), 0, "{}", original.to_json_string());
            assert_eq!(value, original);
        }

        // Sixteen bytes are enough for an image, and other types can be shorter.
        let png = data_uri(&[7; 16]);
        let plain = "data:text/plain;base64,aGk";
        for (uri, body) in [(png.as_str(), vec![7; 16]), (plain, b"hi".to_vec())] {
            for text in [
                quoted.replace(literal, uri),
                document(&quoted.replace(literal, uri)),
                document(uri),
            ] {
                let mut value = Value::from(text.clone());
                let mut registry = Vec::new();
                extract_normalized_media(&mut value, &mut registry).expect("extract media");
                assert_eq!(registry.len(), 1, "{text}");
                assert_eq!(registry[0].decode().unwrap(), body, "{text}");
                assert_eq!(
                    value.as_str().unwrap(),
                    text.replace(uri, &registry[0].reference())
                );
            }
        }
    }

    fn data_uri(value: &[u8]) -> String {
        format!("data:image/png;base64,{}", BASE64.encode(value))
    }
}
