use std::{borrow::Cow, collections::VecDeque, pin::Pin, time::Duration};

use axum::{
    body::Bytes,
    http::{HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use futures_util::{Stream, StreamExt};
use serde_json::Value;

use crate::{
    capture::{MAX_OUTPUT_CAPTURE_BYTES, RelayOutcome, sse::SseDecoder},
    cpu::{CpuClass, CpuJob, CpuWork},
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
    proxy::{MAX_MCP_RESPONSE_BYTES, reserve_buffer_capacity},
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

#[expect(
    clippy::too_many_arguments,
    reason = "relays SSE upstream MCP response with capability filtering, CPU offloading, and telemetry"
)]
pub(super) fn relay_sse_response(
    upstream: reqwest::Response,
    method: String,
    server: McpServerTarget,
    reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    cpu: CpuWork,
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
        let filtered = filtered_sse_stream(upstream_chunks, method, server, reservation, cpu);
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
    cpu: CpuWork,
    buffer: Vec<u8>,
    reserved_capacity: usize,
    scanned: usize,
    bom_checked: bool,
    bom_prefix: Vec<u8>,
    pending_cr: bool,
    pending: VecDeque<Bytes>,
    done: bool,
}

fn filtered_sse_stream<S>(
    upstream: S,
    method: String,
    server: McpServerTarget,
    reservation: MemoryReservation,
    cpu: CpuWork,
) -> impl Stream<Item = Result<Bytes, ProviderError>> + Send + 'static
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Send + 'static,
{
    let state = FilteredSseState {
        upstream: Box::pin(upstream),
        method,
        server,
        reservation,
        cpu,
        buffer: Vec::new(),
        reserved_capacity: 0,
        scanned: 0,
        bom_checked: false,
        bom_prefix: Vec::with_capacity(3),
        pending_cr: false,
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
                    if append_normalized_sse_chunk(&mut state, &chunk).is_err() {
                        state.done = true;
                        return Some((Err(ProviderError::Transport), state));
                    }
                    while let Some(frame) =
                        take_next_sse_frame(&mut state.buffer, &mut state.scanned)
                    {
                        let Some(transformed) = transform_sse_frame_offloaded(
                            &state.cpu,
                            frame,
                            &state.method,
                            &state.server,
                        )
                        .await
                        else {
                            state.done = true;
                            return Some((Err(ProviderError::Transport), state));
                        };
                        state.pending.push_back(Bytes::from(transformed));
                    }
                }
                Some(Err(error)) => {
                    state.done = true;
                    return Some((Err(error), state));
                }
                None => {
                    state.done = true;
                    if !state.bom_checked && !state.bom_prefix.is_empty() {
                        let prefix = std::mem::take(&mut state.bom_prefix);
                        state.bom_checked = true;
                        if append_normalized_bytes(&mut state, &prefix).is_err() {
                            return Some((Err(ProviderError::Transport), state));
                        }
                    }
                    if !state.buffer.is_empty() {
                        let tail = std::mem::take(&mut state.buffer);
                        let Some(transformed) = transform_sse_frame_offloaded(
                            &state.cpu,
                            tail,
                            &state.method,
                            &state.server,
                        )
                        .await
                        else {
                            return Some((Err(ProviderError::Transport), state));
                        };
                        return Some((Ok(Bytes::from(transformed)), state));
                    }
                    return None;
                }
            }
        }
    })
}

async fn transform_sse_frame_offloaded(
    cpu: &CpuWork,
    frame: Vec<u8>,
    method: &str,
    server: &McpServerTarget,
) -> Option<Vec<u8>> {
    let frame_len = frame.len();
    let method_owned = method.to_owned();
    let server_owned = server.clone();
    cpu.run(
        CpuJob::ParseRequest,
        CpuClass::Standard,
        frame_len,
        move || transform_sse_frame(&frame, &method_owned, &server_owned),
    )
    .await
}

fn append_normalized_sse_chunk<S>(state: &mut FilteredSseState<S>, chunk: &[u8]) -> Result<(), ()> {
    let mut slice = chunk;
    if !state.bom_checked {
        let needed = 3usize.saturating_sub(state.bom_prefix.len());
        let take = needed.min(slice.len());
        let (head, rest) = slice.split_at(take);
        state.bom_prefix.extend_from_slice(head);
        slice = rest;
        if state.bom_prefix.len() < 3 {
            return Ok(());
        }
        state.bom_checked = true;
        let prefix = std::mem::take(&mut state.bom_prefix);
        if prefix.as_slice() != b"\xEF\xBB\xBF" {
            append_normalized_bytes(state, &prefix)?;
        }
    }
    append_normalized_bytes(state, slice)
}

fn append_normalized_bytes<S>(state: &mut FilteredSseState<S>, bytes: &[u8]) -> Result<(), ()> {
    let Some(total) = state.buffer.len().checked_add(bytes.len()) else {
        return Err(());
    };
    if total > MAX_MCP_RESPONSE_BYTES
        || reserve_buffer_capacity(
            &mut state.buffer,
            total,
            MAX_MCP_RESPONSE_BYTES,
            &mut state.reservation,
            &mut state.reserved_capacity,
        )
        .is_err()
    {
        return Err(());
    }
    // Normalize WHATWG SSE line endings (\r\n and bare \r -> \n) on ingest so
    // framing and field parsing cannot disagree with downstream SSE clients.
    for &byte in bytes {
        if state.pending_cr {
            state.pending_cr = false;
            if byte == b'\n' {
                continue;
            }
        }
        if byte == b'\r' {
            state.buffer.push(b'\n');
            state.pending_cr = true;
        } else {
            state.buffer.push(byte);
        }
    }
    Ok(())
}

pub(super) fn take_next_sse_frame(buffer: &mut Vec<u8>, scanned: &mut usize) -> Option<Vec<u8>> {
    let start = scanned.saturating_sub(3).min(buffer.len());
    let slice = buffer.get(start..)?;
    let lf_pos = slice
        .windows(2)
        .position(|window| window == b"\n\n")
        .map(|pos| start + pos + 2);
    let cr_pos = slice
        .windows(2)
        .position(|window| window == b"\r\r")
        .map(|pos| start + pos + 2);
    let crlf_pos = slice
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .map(|pos| start + pos + 4);
    let end = [lf_pos, cr_pos, crlf_pos].into_iter().flatten().min();
    let Some(end) = end else {
        *scanned = buffer.len();
        return None;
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
    let Ok(raw_text) = std::str::from_utf8(frame) else {
        return unparseable_sse_error_frame();
    };
    let text = raw_text.strip_prefix('\u{feff}').unwrap_or(raw_text);
    let normalized: Cow<'_, str> = if text.contains('\r') {
        Cow::Owned(text.replace("\r\n", "\n").replace('\r', "\n"))
    } else {
        Cow::Borrowed(text)
    };

    let mut non_data_lines = Vec::new();
    let mut data_lines = Vec::new();
    for line in normalized.split('\n') {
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
        return render_sse_lines(&non_data_lines, None);
    }
    let payload = data_lines.join("\n");
    if payload.trim().is_empty() {
        return render_sse_lines(&non_data_lines, Some(""));
    }
    let Ok(mut json_value) = serde_json::from_str::<Value>(&payload) else {
        return unparseable_sse_error_frame();
    };

    if filter_upstream_json_response(&mut json_value, method, server) {
        render_sse_lines(&non_data_lines, Some(&json_value.to_string()))
    } else {
        render_sse_lines(&non_data_lines, Some(&payload))
    }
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
