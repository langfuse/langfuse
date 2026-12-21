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
    telemetry::McpObservationLevel,
    transport::{self, ProviderError, StreamObserver},
};

use super::{
    errors::apply_mcp_response_headers, protocol::extract_response_outcome,
    telemetry::McpTelemetrySession,
};

pub(super) struct SseRelayConfig {
    pub(super) protocol_version: Option<&'static str>,
    pub(super) session_id: Option<HeaderValue>,
    pub(super) max_execution_time: Duration,
    pub(super) stall_timeout: Duration,
    pub(super) on_finish: Option<Box<dyn FnOnce() + Send>>,
}

type SseOutcome = (bool, Option<String>, Option<Value>);

struct OnDrop(Option<Box<dyn FnOnce() + Send>>);

impl Drop for OnDrop {
    fn drop(&mut self) {
        if let Some(callback) = self.0.take() {
            callback();
        }
    }
}

struct McpSseObserver {
    decoder: SseDecoder,
    status: StatusCode,
    include_content: bool,
    final_outcome: Option<SseOutcome>,
    telemetry_session: McpTelemetrySession,
    on_finish: OnDrop,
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
        drop(self.on_finish);
        self.telemetry_session
            .finish(Some(self.status.as_u16()), level, error_message, output);
    }
}

pub(super) fn relay_sse_response(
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
        on_finish: OnDrop(config.on_finish),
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
    apply_mcp_response_headers(headers, config.protocol_version, config.session_id);
    response
}
