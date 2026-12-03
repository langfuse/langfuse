//! Decide which OTLP fields to inspect and which media types are supported.
//!
//! `MediaScanMode` records where the walk is in the document. An OTLP attribute name
//! must stay intact; the attribute's value can contain media. For example:
//!
//! ```text
//! span                                      Span
//!   `-- attributes[]                        SpanAttributes
//!        |-- key: "attachment"              Disabled (attribute name)
//!        `-- value                          AnyValue (OTLP value wrapper)
//!             `-- stringValue: "data:..."    Payload (inspect for media)
//! ```
//!
//! Inside a user payload, every field can contain media, even one named `key`.
//! The marker checks cheaply select text worth scanning; the MIME allowlist limits
//! supported content types. The scanner then validates the actual media encoding.

use std::sync::LazyLock;

use aho_corasick::{AhoCorasick, AhoCorasickBuilder, MatchKind};
use memchr::memmem::Finder;

// Leave sub-KiB encoded candidates (including a Data URI header) for the later
// media pass to limit per-occurrence descriptors and hash entries. The 1 KiB
// cutoff favors measured replay gains for small attachments; escaped embedded
// media can still retain more memory than leaving it inline.
pub(super) const MIN_EARLY_MEDIA_BYTES: usize = 1024;

pub(super) const DATA_URI_PREFIX: &str = "data:";
pub(super) const BASE64_MARKER: &str = ";base64,";
pub(super) const MEDIA_REFERENCE_PREFIX: &str = "@@@langfuseMedia:";
pub(super) const MEDIA_REFERENCE_SUFFIX: &str = "@@@";

// `str::find` builds a searcher on every call, which costs more than the scan itself on the
// short strings most attributes hold. Each marker shares one prebuilt searcher instead.
static DATA_URI_FINDER: LazyLock<Finder<'static>> = LazyLock::new(|| Finder::new(DATA_URI_PREFIX));
static MEDIA_REFERENCE_PREFIX_FINDER: LazyLock<Finder<'static>> =
    LazyLock::new(|| Finder::new(MEDIA_REFERENCE_PREFIX));
static MEDIA_REFERENCE_SUFFIX_FINDER: LazyLock<Finder<'static>> =
    LazyLock::new(|| Finder::new(MEDIA_REFERENCE_SUFFIX));
static UNICODE_ESCAPE_FINDER: LazyLock<Finder<'static>> = LazyLock::new(|| Finder::new("\\u"));

/// Byte offset of the first `data:` in `text`.
pub(super) fn find_data_uri_prefix(text: &str) -> Option<usize> {
    DATA_URI_FINDER.find(text.as_bytes())
}

/// Byte offset of the first `@@@langfuseMedia:` in `text`.
pub(crate) fn find_media_reference_prefix(text: &str) -> Option<usize> {
    MEDIA_REFERENCE_PREFIX_FINDER.find(text.as_bytes())
}

/// Byte offset of the first `@@@` in `text`.
pub(super) fn find_media_reference_suffix(text: &str) -> Option<usize> {
    MEDIA_REFERENCE_SUFFIX_FINDER.find(text.as_bytes())
}

/// Whether `text` contains a `\u` escape.
pub(super) fn contains_unicode_escape(text: &str) -> bool {
    UNICODE_ESCAPE_FINDER.find(text.as_bytes()).is_some()
}
static MEDIA_CANDIDATE_MARKERS: LazyLock<AhoCorasick> = LazyLock::new(|| {
    // This predicate only asks whether any marker occurs. One matcher avoids
    // rescanning marker-free input once for every literal. In local ARM64
    // release runs (Sep 2026), 2 MiB marker-free text took 604–627 µs with
    // `contains`, 207–223 µs with LeftmostFirst, and 2,394–2,483 µs with
    // Standard (warm matchers, reversed-order rounds).
    AhoCorasickBuilder::new()
        .match_kind(MatchKind::LeftmostFirst)
        .build([
            DATA_URI_PREFIX,
            MEDIA_REFERENCE_PREFIX,
            "\\u",
            "media_type",
            "mime_type",
            "mediaType",
            "mimeType",
            "inline_data",
            "inlineData",
        ])
        .expect("media candidate markers are valid patterns")
});

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum MediaScanMode {
    /// A generic payload; candidates are eligible in every field.
    Payload,
    /// An OTLP KeyValue list; keys are metadata names and values contain data.
    Attributes,
    /// Span attributes can also supply tags, whose values must stay inline.
    SpanAttributes,
    /// An OTLP AnyValue wrapper; map keys remain structural until a value is data.
    AnyValue,
    /// The OTLP envelope; only known payload-bearing descendants enter `Payload`.
    Envelope,
    /// An OTLP span; distinguishes its attributes from resource/scope metadata.
    Span,
    /// A field whose strings are not eligible for extraction.
    Disabled,
}

