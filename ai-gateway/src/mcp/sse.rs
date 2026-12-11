use std::{
    pin::Pin,
    task::{Context, Poll},
    time::{Duration, Instant},
};

use axum::{
    body::{Body, Bytes},
    http::{HeaderName, HeaderValue, header},
    response::Response,
};
use futures_util::{Stream, StreamExt};
use serde_json::Value;
use tokio::sync::mpsc;

use crate::{capture::sse::SseDecoder, inference::MemoryReservation, resolution::McpServerTarget};

use super::{
    protocol::{
        MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER, extract_response_outcome,
        filter_upstream_json_response, jsonrpc_error, needs_response_filtering,
    },
    proxy::reserve_buffer_capacity,
    telemetry::McpTelemetrySession,
};

const MAX_SSE_EVENT_BYTES: usize = 4 * 1024 * 1024;
const SSE_CHANNEL_CAPACITY: usize = 32;

type SseOutcome = (bool, Option<String>, Option<Value>);

pub(super) fn relay_sse_response(
    upstream: reqwest::Response,
    method: String,
    server: McpServerTarget,
    mut reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    max_execution_time: Duration,
    stall_timeout: Duration,
) -> Response {
    let status = upstream.status();
    let deadline = telemetry_session.started() + max_execution_time;
    let (tx, rx) = mpsc::channel::<Result<Bytes, std::io::Error>>(SSE_CHANNEL_CAPACITY);

    let include_content = telemetry_session.is_full_ingestion();
    tokio::spawn(async move {
        let (final_outcome, stream_error) = if needs_response_filtering(&method, &server) {
            pump_filtered_sse(
                upstream,
                &server,
                &method,
                include_content,
                &tx,
                &mut reservation,
                deadline,
                stall_timeout,
            )
            .await
        } else {
            pump_passthrough_sse(upstream, include_content, &tx, deadline, stall_timeout).await
        };
        drop(reservation);

        let http_is_error = status.is_client_error() || status.is_server_error();
        let (rpc_is_error, rpc_error_message, output) =
            final_outcome.unwrap_or((false, None, None));
        let is_error = http_is_error || rpc_is_error || stream_error.is_some();
        let error_message = stream_error
            .or(rpc_error_message)
            .or_else(|| http_is_error.then(|| format!("Upstream MCP HTTP {}", status.as_u16())));
        telemetry_session.finish(Some(status.as_u16()), is_error, error_message, output);
    });

    let mut response = Response::new(Body::from_stream(SseStream(rx)));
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

async fn pump_passthrough_sse(
    upstream: reqwest::Response,
    include_content: bool,
    tx: &mpsc::Sender<Result<Bytes, std::io::Error>>,
    deadline: Instant,
    stall_timeout: Duration,
) -> (Option<SseOutcome>, Option<String>) {
    let mut stream = upstream.bytes_stream();
    let mut decoder = SseDecoder::default();
    let mut final_outcome: Option<SseOutcome> = None;
    let mut stream_error: Option<String> = None;

    loop {
        let now = Instant::now();
        if now >= deadline {
            stream_error = Some("Upstream MCP SSE stream exceeded max execution time".to_owned());
            break;
        }
        let step_timeout = stall_timeout.min(deadline.saturating_duration_since(now));
        match tokio::time::timeout(step_timeout, stream.next()).await {
            Ok(Some(Ok(chunk))) => {
                decoder.push(&chunk, MAX_SSE_EVENT_BYTES, |payload| {
                    if let Ok(value) = serde_json::from_slice::<Value>(payload)
                        && (value.get("result").is_some() || value.get("error").is_some())
                    {
                        final_outcome = Some(extract_response_outcome(&value, include_content));
                    }
                });
                if tx.send(Ok(chunk)).await.is_err() {
                    break;
                }
            }
            Ok(Some(Err(_))) => {
                stream_error = Some("Upstream MCP SSE stream transport error".to_owned());
                break;
            }
            Ok(None) => break,
            Err(_) => {
                stream_error = Some("Upstream MCP SSE stream stalled".to_owned());
                break;
            }
        }
    }

    (final_outcome, stream_error)
}

#[expect(
    clippy::too_many_arguments,
    reason = "pumps filtered SSE stream with reservation, deadline, and telemetry mode"
)]
async fn pump_filtered_sse(
    upstream: reqwest::Response,
    server: &McpServerTarget,
    method: &str,
    include_content: bool,
    tx: &mpsc::Sender<Result<Bytes, std::io::Error>>,
    reservation: &mut MemoryReservation,
    deadline: Instant,
    stall_timeout: Duration,
) -> (Option<SseOutcome>, Option<String>) {
    let mut stream = upstream.bytes_stream();
    let mut buffer = Vec::<u8>::new();
    let mut reserved_sse_capacity = 0usize;
    let mut scanned = 0usize;
    let mut final_outcome: Option<SseOutcome> = None;
    let mut stream_error: Option<String> = None;

    'relay: loop {
        let now = Instant::now();
        if now >= deadline {
            stream_error = Some("Upstream MCP SSE stream exceeded max execution time".to_owned());
            break;
        }
        let step_timeout = stall_timeout.min(deadline.saturating_duration_since(now));
        match tokio::time::timeout(step_timeout, stream.next()).await {
            Ok(Some(Ok(chunk))) => {
                let Some(total) = buffer.len().checked_add(chunk.len()) else {
                    stream_error = Some("Upstream MCP SSE event exceeded size limit".to_owned());
                    break;
                };
                if total > MAX_SSE_EVENT_BYTES {
                    stream_error = Some("Upstream MCP SSE event exceeded size limit".to_owned());
                    break;
                }
                if reserve_buffer_capacity(
                    &mut buffer,
                    total,
                    MAX_SSE_EVENT_BYTES,
                    reservation,
                    &mut reserved_sse_capacity,
                )
                .is_err()
                {
                    stream_error =
                        Some("Gateway memory budget exhausted during SSE stream".to_owned());
                    break;
                }
                buffer.extend_from_slice(&chunk);
                while let Some(frame) = take_next_sse_frame(&mut buffer, &mut scanned) {
                    let transformed = transform_sse_frame(
                        &frame,
                        method,
                        server,
                        include_content,
                        &mut final_outcome,
                    );
                    if tx.send(Ok(Bytes::from(transformed))).await.is_err() {
                        break 'relay;
                    }
                }
            }
            Ok(Some(Err(_))) => {
                stream_error = Some("Upstream MCP SSE stream transport error".to_owned());
                break;
            }
            Ok(None) => {
                if !buffer.is_empty() {
                    let transformed = transform_sse_frame(
                        &buffer,
                        method,
                        server,
                        include_content,
                        &mut final_outcome,
                    );
                    let _ = tx.send(Ok(Bytes::from(transformed))).await;
                }
                break;
            }
            Err(_) => {
                stream_error = Some("Upstream MCP SSE stream stalled".to_owned());
                break;
            }
        }
    }

    (final_outcome, stream_error)
}

