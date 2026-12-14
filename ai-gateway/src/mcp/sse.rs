use std::time::Duration;

use axum::{
    http::{HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use futures_util::StreamExt;
use serde_json::Value;

use crate::{
    capture::{MAX_OUTPUT_CAPTURE_BYTES, RelayOutcome, sse::SseDecoder},
    inference::MemoryReservation,
    resolution::McpServerTarget,
    telemetry::McpObservationLevel,
    transport::{self, ProviderError, StreamObserver},
};

use super::{
    protocol::{
        MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER, extract_response_outcome,
        filter_upstream_json_response, jsonrpc_error,
    },
    telemetry::McpTelemetrySession,
};

type SseOutcome = (bool, Option<String>, Option<Value>);

struct McpSseObserver {
    decoder: SseDecoder,
    status: StatusCode,
    include_content: bool,
    final_outcome: Option<SseOutcome>,
    telemetry_session: McpTelemetrySession,
}

impl StreamObserver for McpSseObserver {
    fn push_bytes(&mut self, bytes: &[u8]) {
        if !self.telemetry_session.is_active() {
            return;
        }
        // Bound telemetry capture to the per-request fixed reservation cap.
        self.decoder
            .push(bytes, MAX_OUTPUT_CAPTURE_BYTES, |payload| {
                if let Ok(mut value) = serde_json::from_slice::<Value>(payload)
                    && (value.get("result").is_some() || value.get("error").is_some())
                {
                    self.final_outcome =
                        Some(extract_response_outcome(&mut value, self.include_content));
                }
            });
    }

    fn finish(self, outcome: RelayOutcome) {
        let http_is_error = self.status.is_client_error() || self.status.is_server_error();
        let has_rpc_outcome = self.final_outcome.is_some();
        let decoder_incomplete = self.decoder.incomplete;
        let (rpc_is_error, rpc_error_message, output) =
            self.final_outcome.unwrap_or((false, None, None));
        let (level, error_message) = match outcome {
            RelayOutcome::Timeout => (
                McpObservationLevel::Error,
                Some("Upstream MCP SSE stream timed out".to_owned()),
            ),
            RelayOutcome::TransportError => (
                McpObservationLevel::Error,
                Some("Upstream MCP SSE stream transport error".to_owned()),
            ),
            RelayOutcome::Cancelled if !http_is_error && !has_rpc_outcome => (
                McpObservationLevel::Warning,
                Some("Client cancelled the response".to_owned()),
            ),
            RelayOutcome::Eof if !http_is_error && !has_rpc_outcome && !decoder_incomplete => (
                McpObservationLevel::Error,
                Some("Upstream MCP SSE stream ended without a JSON-RPC response".to_owned()),
            ),
            _ if http_is_error || rpc_is_error => (
                McpObservationLevel::Error,
                rpc_error_message.or_else(|| {
                    http_is_error.then(|| format!("Upstream MCP HTTP {}", self.status.as_u16()))
                }),
            ),
            _ => (McpObservationLevel::Default, None),
        };
        self.telemetry_session
            .finish(Some(self.status.as_u16()), level, error_message, output);
    }
}

pub(super) fn relay_sse_response(
    upstream: reqwest::Response,
    reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    max_execution_time: Duration,
    stall_timeout: Duration,
) -> Response {
    let status = upstream.status();
    let remaining = max_execution_time.saturating_sub(telemetry_session.started().elapsed());
    let deadline = tokio::time::Instant::now() + remaining;
    let observer = McpSseObserver {
        decoder: SseDecoder::default(),
        status,
        include_content: telemetry_session.is_full_ingestion(),
        final_outcome: None,
        telemetry_session,
    };

    let upstream_chunks = upstream.bytes_stream().map(|chunk| {
        chunk.map_err(|error| {
            if error.is_timeout() {
                ProviderError::Timeout
            } else {
                ProviderError::Transport
            }
        })
    });

    let body = transport::relay_observed_stream(
        upstream_chunks,
        "mcp",
        deadline,
        remaining,
        stall_timeout,
        reservation,
        observer,
    );

    let mut response = Response::new(body);
    *response.status_mut() = status;
    apply_sse_headers(response.headers_mut());
    response
}

pub(super) fn apply_sse_headers(headers: &mut axum::http::HeaderMap) {
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    headers.insert(
        HeaderName::from_static("x-accel-buffering"),
        HeaderValue::from_static("no"),
    );
    headers.insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
}

/// Filters a buffered `server/discover` SSE payload to strip disabled server
/// capabilities while normalizing WHATWG SSE line endings and leading UTF-8 BOM.
/// Returns `(filtered_bytes, saw_jsonrpc_response)`.
pub(super) fn filter_discover_sse_body(
    body: &[u8],
    method: &str,
    server: &McpServerTarget,
) -> (Vec<u8>, bool) {
    let Ok(raw_text) = std::str::from_utf8(body) else {
        return (unparseable_sse_error_frame(), true);
    };
    let normalized = raw_text
        .strip_prefix('\u{feff}')
        .unwrap_or(raw_text)
        .replace("\r\n", "\n")
        .replace('\r', "\n");

    let mut out = Vec::with_capacity(normalized.len());
    let mut saw_response = false;
    for frame in normalized.split("\n\n") {
        if frame.is_empty() {
            continue;
        }
        let (rendered, frame_has_response) = filter_sse_frame(frame, method, server);
        out.extend_from_slice(&rendered);
        if frame_has_response {
            saw_response = true;
        }
    }
    (out, saw_response)
}

/// Returns the byte offset immediately after the last complete SSE event
/// delimiter (`\n\n`, `\r\n\r\n`, or `\r\r`), or `None` if no complete frame
/// has arrived yet.
pub(super) fn complete_sse_prefix_len(bytes: &[u8]) -> Option<usize> {
    let lf = bytes
        .windows(2)
        .rposition(|window| window == b"\n\n")
        .map(|pos| pos + 2);
    let cr = bytes
        .windows(2)
        .rposition(|window| window == b"\r\r")
        .map(|pos| pos + 2);
    let crlf = bytes
        .windows(4)
        .rposition(|window| window == b"\r\n\r\n")
        .map(|pos| pos + 4);
    [lf, cr, crlf].into_iter().flatten().max()
}

fn unparseable_sse_error_frame() -> Vec<u8> {
    let message = "Upstream MCP SSE event could not be parsed for capability filtering";
    let payload = jsonrpc_error(&Value::Null, -32603, message, None);
    format!("event: message\ndata: {payload}\n\n").into_bytes()
}

fn filter_sse_frame(frame: &str, method: &str, server: &McpServerTarget) -> (Vec<u8>, bool) {
    let mut non_data_lines = Vec::new();
    let mut data_lines = Vec::new();
    for line in frame.split('\n') {
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("data:") {
            data_lines.push(rest.strip_prefix(' ').unwrap_or(rest));
        } else if line == "data" {
            data_lines.push("");
        } else if line.starts_with(':')
            || line.starts_with("event:")
            || line.starts_with("id:")
            || line.starts_with("retry:")
        {
            non_data_lines.push(line);
        }
    }
    if data_lines.is_empty() {
        return (render_sse_lines(&non_data_lines, None), false);
    }
    let payload = data_lines.join("\n");
    if payload.trim().is_empty() {
        return (render_sse_lines(&non_data_lines, Some("")), false);
    }
    let Ok(mut json_value) = serde_json::from_str::<Value>(&payload) else {
        return (unparseable_sse_error_frame(), true);
    };
    let is_response = json_value.get("result").is_some() || json_value.get("error").is_some();

    let rendered = if filter_upstream_json_response(&mut json_value, method, server) {
        render_sse_lines(&non_data_lines, Some(&json_value.to_string()))
    } else {
        render_sse_lines(&non_data_lines, Some(&payload))
    };
    (rendered, is_response)
}

fn render_sse_lines(non_data_lines: &[&str], data: Option<&str>) -> Vec<u8> {
    let mut rendered = String::new();
    for line in non_data_lines {
        rendered.push_str(line);
        rendered.push('\n');
    }
    if let Some(data) = data {
        for line in data.split('\n') {
            if line.is_empty() {
                rendered.push_str("data:\n");
            } else {
                rendered.push_str("data: ");
                rendered.push_str(line);
                rendered.push('\n');
            }
        }
    }
    rendered.push('\n');
    rendered.into_bytes()
}