pub(super) fn is_otel_envelope_field(field: &str) -> bool {
    matches!(
        field,
        "resourceSpans"
            | "resourceLogs"
            | "resourceMetrics"
            | "scopeSpans"
            | "scopeLogs"
            | "scopeMetrics"
    )
}

/// Select the scanning mode for one object field. Generic payload fields remain
/// eligible; envelope fields are enabled only at known data-bearing boundaries.
/// Structural fields and unknown envelope fields remain disabled.
pub(super) fn media_scan_mode_for_field(parent: MediaScanMode, field: &str) -> MediaScanMode {
    match parent {
        MediaScanMode::Disabled => MediaScanMode::Disabled,
        MediaScanMode::Payload => MediaScanMode::Payload,
        MediaScanMode::Attributes | MediaScanMode::SpanAttributes => match field {
            // OTLP KeyValue keys are metadata names, never media payloads.
            "key" => MediaScanMode::Disabled,
            "value" => MediaScanMode::AnyValue,
            "values" => MediaScanMode::Attributes,
            _ => MediaScanMode::Disabled,
        },
        MediaScanMode::AnyValue => match field {
            "kvlistValue" => MediaScanMode::Attributes,
            "arrayValue" | "values" => MediaScanMode::AnyValue,
            "stringValue" | "bytesValue" => MediaScanMode::Payload,
            _ => MediaScanMode::Disabled,
        },
        MediaScanMode::Envelope | MediaScanMode::Span => match field {
            // These fields contain envelope objects whose data-bearing children
            // are classified by the branches below.
            "resourceSpans" | "scopeSpans" | "resource" | "scope" | "events" | "links"
            | "resourceLogs" | "scopeLogs" | "logRecords" => MediaScanMode::Envelope,
            "spans" => MediaScanMode::Span,
            // Attribute values and bodies contain user data.
            "attributes" if parent == MediaScanMode::Span => MediaScanMode::SpanAttributes,
            "attributes" => MediaScanMode::Attributes,
            "body" | "value" => MediaScanMode::AnyValue,
            _ => MediaScanMode::Disabled,
        },
    }
}

// Match OtelIngestionProcessor.extractTags: scalar tag values can be split on commas.
pub(super) fn is_tag_attribute(key: &str) -> bool {
    matches!(
        key,
        "langfuse.trace.tags"
            | "langfuse.tags"
            | "langfuse.observation.metadata.langfuse_tags"
            | "langfuse.trace.metadata.langfuse_tags"
            | "ai.telemetry.metadata.tags"
            | "tag.tags"
    )
}

pub(super) fn is_supported_content_type(value: &str) -> bool {
    matches!(
        value,
        "image/png"
            | "image/jpeg"
            | "image/jpg"
            | "image/webp"
            | "image/gif"
            | "image/svg+xml"
            | "image/tiff"
            | "image/bmp"
            | "image/avif"
            | "image/heic"
            | "audio/mpeg"
            | "audio/mp3"
            | "audio/wav"
            | "audio/ogg"
            | "audio/oga"
            | "audio/aac"
            | "audio/mp4"
            | "audio/flac"
            | "audio/opus"
            | "audio/webm"
            | "video/mp4"
            | "video/webm"
            | "video/ogg"
            | "video/mpeg"
            | "video/quicktime"
            | "video/x-msvideo"
            | "video/x-matroska"
            | "text/plain"
            | "text/html"
            | "text/css"
            | "text/csv"
            | "text/markdown"
            | "text/x-python"
            | "application/javascript"
            | "text/x-typescript"
            | "application/x-yaml"
            | "application/pdf"
            | "application/msword"
            | "application/vnd.ms-excel"
            | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            | "application/octet-stream"
            | "application/json"
            | "application/xml"
            | "application/zip"
            | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            | "application/vnd.openxmlformats-officedocument.presentationml.presentation"
            | "application/rtf"
            | "application/x-ndjson"
            | "application/vnd.apache.parquet"
            | "application/gzip"
            | "application/x-tar"
            | "application/x-7z-compressed"
    )
}