struct SseStream(mpsc::Receiver<Result<Bytes, std::io::Error>>);

impl Stream for SseStream {
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.0.poll_recv(cx)
    }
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

fn unparseable_sse_error_frame(final_outcome: &mut Option<SseOutcome>) -> Vec<u8> {
    let message = "Upstream MCP SSE event could not be parsed for capability filtering";
    *final_outcome = Some((true, Some(message.to_owned()), None));
    let payload = jsonrpc_error(&Value::Null, -32603, message, None);
    format!("event: message\ndata: {payload}\n\n").into_bytes()
}

fn transform_sse_frame(
    frame: &[u8],
    method: &str,
    server: &McpServerTarget,
    include_content: bool,
    final_outcome: &mut Option<SseOutcome>,
) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(frame) else {
        return unparseable_sse_error_frame(final_outcome);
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
    let Ok(json_value) = serde_json::from_str::<Value>(&payload) else {
        return unparseable_sse_error_frame(final_outcome);
    };

    let Some(filtered) = filter_upstream_json_response(json_value.clone(), method, server) else {
        if json_value.get("result").is_some() || json_value.get("error").is_some() {
            *final_outcome = Some(extract_response_outcome(&json_value, include_content));
        }
        return frame.to_vec();
    };
    if filtered.get("result").is_some() || filtered.get("error").is_some() {
        *final_outcome = Some(extract_response_outcome(&filtered, include_content));
    }

    let mut rendered = String::new();
    for line in non_data_lines {
        rendered.push_str(line);
        rendered.push('\n');
    }
    rendered.push_str("data: ");
    rendered.push_str(&filtered.to_string());
    rendered.push_str("\n\n");
    rendered.into_bytes()
}
