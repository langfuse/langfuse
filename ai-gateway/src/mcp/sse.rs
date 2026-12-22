use std::{borrow::Cow, collections::VecDeque, pin::Pin, sync::Arc, time::Duration};

use axum::{
    BoxError,
    body::Bytes,
    http::{HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use futures_util::{Stream, StreamExt, stream};
use serde_json::Value;
use tokio::sync::Semaphore;

use crate::{
    capture::{
        MAX_OUTPUT_CAPTURE_BYTES, RelayOutcome,
        sse::{BomStripper, SseDecoder, sse_data_value},
    },
    cpu::{CpuClass, CpuJob, CpuWork},
    inference::{InferenceService, MemoryReservation},
    resolution::ResolutionError,
    telemetry::McpObservationLevel,
    transport::{self, ProviderError, StreamObserver},
};

use super::{
    errors::apply_mcp_response_headers,
    legacy_session::{NegotiatedSource, is_genuine_protocol_mismatch},
    protocol::{extract_response_outcome, insert_modern_result_type, is_json_rpc_response_payload},
    proxy::MAX_MCP_RESPONSE_BYTES,
    telemetry::McpTelemetrySession,
};

pub(super) struct SseRelayConfig {
    pub(super) protocol_version: Option<&'static str>,
    pub(super) session_id: Option<HeaderValue>,
    pub(super) max_execution_time: Duration,
    pub(super) stall_timeout: Duration,
    pub(super) source: NegotiatedSource,
}

type SseOutcome = (bool, Option<String>, Option<Value>);

struct McpSseObserver {
    decoder: SseDecoder,
    status: StatusCode,
    include_content: bool,
    final_outcome: Option<SseOutcome>,
    telemetry_session: McpTelemetrySession,
    source: NegotiatedSource,
}

impl StreamObserver for McpSseObserver {
    fn push_bytes(&mut self, bytes: &[u8]) {
        let capture_telemetry = self.telemetry_session.is_active();
        if !capture_telemetry && self.source.cache.is_none() {
            return;
        }
        let status = self.status;
        // Bound SSE observation to the per-request fixed reservation cap.
        self.decoder
            .push(bytes, MAX_OUTPUT_CAPTURE_BYTES, |payload| {
                if let Some(cache) = self
                    .source
                    .cache
                    .take_if(|_| is_genuine_protocol_mismatch(self.source.era, status, payload))
                {
                    tokio::spawn(async move { cache.invalidate().await });
                }
                if capture_telemetry
                    && let Ok(mut value) = serde_json::from_slice::<Value>(payload)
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
        drop(self.source);
        self.telemetry_session
            .finish(Some(self.status.as_u16()), level, error_message, output);
    }
}

pub(super) fn upstream_sse_chunks(
    upstream: reqwest::Response,
) -> Pin<Box<dyn Stream<Item = Result<Bytes, ProviderError>> + Send + 'static>> {
    Box::pin(transport::upstream_chunks(upstream))
}

struct ResponseEndState {
    upstream: Pin<Box<dyn Stream<Item = reqwest::Result<Bytes>> + Send>>,
    decoder: SseDecoder,
    reservation: Option<MemoryReservation>,
    event_bytes: usize,
    ended: bool,
}

/// Ends an upstream SSE body once the JSON-RPC response matching `expected_id`
/// arrives, so buffering it does not wait on servers that keep the stream open.
/// The body fails with [`ResolutionError::Busy`] when the gateway is at capacity.
pub(super) fn end_after_json_rpc_response(
    upstream: reqwest::Response,
    expected_id: Option<Value>,
    budget: Arc<Semaphore>,
    cpu: CpuWork,
) -> reqwest::Response {
    let mut head = Response::new(());
    *head.status_mut() = upstream.status();
    *head.headers_mut() = upstream.headers().clone();
    let initial = ResponseEndState {
        upstream: Box::pin(upstream.bytes_stream()),
        decoder: SseDecoder::default(),
        reservation: None,
        event_bytes: 0,
        ended: false,
    };
    let body = stream::try_unfold(initial, move |mut state| {
        let expected_id = expected_id.clone();
        let budget = Arc::clone(&budget);
        let cpu = cpu.clone();
        async move {
            if state.ended {
                return Ok::<_, BoxError>(None);
            }
            let Some(chunk) = state.upstream.next().await.transpose()? else {
                return Ok(None);
            };
            state.event_bytes = state
                .event_bytes
                .saturating_add(chunk.len())
                .min(MAX_MCP_RESPONSE_BYTES);
            // The decoder holds the current event, and its payload is copied once to parse it.
            let needed = state.event_bytes.saturating_mul(2);
            match &mut state.reservation {
                Some(reservation) => reservation.try_reserve_body(needed, "mcp_response")?,
                None => {
                    state.reservation = Some(MemoryReservation::from_budget(
                        &budget,
                        needed,
                        "mcp_response",
                    )?);
                }
            }
            let mut payloads = Vec::new();
            state
                .decoder
                .push(&chunk, MAX_MCP_RESPONSE_BYTES, |payload| {
                    payloads.push(payload.to_vec());
                });
            if !payloads.is_empty() {
                state.event_bytes = 0;
                let len = payloads.iter().map(Vec::len).sum();
                state.ended = cpu
                    .run(CpuJob::ParseRequest, CpuClass::Standard, len, move || {
                        payloads.iter().any(|payload| {
                            is_json_rpc_response_payload(payload, expected_id.as_ref())
                        })
                    })
                    .await
                    .ok_or(ResolutionError::Busy)?;
            }
            Ok(Some((chunk, state)))
        }
    });
    head.map(|()| reqwest::Body::wrap_stream(body)).into()
}

pub(super) fn relay_sse_response(
    inference: &InferenceService,
    upstream: reqwest::Response,
    reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    config: SseRelayConfig,
) -> Response {
    let status = upstream.status();
    relay_sse_stream(
        inference,
        status,
        upstream_sse_chunks(upstream),
        reservation,
        telemetry_session,
        config,
    )
}

pub(super) fn relay_sse_stream<S, O>(
    inference: &InferenceService,
    status: StatusCode,
    upstream_chunks: S,
    owner: O,
    telemetry_session: McpTelemetrySession,
    config: SseRelayConfig,
) -> Response
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Send + Unpin + 'static,
    O: Send + 'static,
{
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
        source: config.source,
    };

    let body = if status.is_success() && observer.source.is_translation_required() {
        let translated = translate_sse_stream_to_modern(
            upstream_chunks,
            inference.memory_budget(),
            inference.cpu(),
        );
        transport::relay_observed_stream(
            translated,
            "mcp",
            deadline,
            remaining,
            config.stall_timeout,
            owner,
            observer,
        )
    } else {
        transport::relay_observed_stream(
            upstream_chunks,
            "mcp",
            deadline,
            remaining,
            config.stall_timeout,
            owner,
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
    apply_mcp_response_headers(headers, config.protocol_version, config.session_id);
    response
}

struct CompletedSseEvent {
    raw: Vec<u8>,
    terminated: bool,
    reservation: MemoryReservation,
}

impl AsRef<[u8]> for CompletedSseEvent {
    fn as_ref(&self) -> &[u8] {
        &self.raw
    }
}

struct ModernizeStreamState<S> {
    upstream: S,
    modernizer: SseLegacyModernizer,
    cpu: CpuWork,
    pending: VecDeque<CompletedSseEvent>,
    eof: bool,
}

async fn process_completed_sse_event(
    mut event: CompletedSseEvent,
    cpu: &CpuWork,
) -> Result<Bytes, ProviderError> {
    let event_len = event.raw.len();
    // Reserve worst-case transient scratch (`joined` + spliced JSON + rebuilt
    // multiline SSE frame) alongside `raw` (already reserved).
    let copy_headroom = event_len.saturating_mul(3).saturating_add(64);
    event
        .reservation
        .try_reserve_additional(copy_headroom, "mcp_sse_modernize")
        .map_err(|_| ProviderError::Transport)?;
    // The event owns its permits through CPU work, cancellation and delivery
    // until downstream drops the last copy of the frame.
    cpu.run(
        CpuJob::ParseRequest,
        CpuClass::Standard,
        event_len,
        move || {
            event.raw = transform_sse_event_bytes(event.raw, event.terminated);
            Bytes::from_owner(event)
        },
    )
    .await
    .ok_or(ProviderError::Transport)
}

/// Streams SSE chunks live while injecting `"resultType": "complete"` into
/// legacy JSON-RPC `result` events for modern 2026-07-28 clients. Every
/// buffered event is charged to the shared memory budget, large-event parsing
/// runs through `CpuWork`, and `&RawValue` splicing preserves large numbers.
fn translate_sse_stream_to_modern<S>(
    upstream: S,
    budget: Arc<Semaphore>,
    cpu: CpuWork,
) -> impl Stream<Item = Result<Bytes, ProviderError>> + Send + 'static
where
    S: Stream<Item = Result<Bytes, ProviderError>> + Send + Unpin + 'static,
{
    let initial = ModernizeStreamState {
        upstream,
        modernizer: SseLegacyModernizer::new(budget),
        cpu,
        pending: VecDeque::new(),
        eof: false,
    };
    stream::try_unfold(initial, |mut state| async move {
        loop {
            if let Some(event) = state.pending.pop_front() {
                let bytes = process_completed_sse_event(event, &state.cpu).await?;
                return Ok(Some((bytes, state)));
            }
            if state.eof {
                return Ok(None);
            }
            if let Some(chunk) = state.upstream.next().await {
                state.modernizer.push(&chunk?, &mut state.pending)?;
            } else {
                state.eof = true;
                state.modernizer.finish(&mut state.pending)?;
            }
        }
    })
}

/// Single-buffer SSE event framer with immediate `\r` / `\n` dispatch (matching
/// WHATWG `EventSource` and `capture/sse.rs`) and per-event memory admission.
struct SseLegacyModernizer {
    budget: Arc<Semaphore>,
    event_reservation: Option<MemoryReservation>,
    bom: BomStripper,
    event_raw: Vec<u8>,
    line_start: usize,
    skip_lf: bool,
}

impl SseLegacyModernizer {
    fn new(budget: Arc<Semaphore>) -> Self {
        Self {
            budget,
            event_reservation: None,
            bom: BomStripper::default(),
            event_raw: Vec::new(),
            line_start: 0,
            skip_lf: false,
        }
    }

    fn reserve_buffered(&mut self, needed: usize) -> Result<(), ProviderError> {
        if needed > MAX_MCP_RESPONSE_BYTES {
            return Err(ProviderError::Transport);
        }
        if needed == 0 {
            return Ok(());
        }
        let target_capacity = if needed <= self.event_raw.capacity() {
            self.event_raw.capacity()
        } else {
            let grown = needed
                .checked_next_power_of_two()
                .unwrap_or(MAX_MCP_RESPONSE_BYTES)
                .min(MAX_MCP_RESPONSE_BYTES);
            grown.max(needed)
        };
        let charged_bytes = target_capacity.saturating_add(size_of::<CompletedSseEvent>());
        if let Some(res) = self.event_reservation.as_mut() {
            res.try_reserve_body(charged_bytes, "mcp_sse_modernize")
                .map_err(|_| ProviderError::Transport)?;
        } else {
            self.event_reservation = Some(
                MemoryReservation::from_budget(&self.budget, charged_bytes, "mcp_sse_modernize")
                    .map_err(|_| ProviderError::Transport)?,
            );
        }
        if target_capacity > self.event_raw.capacity() {
            self.event_raw
                .try_reserve_exact(target_capacity - self.event_raw.len())
                .map_err(|_| ProviderError::Transport)?;
        }
        Ok(())
    }

    fn emit_event(
        &mut self,
        terminated: bool,
        out: &mut VecDeque<CompletedSseEvent>,
    ) -> Result<(), ProviderError> {
        let reservation = self
            .event_reservation
            .take()
            .ok_or(ProviderError::Transport)?;
        out.push_back(CompletedSseEvent {
            raw: std::mem::take(&mut self.event_raw),
            terminated,
            reservation,
        });
        self.line_start = 0;
        Ok(())
    }

    fn push(
        &mut self,
        chunk: &[u8],
        out: &mut VecDeque<CompletedSseEvent>,
    ) -> Result<(), ProviderError> {
        let (prefix, rest) = self.bom.strip(chunk);
        if !prefix.is_empty() {
            self.push_bytes(prefix, out)?;
        }
        self.push_bytes(rest, out)
    }

    fn push_bytes(
        &mut self,
        chunk: &[u8],
        out: &mut VecDeque<CompletedSseEvent>,
    ) -> Result<(), ProviderError> {
        let mut i = 0;
        while let Some(rest) = chunk.get(i..) {
            let Some(&first) = rest.first() else {
                break;
            };
            if self.skip_lf {
                self.skip_lf = false;
                if first == b'\n' {
                    i += 1;
                    continue;
                }
            }
            match first {
                b'\r' | b'\n' => {
                    let is_blank = self.line_start == self.event_raw.len();
                    let next_len = self.event_raw.len().saturating_add(1);
                    self.reserve_buffered(next_len)?;
                    self.event_raw.push(b'\n');
                    self.skip_lf = first == b'\r';
                    if is_blank {
                        self.emit_event(true, out)?;
                    } else {
                        self.line_start = self.event_raw.len();
                    }
                    i += 1;
                }
                _ => {
                    let seg_len = rest
                        .iter()
                        .position(|&b| b == b'\n' || b == b'\r')
                        .unwrap_or(rest.len());
                    let next_len = self.event_raw.len().saturating_add(seg_len);
                    self.reserve_buffered(next_len)?;
                    if let Some(seg) = rest.get(..seg_len) {
                        self.event_raw.extend_from_slice(seg);
                    }
                    i += seg_len;
                }
            }
        }
        Ok(())
    }

    fn finish(&mut self, out: &mut VecDeque<CompletedSseEvent>) -> Result<(), ProviderError> {
        let partial_bom = self.bom.flush_partial();
        if !partial_bom.is_empty() {
            self.push_bytes(partial_bom, out)?;
        }
        if !self.event_raw.is_empty() {
            self.emit_event(false, out)?;
        }
        Ok(())
    }
}

fn transform_sse_event_bytes(raw: Vec<u8>, terminated: bool) -> Vec<u8> {
    let Ok(text) = std::str::from_utf8(&raw) else {
        return raw;
    };
    let mut single_data: Option<&str> = None;
    let mut joined_data: Option<String> = None;
    for line in text.split('\n') {
        if line.is_empty() {
            continue;
        }
        let Some(value) = sse_data_value(line.as_bytes()).and_then(|v| std::str::from_utf8(v).ok())
        else {
            continue;
        };
        if let Some(buf) = joined_data.as_mut() {
            buf.push('\n');
            buf.push_str(value);
        } else if let Some(first) = single_data {
            let mut buf = String::with_capacity(raw.len());
            buf.push_str(first);
            buf.push('\n');
            buf.push_str(value);
            joined_data = Some(buf);
        } else {
            single_data = Some(value);
        }
    }
    let payload: Cow<'_, str> = match (joined_data, single_data) {
        (Some(buf), _) => Cow::Owned(buf),
        (None, Some(single)) => Cow::Borrowed(single),
        (None, None) => return raw,
    };
    let Some(rewritten) = insert_modern_result_type(payload.as_bytes()) else {
        return raw;
    };
    let mut rebuilt = Vec::with_capacity(raw.len().saturating_add(64));
    for line in text.split('\n') {
        if line.is_empty() || sse_data_value(line.as_bytes()).is_some() {
            continue;
        }
        rebuilt.extend_from_slice(line.as_bytes());
        rebuilt.push(b'\n');
    }
    for json_line in rewritten.split(|&b| b == b'\n') {
        rebuilt.extend_from_slice(b"data: ");
        rebuilt.extend_from_slice(json_line);
        rebuilt.push(b'\n');
    }
    if terminated {
        rebuilt.push(b'\n');
    }
    rebuilt
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sse_legacy_modernizer_handles_multiline_bom_bare_cr_and_memory_budget() {
        let budget = Arc::new(Semaphore::new(64 * 1024));
        let mut modernizer = SseLegacyModernizer::new(Arc::clone(&budget));
        let mut pending = VecDeque::new();

        // Stream-start BOM + notification passes through intact.
        let notif = b"\xEF\xBB\xBFevent: message\r\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{\"progress\":1}}\r\n\r\n";
        modernizer.push(notif, &mut pending).unwrap();
        let ev1 = pending.pop_front().unwrap();
        assert_eq!(
            transform_sse_event_bytes(ev1.raw, ev1.terminated),
            b"event: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\",\"params\":{\"progress\":1}}\n\n",
        );
        drop(ev1.reservation);

        // Pretty-printed multiline SSE data with bare-CR `\r\r` boundary at end
        // of chunk dispatches immediately and prefixes every output line with `data: `.
        let multiline = b"id: 42\rdata: {\rdata:   \"jsonrpc\": \"2.0\",\rdata:   \"id\": 1,\rdata:   \"result\": {\rdata:     \"big\": 12345678901234567890123,\rdata:     \"content\": [{\"type\": \"text\", \"text\": \"ok\"}]\rdata:   }\rdata: }\r\r";
        modernizer.push(multiline, &mut pending).unwrap();
        let ev2 = pending.pop_front().unwrap();
        assert!(ev2.terminated);
        let transformed = transform_sse_event_bytes(ev2.raw, ev2.terminated);
        drop(ev2.reservation);
        assert_eq!(budget.available_permits(), 64 * 1024);

        let text = std::str::from_utf8(&transformed).unwrap();
        assert!(text.starts_with("id: 42\n"));
        assert!(text.ends_with("\n\n"));
        let mut rejoined = Vec::new();
        for line in text.trim_end_matches("\n\n").lines() {
            if line == "id: 42" {
                continue;
            }
            let payload = line
                .strip_prefix("data: ")
                .expect("every multiline JSON line must have a data: prefix");
            rejoined.push(payload);
        }
        let json_str = rejoined.join("\n");
        assert!(json_str.contains("12345678901234567890123"));
        let val: Value = serde_json::from_str(&json_str).unwrap();
        assert_eq!(val["result"]["resultType"], "complete");
        assert_eq!(val["result"]["content"][0]["text"], "ok");

        // Tight memory budget rejects events that exceed available permits.
        let tiny_budget = Arc::new(Semaphore::new(16));
        let mut constrained = SseLegacyModernizer::new(tiny_budget);
        let mut tiny_out = VecDeque::new();
        assert!(matches!(
            constrained.push(
                b"data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n",
                &mut tiny_out
            ),
            Err(ProviderError::Transport)
        ));
    }
}