pub(super) fn is_media_reference(value: &str) -> bool {
    // Only one whole reference is opaque; mixed text can still contain inline media.
    value
        .strip_prefix(MEDIA_REFERENCE_PREFIX)
        .is_some_and(|body| {
            body.ends_with(MEDIA_REFERENCE_SUFFIX)
                && find_media_reference_suffix(body)
                    == Some(body.len() - MEDIA_REFERENCE_SUFFIX.len())
        })
}

pub(super) fn may_contain_serialized_media(value: &str) -> bool {
    let has_data = value.contains("\"data\"");
    let has_mime_type = value.contains("\"mime_type\"");
    let has_provider_shape = (has_data && (value.contains("\"media_type\"") || has_mime_type))
        || (value.contains("\"content\"") && has_mime_type)
        || ((has_data || value.contains("\"image\"")) && value.contains("\"mediaType\""))
        || (has_data
            && (value.contains("\"inline_data\"") || value.contains("\"inlineData\""))
            && (has_mime_type || value.contains("\"mimeType\"")));
    // In JSON.stringify(JSON.stringify(metadata)), quotes in the metadata
    // document are escaped, so the precise provider-key checks above do not
    // match. The broad marker scan is safe for a quoted root and keeps this
    // path from affecting ordinary object documents.
    let has_quoted_root_candidate =
        value.trim_start().starts_with('"') && may_contain_media_candidate(value);
    has_provider_shape || has_quoted_root_candidate
}

/// Whether the TypeScript path parses the valid JSON document `value` and scans the
/// strings inside it. It does so only for a document that names a provider media shape.
pub(super) fn typescript_scans_parsed_strings(value: &str) -> bool {
    if !matches!(value.trim_start().as_bytes().first(), Some(b'{' | b'[')) {
        return false;
    }
    let has_data = value.contains("\"data\"");
    let has_mime_type = value.contains("\"mime_type\"");
    let has_provider_keys = (has_data && (value.contains("\"media_type\"") || has_mime_type))
        || (value.contains("\"content\"") && has_mime_type)
        || ((has_data || value.contains("\"image\"")) && value.contains("\"mediaType\""));
    (has_provider_keys && has_provider_media_type(value))
        || (has_data
            && (value.contains("\"inline_data\"") || value.contains("\"inlineData\""))
            && (has_mime_type || value.contains("\"mimeType\"")))
}

/// Whether `value` holds a `"type"` field naming a provider media kind.
fn has_provider_media_type(value: &str) -> bool {
    value.match_indices("\"type\"").any(|(start, key)| {
        value[start + key.len()..]
            .trim_start()
            .strip_prefix(':')
            .is_some_and(|kind| {
                ["\"base64\"", "\"media\"", "\"blob\"", "\"file\""]
                    .iter()
                    .any(|name| kind.trim_start().starts_with(name))
            })
    })
}

/// Return true when raw or validated JSON might contain a media candidate.
/// Unicode escapes are included because they can spell a marker after decoding.
pub(crate) fn may_contain_media_candidate(value: impl AsRef<[u8]>) -> bool {
    // Broad fragments are intentional: false positives only select the full
    // walk, while escaped nesting remains discoverable.
    MEDIA_CANDIDATE_MARKERS.is_match(value.as_ref())
}

pub(super) fn may_be_serialized_json(value: &str) -> bool {
    match value.trim_start().as_bytes().first() {
        Some(b'{' | b'[') => true,
        // SDKs can JSON-encode a metadata value that is already JSON text or a
        // string. It then arrives as a JSON string root. Limit this path to
        // strings with media markers so ordinary quoted values do not trigger
        // another validation and structural walk.
        Some(b'"') => may_contain_media_candidate(value),
        _ => false,
    }
}
