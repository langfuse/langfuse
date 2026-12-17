use std::time::Duration;

use axum::{
    body::Bytes,
    http::{HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use futures_util::{Stream, StreamExt, future::Either, stream};
use serde_json::Value;

use crate::{
    capture::{
        MAX_OUTPUT_CAPTURE_BYTES, RelayOutcome,
        sse::{BomStripper, SseDecoder, sse_data_value},
    },
    inference::MemoryReservation,
    resolution::McpServerTarget,
    telemetry::McpObservationLevel,
    transport::{self, ProviderError, StreamObserver},
};

use super::{
    errors::apply_mcp_response_headers,
    protocol::{
        FilterOutcome, extract_response_outcome, filter_upstream_json_response, jsonrpc_has_error,
        jsonrpc_has_result,
    },
    telemetry::McpTelemetrySession,
};

// Handshake (`initialize`) and capability discovery (`server/discover`) SSE
// streams carry small capability metadata; per-event, total-stream, and event
// count caps keep memory within the per-request reservation and prevent
// sustained synchronous JSON parsing on Tokio workers.
const MAX_FILTERED_SSE_EVENT_BYTES: usize = 256 * 1024;
const MAX_FILTERED_SSE_TOTAL_BYTES: usize = 512 * 1024;
const MAX_FILTERED_SSE_EVENTS: usize = 64;

pub(super) struct SseResponseFilter {
    pub(super) method: String,
    pub(super) expected_id: Option<Value>,
    pub(super) server: McpServerTarget,
}

pub(super) struct SseRelayConfig {
    pub(super) protocol_version: Option<&'static str>,
    pub(super) session_id: Option<HeaderValue>,
    pub(super) filter: Option<SseResponseFilter>,
    pub(super) max_execution_time: Duration,
    pub(super) stall_timeout: Duration,
}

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

pub(super) async fn relay_sse_response(
    upstream: reqwest::Response,
    reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    config: SseRelayConfig,
) -> Response {
    let status = upstream.status();
    let remaining = config
        .max_execution_time
        .saturating_sub(telemetry_session.started().elapsed());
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

    let mut session_id = config.session_id;
    let stream = match config.filter {
        Some(filter_cfg) => {
            let inspect_session = filter_cfg.method == "initialize" && session_id.is_some();
            let mut upstream = Box::pin(upstream_chunks);
            let mut filter = SseEventFilter::new(filter_cfg);
            let mut prefetched = Vec::new();
            let mut done = false;
            if inspect_session {
                done = peek_initialize_session(
                    &mut upstream,
                    &mut filter,
                    &mut prefetched,
                    deadline,
                    config.stall_timeout,
                )
                .await;
                if filter.session_eligible != Some(true) {
                    session_id = None;
                }
            }
            let tail = stream::unfold(
                (upstream, filter, done),
                |(mut up, mut flt, finished)| async move {
                    if finished {
                        return None;
                    }
                    let (item, eof) = next_filtered_chunk(&mut up, &mut flt).await;
                    let item = item?;
                    let next_done = eof || item.is_err();
                    Some((item, (up, flt, next_done)))
                },
            );
            Either::Right(stream::iter(prefetched).chain(tail))
        }
        None => Either::Left(upstream_chunks),
    };

    let body = transport::relay_observed_stream(
        stream,
        "mcp",
        deadline,
        remaining,
        config.stall_timeout,
        reservation,
        observer,
    );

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
    apply_mcp_response_headers(headers, config.protocol_version, session_id);
    response
}

struct SseEventFilter {
    config: SseResponseFilter,
    bom: BomStripper,
    event_buf: Vec<u8>,
    total_bytes: usize,
    total_events: usize,
    line_has_bytes: bool,
    skip_lf: bool,
    session_eligible: Option<bool>,
}

impl SseEventFilter {
    fn new(config: SseResponseFilter) -> Self {
        Self {
            config,
            bom: BomStripper::default(),
            event_buf: Vec::new(),
            total_bytes: 0,
            total_events: 0,
            line_has_bytes: false,
            skip_lf: false,
            session_eligible: None,
        }
    }

    fn push_event_byte(&mut self, byte: u8) -> Result<(), ProviderError> {
        if self.event_buf.len() >= MAX_FILTERED_SSE_EVENT_BYTES {
            return Err(ProviderError::Transport);
        }
        self.event_buf.push(byte);
        Ok(())
    }

    fn feed(&mut self, bytes: &[u8]) -> Result<Vec<u8>, ProviderError> {
        self.total_bytes = self.total_bytes.saturating_add(bytes.len());
        if self.total_bytes > MAX_FILTERED_SSE_TOTAL_BYTES {
            return Err(ProviderError::Transport);
        }
        let mut out = Vec::new();
        let (prefix, rest) = self.bom.strip(bytes);
        if !prefix.is_empty() {
            self.push_decoded(prefix, &mut out)?;
        }
        self.push_decoded(rest, &mut out)?;
        Ok(out)
    }

    fn push_decoded(&mut self, bytes: &[u8], out: &mut Vec<u8>) -> Result<(), ProviderError> {
        for &byte in bytes {
            if self.skip_lf {
                self.skip_lf = false;
                if byte == b'\n' {
                    continue;
                }
            }
            if byte == b'\r' || byte == b'\n' {
                self.skip_lf = byte == b'\r';
                if self.line_has_bytes {
                    self.push_event_byte(b'\n')?;
                    self.line_has_bytes = false;
                } else {
                    self.flush_event(out)?;
                }
            } else {
                self.push_event_byte(byte)?;
                self.line_has_bytes = true;
            }
        }
        Ok(())
    }

    fn finish(&mut self) -> Result<Vec<u8>, ProviderError> {
        let mut out = Vec::new();
        let prefix = self.bom.finish();
        if !prefix.is_empty() {
            self.push_decoded(prefix, &mut out)?;
        }
        // Per WHATWG EventSource, discard any trailing incomplete event that
        // lacks a terminating blank line at EOF.
        self.event_buf.clear();
        self.line_has_bytes = false;
        Ok(out)
    }

    fn flush_event(&mut self, out: &mut Vec<u8>) -> Result<(), ProviderError> {
        let raw_event = std::mem::take(&mut self.event_buf);
        if raw_event.is_empty() {
            out.push(b'\n');
            return Ok(());
        }
        self.total_events = self.total_events.saturating_add(1);
        if self.total_events > MAX_FILTERED_SSE_EVENTS {
            return Err(ProviderError::Transport);
        }

        let trimmed = raw_event.strip_suffix(b"\n").unwrap_or(&raw_event);
        let mut data_payload = Vec::new();
        let mut has_data = false;
        for line in trimmed.split(|&byte| byte == b'\n') {
            if let Some(value) = sse_data_value(line) {
                if has_data {
                    data_payload.push(b'\n');
                }
                data_payload.extend_from_slice(value);
                has_data = true;
            }
        }
        if !has_data || data_payload.is_empty() {
            emit_raw_event(&raw_event, out);
            return Ok(());
        }

        let Ok(mut value) = serde_json::from_slice::<Value>(&data_payload) else {
            return Err(ProviderError::Transport);
        };
        if value.is_object() && !jsonrpc_has_result(&value) && !jsonrpc_has_error(&value) {
            emit_raw_event(&raw_event, out);
            return Ok(());
        }

        let outcome =
            filter_upstream_json_response(&mut value, &self.config.method, &self.config.server);
        if outcome == FilterOutcome::Invalid {
            return Err(ProviderError::Transport);
        }
        let id_matches = self
            .config
            .expected_id
            .as_ref()
            .is_none_or(|expected| value.get("id") == Some(expected));
        if self.session_eligible.is_none() && id_matches {
            if jsonrpc_has_error(&value) {
                self.session_eligible = Some(false);
            } else if jsonrpc_has_result(&value) {
                self.session_eligible = Some(true);
            }
        }
        if outcome == FilterOutcome::Unchanged {
            emit_raw_event(&raw_event, out);
            return Ok(());
        }

        let Ok(serialized) = serde_json::to_vec(&value) else {
            return Err(ProviderError::Transport);
        };
        for line in trimmed.split(|&byte| byte == b'\n') {
            if sse_data_value(line).is_some() {
                continue;
            }
            out.extend_from_slice(line);
            out.push(b'\n');
        }
        out.extend_from_slice(b"data: ");
        out.extend_from_slice(&serialized);
        out.extend_from_slice(b"\n\n");
        Ok(())
    }
}

fn emit_raw_event(raw_event: &[u8], out: &mut Vec<u8>) {
    out.extend_from_slice(raw_event);
    out.push(b'\n');
}

async fn next_filtered_chunk<S>(
    upstream: &mut S,
    filter: &mut SseEventFilter,
) -> (Option<Result<Bytes, ProviderError>>, bool)
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Unpin,
{
    loop {
        match upstream.next().await {
            Some(Ok(chunk)) => match filter.feed(&chunk) {
                Ok(out) if !out.is_empty() => return (Some(Ok(Bytes::from(out))), false),
                Ok(_) => {}
                Err(err) => return (Some(Err(err)), true),
            },
            Some(Err(err)) => return (Some(Err(err)), true),
            None => {
                let item = match filter.finish() {
                    Ok(out) if !out.is_empty() => Some(Ok(Bytes::from(out))),
                    Ok(_) => None,
                    Err(err) => Some(Err(err)),
                };
                return (item, true);
            }
        }
    }
}

async fn peek_initialize_session<S>(
    upstream: &mut S,
    filter: &mut SseEventFilter,
    prefetched: &mut Vec<Result<Bytes, ProviderError>>,
    deadline: tokio::time::Instant,
    stall_timeout: Duration,
) -> bool
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Unpin,
{
    while filter.session_eligible.is_none() {
        let now = tokio::time::Instant::now();
        if now >= deadline {
            prefetched.push(Err(ProviderError::Timeout));
            return true;
        }
        let wait_until = (now + stall_timeout).min(deadline);
        match tokio::time::timeout_at(wait_until, next_filtered_chunk(upstream, filter)).await {
            Err(_) => {
                prefetched.push(Err(ProviderError::Timeout));
                return true;
            }
            Ok((Some(Ok(bytes)), eof)) => {
                prefetched.push(Ok(bytes));
                if eof {
                    return true;
                }
            }
            Ok((Some(Err(err)), _)) => {
                prefetched.push(Err(err));
                return true;
            }
            Ok((None, _)) => return true,
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discards_incomplete_trailing_sse_event_at_eof() {
        let server: McpServerTarget = serde_json::from_value(serde_json::json!({
            "id": "srv_1",
            "name": "demo",
            "url": "https://mcp.example.com",
            "auth_type": "none",
        }))
        .unwrap();
        let mut filter = SseEventFilter::new(SseResponseFilter {
            method: "initialize".to_owned(),
            expected_id: Some(serde_json::json!(1)),
            server,
        });
        let chunk = br#"data: {"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-11-25","capabilities":{}}}"#;
        assert!(filter.feed(chunk).unwrap().is_empty());
        assert!(filter.finish().unwrap().is_empty());
        assert_eq!(filter.session_eligible, None);
    }
}
