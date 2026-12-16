use std::{
    collections::VecDeque,
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    body::Bytes,
    http::{HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use futures_util::{Stream, StreamExt, future::Either};
use serde_json::Value;

use crate::{
    capture::{MAX_OUTPUT_CAPTURE_BYTES, RelayOutcome, sse::SseDecoder},
    inference::MemoryReservation,
    resolution::McpServerTarget,
    telemetry::McpObservationLevel,
    transport::{self, ProviderError, StreamObserver},
};

use super::{
    errors::apply_mcp_response_headers,
    protocol::{extract_response_outcome, filter_upstream_json_response},
    telemetry::McpTelemetrySession,
};

const MAX_FILTERED_SSE_EVENT_BYTES: usize = 16 * 1024 * 1024;

pub(super) struct SseResponseFilter {
    pub(super) method: String,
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
        Some(filter) => {
            let inspect_session = filter.method == "initialize" && session_id.is_some();
            let mut filtered = FilteredSseStream::new(upstream_chunks, filter);
            if inspect_session {
                filtered
                    .peek_until_first_json_event(deadline, config.stall_timeout)
                    .await;
                if filtered.first_event != FirstEventState::Result {
                    session_id = None;
                }
            }
            Either::Right(filtered)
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

#[derive(Clone, Copy, PartialEq, Eq)]
enum FirstEventState {
    Pending,
    Result,
    Error,
}

struct FilteredSseStream<S> {
    inner: Pin<Box<S>>,
    filter: SseResponseFilter,
    event_lines: Vec<Vec<u8>>,
    current_line: Vec<u8>,
    buffered_bytes: usize,
    skip_lf: bool,
    first_event: FirstEventState,
    pending: VecDeque<Result<Bytes, ProviderError>>,
    finished: bool,
}

impl<S> FilteredSseStream<S> {
    fn new(inner: S, filter: SseResponseFilter) -> Self {
        Self {
            inner: Box::pin(inner),
            filter,
            event_lines: Vec::new(),
            current_line: Vec::new(),
            buffered_bytes: 0,
            skip_lf: false,
            first_event: FirstEventState::Pending,
            pending: VecDeque::new(),
            finished: false,
        }
    }

    fn push_bytes(&mut self, bytes: &[u8]) -> Result<(), ProviderError> {
        let mut out = Vec::new();
        for &byte in bytes {
            if self.skip_lf {
                self.skip_lf = false;
                if byte == b'\n' {
                    continue;
                }
            }
            if byte == b'\r' || byte == b'\n' {
                self.skip_lf = byte == b'\r';
                if self.current_line.is_empty() {
                    self.flush_event(&mut out)?;
                } else {
                    self.event_lines
                        .push(std::mem::take(&mut self.current_line));
                }
            } else {
                if self.buffered_bytes >= MAX_FILTERED_SSE_EVENT_BYTES {
                    return Err(ProviderError::Transport);
                }
                self.current_line.push(byte);
                self.buffered_bytes += 1;
            }
        }
        if !out.is_empty() {
            self.pending.push_back(Ok(Bytes::from(out)));
        }
        Ok(())
    }

    fn finish_eof(&mut self) -> Result<(), ProviderError> {
        if !self.current_line.is_empty() {
            self.event_lines
                .push(std::mem::take(&mut self.current_line));
        }
        if !self.event_lines.is_empty() {
            let mut out = Vec::new();
            self.flush_event(&mut out)?;
            if !out.is_empty() {
                self.pending.push_back(Ok(Bytes::from(out)));
            }
        }
        Ok(())
    }

    fn flush_event(&mut self, out: &mut Vec<u8>) -> Result<(), ProviderError> {
        self.buffered_bytes = 0;
        let lines = std::mem::take(&mut self.event_lines);
        if lines.is_empty() {
            out.push(b'\n');
            return Ok(());
        }

        let mut data_payload = Vec::new();
        let mut has_data = false;
        for line in &lines {
            if let Some(value) = line
                .strip_prefix(b"data:")
                .map(|value| value.strip_prefix(b" ").unwrap_or(value))
            {
                if has_data {
                    data_payload.push(b'\n');
                }
                data_payload.extend_from_slice(value);
                has_data = true;
            } else if line.as_slice() == b"data" {
                if has_data {
                    data_payload.push(b'\n');
                }
                has_data = true;
            }
        }

        if !has_data {
            emit_raw_lines(&lines, out);
            return Ok(());
        }

        let Ok(mut value) = serde_json::from_slice::<Value>(&data_payload) else {
            return Err(ProviderError::Transport);
        };
        let modified =
            filter_upstream_json_response(&mut value, &self.filter.method, &self.filter.server);
        if self.first_event == FirstEventState::Pending {
            if value.get("error").is_some() {
                self.first_event = FirstEventState::Error;
            } else if value.get("result").is_some() {
                self.first_event = FirstEventState::Result;
            }
        }
        if !modified {
            emit_raw_lines(&lines, out);
            return Ok(());
        }

        let Ok(serialized) = serde_json::to_vec(&value) else {
            return Err(ProviderError::Transport);
        };
        for line in &lines {
            if line.starts_with(b"data:") || line.as_slice() == b"data" {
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

fn emit_raw_lines(lines: &[Vec<u8>], out: &mut Vec<u8>) {
    for line in lines {
        out.extend_from_slice(line);
        out.push(b'\n');
    }
    out.push(b'\n');
}

impl<S> FilteredSseStream<S>
where
    S: Stream<Item = Result<Bytes, ProviderError>>,
{
    async fn peek_until_first_json_event(
        &mut self,
        deadline: tokio::time::Instant,
        stall_timeout: Duration,
    ) {
        let mut peeked_bytes = 0usize;
        while self.first_event == FirstEventState::Pending && !self.finished {
            let now = tokio::time::Instant::now();
            if now >= deadline {
                self.finished = true;
                self.pending.push_back(Err(ProviderError::Timeout));
                return;
            }
            let wait_until = (now + stall_timeout).min(deadline);
            match tokio::time::timeout_at(wait_until, self.inner.as_mut().next()).await {
                Err(_) => {
                    self.finished = true;
                    self.pending.push_back(Err(ProviderError::Timeout));
                    return;
                }
                Ok(Some(Ok(chunk))) => {
                    peeked_bytes = peeked_bytes.saturating_add(chunk.len());
                    if peeked_bytes > MAX_FILTERED_SSE_EVENT_BYTES {
                        self.finished = true;
                        self.pending.push_back(Err(ProviderError::Transport));
                        return;
                    }
                    if let Err(err) = self.push_bytes(&chunk) {
                        self.finished = true;
                        self.pending.push_back(Err(err));
                        return;
                    }
                }
                Ok(Some(Err(err))) => {
                    self.finished = true;
                    self.pending.push_back(Err(err));
                    return;
                }
                Ok(None) => {
                    self.finished = true;
                    if let Err(err) = self.finish_eof() {
                        self.pending.push_back(Err(err));
                    }
                    return;
                }
            }
        }
    }
}

impl<S> Stream for FilteredSseStream<S>
where
    S: Stream<Item = Result<Bytes, ProviderError>>,
{
    type Item = Result<Bytes, ProviderError>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        loop {
            if let Some(item) = self.pending.pop_front() {
                return Poll::Ready(Some(item));
            }
            if self.finished {
                return Poll::Ready(None);
            }
            match self.inner.as_mut().poll_next(cx) {
                Poll::Pending => return Poll::Pending,
                Poll::Ready(Some(Ok(chunk))) => {
                    if let Err(err) = self.push_bytes(&chunk) {
                        self.finished = true;
                        return Poll::Ready(Some(Err(err)));
                    }
                }
                Poll::Ready(Some(Err(err))) => {
                    self.finished = true;
                    return Poll::Ready(Some(Err(err)));
                }
                Poll::Ready(None) => {
                    self.finished = true;
                    if let Err(err) = self.finish_eof() {
                        return Poll::Ready(Some(Err(err)));
                    }
                }
            }
        }
    }
}
