use std::{collections::VecDeque, pin::Pin, time::Duration};

use axum::{
    body::Bytes,
    http::{HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use futures_util::{Stream, StreamExt};
use serde_json::Value;

use crate::{
    capture::{RelayOutcome, sse::SseDecoder},
    inference::MemoryReservation,
    resolution::McpServerTarget,
    telemetry::McpObservationLevel,
    transport::{self, ProviderError, StreamObserver},
};

use super::{
    protocol::{
        MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER, extract_response_outcome,
        filter_upstream_json_response, jsonrpc_error, needs_response_filtering,
    },
    proxy::reserve_buffer_capacity,
    telemetry::McpTelemetrySession,
};

const MAX_SSE_EVENT_BYTES: usize = 4 * 1024 * 1024;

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
        self.decoder.push(bytes, MAX_SSE_EVENT_BYTES, |payload| {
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
            RelayOutcome::Eof if !http_is_error && !has_rpc_outcome => (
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
    method: String,
    server: McpServerTarget,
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

    let body = if status.is_success() && needs_response_filtering(&method, &server) {
        let filtered = filtered_sse_stream(upstream_chunks, method, server, reservation);
        transport::relay_observed_stream(
            filtered,
            "mcp",
            deadline,
            remaining,
            stall_timeout,
            (),
            observer,
        )
    } else {
        transport::relay_observed_stream(
            upstream_chunks,
            "mcp",
            deadline,
            remaining,
            stall_timeout,
            reservation,
            observer,
        )
    };

    let mut response = Response::new(body);
    *response.status_mut() = status;
    let headers = response.headers_mut();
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
    response
}

struct FilteredSseState<S> {
    upstream: Pin<Box<S>>,
    method: String,
    server: McpServerTarget,
    reservation: MemoryReservation,
    buffer: Vec<u8>,
    reserved_capacity: usize,
    scanned: usize,
    pending: VecDeque<Bytes>,
    done: bool,
}

fn filtered_sse_stream<S>(
    upstream: S,
    method: String,
    server: McpServerTarget,
    reservation: MemoryReservation,
) -> impl Stream<Item = Result<Bytes, ProviderError>> + Send + 'static
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Send + 'static,
{
    let state = FilteredSseState {
        upstream: Box::pin(upstream),
        method,
        server,
        reservation,
        buffer: Vec::new(),
        reserved_capacity: 0,
        scanned: 0,
        pending: VecDeque::new(),
        done: false,
    };

    futures_util::stream::unfold(state, |mut state| async move {
        loop {
            if let Some(frame) = state.pending.pop_front() {
                return Some((Ok(frame), state));
            }
            if state.done {
                return None;
            }
            match state.upstream.as_mut().next().await {
                Some(Ok(chunk)) => {
                    let Some(total) = state.buffer.len().checked_add(chunk.len()) else {
                        state.done = true;
                        return Some((Err(ProviderError::Transport), state));
                    };
                    if total > MAX_SSE_EVENT_BYTES
                        || reserve_buffer_capacity(
                            &mut state.buffer,
                            total,
                            MAX_SSE_EVENT_BYTES,
                            &mut state.reservation,
                            &mut state.reserved_capacity,
                        )
                        .is_err()
                    {
                        state.done = true;
                        return Some((Err(ProviderError::Transport), state));
                    }
                    state.buffer.extend_from_slice(&chunk);
                    while let Some(frame) =
                        take_next_sse_frame(&mut state.buffer, &mut state.scanned)
                    {
                        let transformed = transform_sse_frame(&frame, &state.method, &state.server);
                        state.pending.push_back(Bytes::from(transformed));
                    }
                }
                Some(Err(error)) => {
                    state.done = true;
                    return Some((Err(error), state));
                }
                None => {
                    state.done = true;
                    if !state.buffer.is_empty() {
                        let tail = std::mem::take(&mut state.buffer);
                        let transformed = transform_sse_frame(&tail, &state.method, &state.server);
                        return Some((Ok(Bytes::from(transformed)), state));
                    }
                    return None;
                }
            }
        }
    })
}

pub(super) fn take_next_sse_frame(buffer: &mut Vec<u8>, scanned: &mut usize) -> Option<Vec<u8>> {
    let start = scanned.saturating_sub(3).min(buffer.len());
    let slice = buffer.get(start..)?;
    let lf_pos = slice
        .windows(2)
        .position(|window| window == b"\n\n")
        .map(|pos| start + pos + 2);
    let crlf_pos = slice
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .map(|pos| start + pos + 4);
    let end = match (lf_pos, crlf_pos) {
        (Some(lf), Some(crlf)) => lf.min(crlf),
        (Some(end), None) | (None, Some(end)) => end,
        (None, None) => {
            *scanned = buffer.len();
            return None;
        }
    };
    *scanned = 0;
    Some(buffer.drain(..end).collect())
}

fn unparseable_sse_error_frame() -> Vec<u8> {
    let message = "Upstream MCP SSE event could not be parsed for capability filtering";
    let payload = jsonrpc_error(&Value::Null, -32603, message, None);
    format!("event: message\ndata: {payload}\n\n").into_bytes()
}

fn transform_sse_frame(frame: &[u8], method: &str, server: &McpServerTarget) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(frame) else {
        return unparseable_sse_error_frame();
    };
    let mut non_data_lines = Vec::new();
    let mut data_lines = Vec::new();
    for line in text.split('\n') {
        let stripped = line.strip_suffix('\r').unwrap_or(line);
        if stripped.is_empty() {
            continue;
        }
        if let Some(rest) = stripped.strip_prefix("data:") {
            data_lines.push(rest.strip_prefix(' ').unwrap_or(rest));
        } else {
            non_data_lines.push(stripped);
        }
    }
    if data_lines.is_empty() {
        return frame.to_vec();
    }
    let payload = data_lines.join("\n");
    let Ok(mut json_value) = serde_json::from_str::<Value>(&payload) else {
        return unparseable_sse_error_frame();
    };

    if !filter_upstream_json_response(&mut json_value, method, server) {
        return frame.to_vec();
    }

    let mut rendered = String::new();
    for line in non_data_lines {
        rendered.push_str(line);
        rendered.push('\n');
    }
    rendered.push_str("data: ");
    rendered.push_str(&json_value.to_string());
    rendered.push_str("\n\n");
    rendered.into_bytes()
}
