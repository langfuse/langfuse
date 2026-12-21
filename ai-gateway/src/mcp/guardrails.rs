//! MCP `tools/call` guardrail evaluation for request arguments and buffered or
//! streamed (SSE) JSON-RPC responses.
use std::sync::{Arc, Mutex, PoisonError};

use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{Value, json, value::RawValue};

use crate::{
    capture::{MAX_INPUT_CAPTURE_BYTES, MAX_OUTPUT_CAPTURE_BYTES, RelayOutcome},
    correlation::RequestCorrelation,
    guardrails::{
        BlockReason, Finding, Guardrail, GuardrailLocation, GuardrailRejection, Guardrails,
        fail_closed_response_outcome, spec, text::Speaker,
    },
    inference::{InferenceService, MemoryReservation},
    observability::{ErrorOrigin, RequestObservation},
    resolution::{McpResolvedContext, ResolutionError},
    telemetry::McpObservationLevel,
    transport::{self, ProviderError, StreamObserver},
};

use super::{
    errors::{
        JSONRPC_INTERNAL_ERROR, accepted_response, apply_mcp_response_headers, json_mcp_response,
        resolution_error_response,
    },
    legacy_session::{NegotiatedSource, is_genuine_protocol_mismatch},
    protocol::{
        JSONRPC_INVALID_PARAMS, McpProtocolEra, ParsedMcpRequest, extract_response_outcome,
        jsonrpc_error,
    },
    protocol_cache::SourceProtocolCache,
    proxy::MAX_MCP_RESPONSE_BYTES,
    sse::{SseRelayConfig, translate_sse_stream_to_modern},
    telemetry::McpTelemetrySession,
};

const UTF8_BOM: [u8; 3] = [0xEF, 0xBB, 0xBF];

static MCP_TOOLS_CALL_REQUEST_NODE: spec::Node = spec::Object::new(&[(
    "params",
    spec::Object::new(&[("arguments", spec::strings(spec::LEAF))])
        .strict()
        .node(),
)])
.strict()
.node();

static MCP_CONTENT_DEFAULT: spec::Object = spec::Object::new(&[("text", spec::text(spec::LEAF))]);

static MCP_CONTENT_ITEM: spec::Node = spec::Object::new(&[])
    .strict()
    .by(
        "type",
        &[
            (
                "text",
                spec::Object::new(&[("text", spec::text(spec::LEAF))]),
            ),
            ("image", spec::Object::new(&[])),
            ("audio", spec::Object::new(&[])),
            (
                "resource",
                spec::Object::new(&[(
                    "resource",
                    spec::Object::new(&[("text", spec::text(spec::LEAF))])
                        .strict()
                        .node(),
                )]),
            ),
            (
                "resource_link",
                spec::Object::new(&[
                    ("name", spec::text(spec::LEAF)),
                    ("title", spec::text(spec::LEAF)),
                    ("description", spec::text(spec::LEAF)),
                ]),
            ),
        ],
        Some(&MCP_CONTENT_DEFAULT),
    )
    .node();

static MCP_TOOLS_CALL_RESPONSE_NODE: spec::Node = spec::Object::new(&[
    (
        "result",
        spec::Object::new(&[
            ("content", spec::each(&MCP_CONTENT_ITEM)),
            ("structuredContent", spec::strings(spec::LEAF)),
        ])
        .strict()
        .node(),
    ),
    (
        "error",
        spec::Object::new(&[
            ("message", spec::text(spec::LEAF)),
            ("data", spec::strings(spec::LEAF)),
        ])
        .strict()
        .node(),
    ),
])
.strict()
.node();

pub(super) fn has_active_request_guardrails(method: &str, resolved: &McpResolvedContext) -> bool {
    method == "tools/call" && resolved.guardrails().iter().any(Guardrail::is_active)
}

pub(super) fn has_active_response_guardrails(
    method: &str,
    status: StatusCode,
    resolved: &McpResolvedContext,
) -> bool {
    method == "tools/call"
        && status.is_success()
        && resolved
            .response_guardrails()
            .iter()
            .any(Guardrail::is_active)
}

pub(super) fn guardrail_rejection_jsonrpc_body(
    rejection: &GuardrailRejection,
    request_id: &Value,
    server_name: &str,
    tool_name: &str,
) -> Value {
    let rpc_code = if rejection.error_origin() == ErrorOrigin::Client {
        JSONRPC_INVALID_PARAMS
    } else {
        JSONRPC_INTERNAL_ERROR
    };
    jsonrpc_error(
        request_id,
        rpc_code,
        rejection.message(),
        Some(json!({
            "code": rejection.error_code(),
            "type": rejection.error_type(),
            "server": server_name,
            "tool": tool_name,
        })),
    )
}

pub(super) fn guardrail_rejection_response(
    rejection: &GuardrailRejection,
    request_id: &Value,
    server_name: &str,
    tool_name: &str,
    protocol_version: Option<&'static str>,
    session_id: Option<HeaderValue>,
    observation: &RequestObservation,
) -> Response {
    observation.record_error(rejection.error_origin(), rejection.error_code());
    let body = guardrail_rejection_jsonrpc_body(rejection, request_id, server_name, tool_name);
    let mut response = json_mcp_response(StatusCode::OK, body, protocol_version);
    apply_mcp_response_headers(response.headers_mut(), None, session_id);
    response
}

#[derive(Deserialize)]
struct ParamsEnvelope {
    #[serde(default)]
    params: Option<Box<RawValue>>,
}

fn extract_params_for_telemetry(body: &[u8]) -> Option<Box<RawValue>> {
    if body.len() > MAX_INPUT_CAPTURE_BYTES {
        return None;
    }
    serde_json::from_slice::<ParamsEnvelope>(body)
        .ok()
        .and_then(|envelope| envelope.params)
}

/// Evaluates request guardrails on an MCP `tools/call` payload before forwarding
/// upstream. Returns `Ok((possibly_redacted_body, reservations))` on allow or
/// `Err(response)` when a guardrail blocks or capacity is exhausted.
pub(super) async fn check_request_guardrails(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    forward_body: Bytes,
    telemetry_session: &mut McpTelemetrySession,
    correlation: &RequestCorrelation,
) -> Result<(Bytes, Vec<MemoryReservation>), Box<(Response, String)>> {
    if !has_active_request_guardrails(&parsed.method, resolved) {
        return Ok((forward_body, Vec::new()));
    }
    let chunks = vec![forward_body.clone()];
    let outcome = match inference
        .guardrails()
        .check_json_payload(
            &MCP_TOOLS_CALL_REQUEST_NODE,
            resolved.guardrails(),
            resolved.attribution().organization_id().as_str(),
            GuardrailLocation::Request,
            Speaker::User,
            chunks,
            incoming_headers,
            correlation.observation(),
        )
        .await
    {
        Ok(outcome) => outcome,
        Err(error) => {
            let response = resolution_error_response(error, correlation);
            return Err(Box::new((
                response,
                "Failed to evaluate MCP request guardrails".to_owned(),
            )));
        }
    };

    let rejection = outcome.rejection();
    let (findings, rewritten, reservations) = outcome.into_response_parts();
    telemetry_session.record_guardrails(findings);

    if let Some(rejection) = rejection {
        telemetry_session.record_guardrail_error(rejection.error_origin(), rejection.error_code());
        if parsed.is_notification() {
            return Err(Box::new((
                accepted_response(parsed.protocol_version, None),
                rejection.message().to_owned(),
            )));
        }
        let response = guardrail_rejection_response(
            &rejection,
            parsed.id.as_ref().unwrap_or(&Value::Null),
            resolved.server().name(),
            parsed.target_name.as_deref().unwrap_or(""),
            parsed.protocol_version,
            None,
            correlation.observation(),
        );
        return Err(Box::new((response, rejection.message().to_owned())));
    }

    let next_body = if let Some(rewritten) = rewritten {
        if telemetry_session.is_full_ingestion() {
            telemetry_session.set_input(extract_params_for_telemetry(&rewritten));
        }
        rewritten
    } else {
        if telemetry_session.is_full_ingestion()
            && resolved
                .guardrails()
                .iter()
                .any(Guardrail::is_input_rewriting)
        {
            telemetry_session.set_input(extract_params_for_telemetry(&forward_body));
        }
        forward_body
    };
    Ok((next_body, reservations))
}

/// Evaluates response guardrails on a buffered JSON `tools/call` response.
#[expect(
    clippy::too_many_arguments,
    reason = "evaluates MCP tools/call buffered response guardrails with telemetry and headers"
)]
pub(super) async fn check_buffered_response_guardrails(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    upstream_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    body_bytes: Vec<u8>,
    session_id: Option<HeaderValue>,
    telemetry_session: &mut McpTelemetrySession,
    correlation: &RequestCorrelation,
) -> Result<(Vec<u8>, Vec<MemoryReservation>), Box<(Response, String)>> {
    let outcome = if transport::identity_encoding(upstream_headers) {
        let body = Bytes::from(body_bytes);
        let outcome = match inference
            .guardrails()
            .check_json_payload(
                &MCP_TOOLS_CALL_RESPONSE_NODE,
                resolved.response_guardrails(),
                resolved.attribution().organization_id().as_str(),
                GuardrailLocation::Response,
                Speaker::Tool,
                vec![body.clone()],
                incoming_headers,
                correlation.observation(),
            )
            .await
        {
            Ok(outcome) => outcome,
            Err(error) => {
                let response = resolution_error_response(error, correlation);
                return Err(Box::new((
                    response,
                    "Failed to evaluate MCP response guardrails".to_owned(),
                )));
            }
        };
        let rejection = outcome.rejection();
        let (findings, rewritten, reservations) = outcome.into_response_parts();
        telemetry_session.record_guardrails(findings);
        if let Some(rejection) = rejection {
            telemetry_session
                .record_guardrail_error(rejection.error_origin(), rejection.error_code());
            let response = guardrail_rejection_response(
                &rejection,
                parsed.id.as_ref().unwrap_or(&Value::Null),
                resolved.server().name(),
                parsed.target_name.as_deref().unwrap_or(""),
                parsed.protocol_version,
                session_id,
                correlation.observation(),
            );
            return Err(Box::new((response, rejection.message().to_owned())));
        }
        let final_bytes = match rewritten {
            Some(rewritten) => Vec::from(rewritten),
            None => Vec::from(body),
        };
        return Ok((final_bytes, reservations));
    } else {
        correlation.observation().record_guardrails_evaluated();
        fail_closed_response_outcome(resolved.response_guardrails(), BlockReason::Unreadable)
    };

    let rejection = outcome.rejection();
    let (findings, _, reservations) = outcome.into_response_parts();
    telemetry_session.record_guardrails(findings);
    if let Some(rejection) = rejection {
        telemetry_session.record_guardrail_error(rejection.error_origin(), rejection.error_code());
        let response = guardrail_rejection_response(
            &rejection,
            parsed.id.as_ref().unwrap_or(&Value::Null),
            resolved.server().name(),
            parsed.target_name.as_deref().unwrap_or(""),
            parsed.protocol_version,
            session_id,
            correlation.observation(),
        );
        return Err(Box::new((response, rejection.message().to_owned())));
    }
    Ok((body_bytes, reservations))
}

/// Evaluates fail-closed response guardrails when a buffered upstream response
/// exceeds `MAX_MCP_RESPONSE_BYTES`. Returns `Some((response, message))` if a
/// guardrail blocks, or `None` when only `LOG` guardrails matched (letting the
/// caller fall through to the normal read-error response after recording findings).
pub(super) fn handle_oversized_buffered_response_guardrails(
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    session_id: Option<HeaderValue>,
    telemetry_session: &mut McpTelemetrySession,
    correlation: &RequestCorrelation,
) -> Option<(Response, String)> {
    correlation.observation().record_guardrails_evaluated();
    let outcome =
        fail_closed_response_outcome(resolved.response_guardrails(), BlockReason::InputTooLarge);
    let rejection = outcome.rejection();
    let findings = outcome.into_findings();
    telemetry_session.record_guardrails(findings);
    let rejection = rejection?;
    telemetry_session.record_guardrail_error(rejection.error_origin(), rejection.error_code());
    let response = guardrail_rejection_response(
        &rejection,
        parsed.id.as_ref().unwrap_or(&Value::Null),
        resolved.server().name(),
        parsed.target_name.as_deref().unwrap_or(""),
        parsed.protocol_version,
        session_id,
        correlation.observation(),
    );
    Some((response, rejection.message().to_owned()))
}

#[derive(Default)]
struct GuardedSseTelemetryState {
    final_outcome: Option<(bool, Option<String>, Option<Value>)>,
    findings: Vec<Finding>,
    guardrail_error: Option<(ErrorOrigin, &'static str)>,
    guardrail_block_message: Option<String>,
    passthrough: bool,
}

struct GuardedMcpSseObserver {
    status: StatusCode,
    state: Arc<Mutex<GuardedSseTelemetryState>>,
    telemetry_session: McpTelemetrySession,
    source: NegotiatedSource,
}

impl StreamObserver for GuardedMcpSseObserver {
    fn push_bytes(&mut self, _bytes: &[u8]) {}

    fn finish(mut self, outcome: RelayOutcome) {
        let state = std::mem::take(&mut *self.state.lock().unwrap_or_else(PoisonError::into_inner));
        self.telemetry_session.record_guardrails(state.findings);
        if let Some((origin, code)) = state.guardrail_error {
            self.telemetry_session.record_guardrail_error(origin, code);
        }

        let http_is_error = self.status.is_client_error() || self.status.is_server_error();
        let has_rpc_outcome = state.final_outcome.is_some();
        let (rpc_is_error, rpc_error_message, output) =
            state.final_outcome.unwrap_or((false, None, None));

        let (level, error_message, recorded_output) = if let Some(block_message) =
            state.guardrail_block_message
        {
            (McpObservationLevel::Error, Some(block_message), None)
        } else {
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
                RelayOutcome::Eof if !http_is_error && !has_rpc_outcome && !state.passthrough => (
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
            (level, error_message, output)
        };

        drop(self.source);
        self.telemetry_session.finish(
            Some(self.status.as_u16()),
            level,
            error_message,
            recorded_output,
        );
    }
}

/// Streams an MCP `tools/call` SSE response while passing priming, keepalive,
/// and JSON-RPC notification frames (such as `notifications/progress`) through
/// live and unchanged, and scanning every JSON-RPC response (or unreadable
/// `data:` frame) through the active response guardrails before emitting it.
#[expect(
    clippy::too_many_arguments,
    reason = "relays a guarded MCP SSE stream with guardrails, telemetry, session cleanup, and correlation"
)]
pub(super) fn relay_guarded_sse_response(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    upstream: reqwest::Response,
    reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    config: SseRelayConfig,
    correlation: &RequestCorrelation,
) -> Response {
    let status = upstream.status();
    if !transport::identity_encoding(upstream.headers()) {
        return handle_non_identity_sse_guardrails(
            inference,
            resolved,
            parsed,
            upstream,
            reservation,
            telemetry_session,
            config,
            correlation,
        );
    }

    correlation.observation().record_guardrails_evaluated();

    let remaining = config
        .max_execution_time
        .saturating_sub(telemetry_session.started().elapsed());
    let deadline = tokio::time::Instant::now() + remaining;
    let include_content = telemetry_session.is_full_ingestion();
    let telemetry_state = Arc::new(Mutex::new(GuardedSseTelemetryState::default()));

    let translate_result = status.is_success() && config.source.is_translation_required();
    let mut source = config.source;
    let protocol_cache = source.cache.take().map(|cache| (source.era, cache));
    let observer = GuardedMcpSseObserver {
        status,
        state: Arc::clone(&telemetry_state),
        telemetry_session,
        source,
    };

    let driver = GuardedSseDriver {
        upstream: Box::pin(upstream.bytes_stream()),
        framer: SseEventFramer::new(Arc::clone(inference.guardrails().memory_budget())),
        pending_out: std::collections::VecDeque::new(),
        guardrails: inference.guardrails().clone(),
        response_guardrails: resolved.response_guardrails().into(),
        organization_id: resolved.attribution().organization_id().as_str().to_owned(),
        incoming_headers: incoming_headers.clone(),
        observation: correlation.observation().clone(),
        server_name: resolved.server().name().to_owned(),
        tool_name: parsed.target_name.clone().unwrap_or_default(),
        request_id: parsed.id.clone().unwrap_or(Value::Null),
        include_content,
        telemetry_state,
        status,
        protocol_cache,
        passthrough: false,
        done: false,
    };

    let guarded_stream = futures_util::stream::unfold(driver, |mut driver| async move {
        driver.next_item().await.map(|item| (item, driver))
    });

    let body = if translate_result {
        let translated = translate_sse_stream_to_modern(
            Box::pin(guarded_stream),
            inference.memory_budget(),
            inference.cpu(),
        );
        transport::relay_observed_stream(
            translated,
            "mcp",
            deadline,
            remaining,
            config.stall_timeout,
            reservation,
            observer,
        )
    } else {
        transport::relay_observed_stream(
            guarded_stream,
            "mcp",
            deadline,
            remaining,
            config.stall_timeout,
            reservation,
            observer,
        )
    };

    build_guarded_sse_response(status, body, config.protocol_version, config.session_id)
}

fn build_guarded_sse_response(
    status: StatusCode,
    body: axum::body::Body,
    protocol_version: Option<&'static str>,
    session_id: Option<HeaderValue>,
) -> Response {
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
    apply_mcp_response_headers(headers, protocol_version, session_id);
    response
}

#[expect(
    clippy::too_many_arguments,
    reason = "handles fail-closed response guardrails or plain relay fallback for non-identity-encoded SSE"
)]
fn handle_non_identity_sse_guardrails(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    upstream: reqwest::Response,
    reservation: MemoryReservation,
    mut telemetry_session: McpTelemetrySession,
    config: SseRelayConfig,
    correlation: &RequestCorrelation,
) -> Response {
    correlation.observation().record_guardrails_evaluated();
    let outcome =
        fail_closed_response_outcome(resolved.response_guardrails(), BlockReason::Unreadable);
    let rejection = outcome.rejection();
    telemetry_session.record_guardrails(outcome.into_findings());
    if let Some(rejection) = rejection {
        telemetry_session.record_guardrail_error(rejection.error_origin(), rejection.error_code());
        let response = guardrail_rejection_response(
            &rejection,
            parsed.id.as_ref().unwrap_or(&Value::Null),
            resolved.server().name(),
            parsed.target_name.as_deref().unwrap_or(""),
            config.protocol_version,
            config.session_id,
            correlation.observation(),
        );
        drop(config.source);
        telemetry_session.finish(
            Some(StatusCode::OK.as_u16()),
            McpObservationLevel::Error,
            Some(rejection.message().to_owned()),
            None,
        );
        return response;
    }
    super::sse::relay_sse_response(inference, upstream, reservation, telemetry_session, config)
}

type UpstreamByteStream = std::pin::Pin<
    Box<dyn futures_util::Stream<Item = Result<Bytes, reqwest::Error>> + Send + 'static>,
>;

struct GuardedSseDriver {
    upstream: UpstreamByteStream,
    framer: SseEventFramer,
    pending_out: std::collections::VecDeque<Result<(Bytes, Vec<MemoryReservation>), ProviderError>>,
    guardrails: Guardrails,
    response_guardrails: Arc<[Guardrail]>,
    organization_id: String,
    incoming_headers: HeaderMap,
    observation: RequestObservation,
    server_name: String,
    tool_name: String,
    request_id: Value,
    include_content: bool,
    telemetry_state: Arc<Mutex<GuardedSseTelemetryState>>,
    status: StatusCode,
    protocol_cache: Option<(McpProtocolEra, SourceProtocolCache)>,
    passthrough: bool,
    done: bool,
}

impl GuardedSseDriver {
    async fn next_item(&mut self) -> Option<Result<Bytes, ProviderError>> {
        loop {
            if let Some(item) = self.pending_out.pop_front() {
                return Some(item.map(|(bytes, _reservations)| bytes));
            }
            if self.done {
                return None;
            }
            match self.upstream.next().await {
                Some(Ok(chunk)) if self.passthrough => {
                    return Some(Ok(chunk));
                }
                Some(Ok(chunk)) => {
                    let events = match self.framer.push(&chunk) {
                        Ok(events) => events,
                        Err(FrameError::Oversized(oversized)) => {
                            for (raw_event, event_reservation) in oversized.completed {
                                self.handle_event(raw_event, event_reservation).await;
                                if self.done {
                                    break;
                                }
                            }
                            if !self.done
                                && !self.fail_closed_stream(BlockReason::InputTooLarge, None)
                            {
                                self.passthrough = true;
                                self.telemetry_state
                                    .lock()
                                    .unwrap_or_else(PoisonError::into_inner)
                                    .passthrough = true;
                                if let Some((buffered, reservation)) = oversized.buffered {
                                    self.pending_out.push_back(Ok((
                                        Bytes::from(buffered),
                                        reservation.into_iter().collect(),
                                    )));
                                }
                                if oversized.unconsumed_offset < chunk.len() {
                                    self.pending_out.push_back(Ok((
                                        chunk.slice(oversized.unconsumed_offset..),
                                        Vec::new(),
                                    )));
                                }
                            }
                            continue;
                        }
                        Err(FrameError::Busy) => {
                            self.done = true;
                            return Some(Err(ProviderError::Transport));
                        }
                    };
                    for (raw_event, event_reservation) in events {
                        self.handle_event(raw_event, event_reservation).await;
                        if self.done {
                            break;
                        }
                    }
                }
                Some(Err(error)) => {
                    self.done = true;
                    let mapped = if error.is_timeout() {
                        ProviderError::Timeout
                    } else {
                        ProviderError::Transport
                    };
                    return Some(Err(mapped));
                }
                None => {
                    self.done = true;
                    if let Some((trailing, reservation)) = self.framer.take_trailing() {
                        if extract_sse_data(&trailing).is_some() {
                            if !self.fail_closed_stream(BlockReason::Unreadable, None) {
                                self.telemetry_state
                                    .lock()
                                    .unwrap_or_else(PoisonError::into_inner)
                                    .passthrough = true;
                                self.pending_out.push_back(Ok((
                                    Bytes::from(trailing),
                                    reservation.into_iter().collect(),
                                )));
                            }
                        } else if !trailing.is_empty() {
                            let reservations = reservation.into_iter().collect();
                            self.pending_out
                                .push_back(Ok((Bytes::from(trailing), reservations)));
                        }
                    }
                }
            }
        }
    }

    async fn handle_event(
        &mut self,
        raw_event: Vec<u8>,
        event_reservation: Option<MemoryReservation>,
    ) {
        let Some(data) = extract_sse_data(&raw_event) else {
            self.pending_out.push_back(Ok((
                Bytes::from(raw_event),
                event_reservation.into_iter().collect(),
            )));
            return;
        };
        if data.trim_ascii().is_empty() {
            self.pending_out.push_back(Ok((
                Bytes::from(raw_event),
                event_reservation.into_iter().collect(),
            )));
            return;
        }

        // Fast-path JSON-RPC notifications (e.g. `notifications/progress`) and
        // server-to-client requests so they pass through live and unchanged
        // without allocating a JSON tree, while staying immune to duplicate keys.
        if is_jsonrpc_notification(&data) {
            self.pending_out.push_back(Ok((
                Bytes::from(raw_event),
                event_reservation.into_iter().collect(),
            )));
            return;
        }

        if let Some((_, cache)) = self
            .protocol_cache
            .take_if(|(era, _)| is_genuine_protocol_mismatch(*era, self.status, &data))
        {
            tokio::spawn(async move { cache.invalidate().await });
        }

        let payload = Bytes::from(data);
        let outcome = match self
            .guardrails
            .check_json_payload(
                &MCP_TOOLS_CALL_RESPONSE_NODE,
                &self.response_guardrails,
                &self.organization_id,
                GuardrailLocation::Response,
                Speaker::Tool,
                vec![payload.clone()],
                &self.incoming_headers,
                &self.observation,
            )
            .await
        {
            Ok(outcome) => outcome,
            Err(ResolutionError::Busy) => {
                self.done = true;
                self.pending_out.push_back(Err(ProviderError::Transport));
                return;
            }
            Err(_) => {
                if !self.fail_closed_stream(BlockReason::Unavailable, Some(&raw_event)) {
                    self.record_rpc_outcome(&payload);
                    self.pending_out.push_back(Ok((
                        Bytes::from(raw_event),
                        event_reservation.into_iter().collect(),
                    )));
                }
                return;
            }
        };

        let rejection = outcome.rejection();
        let (findings, rewritten, mut reservations) = outcome.into_response_parts();
        self.record_findings(findings);

        if let Some(rejection) = rejection {
            self.emit_block_frame(&rejection, Some(&raw_event));
            return;
        }

        let final_payload = rewritten.as_ref().unwrap_or(&payload);
        self.record_rpc_outcome(final_payload);

        let emitted = if let Some(rewritten) = rewritten {
            Bytes::from(rewrite_sse_event_data(&raw_event, &rewritten))
        } else {
            if let Some(event_reservation) = event_reservation {
                reservations.push(event_reservation);
            }
            Bytes::from(raw_event)
        };
        self.pending_out.push_back(Ok((emitted, reservations)));
    }

    fn fail_closed_stream(&mut self, reason: BlockReason, raw_event: Option<&[u8]>) -> bool {
        let outcome = fail_closed_response_outcome(&self.response_guardrails, reason);
        let rejection = outcome.rejection();
        self.record_findings(outcome.into_findings());
        if let Some(rejection) = rejection {
            self.emit_block_frame(&rejection, raw_event);
            true
        } else {
            false
        }
    }

    fn emit_block_frame(&mut self, rejection: &GuardrailRejection, raw_event: Option<&[u8]>) {
        self.observation
            .record_error(rejection.error_origin(), rejection.error_code());
        {
            let mut state = self
                .telemetry_state
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            state.guardrail_error = Some((rejection.error_origin(), rejection.error_code()));
            state.guardrail_block_message = Some(rejection.message().to_owned());
            state.final_outcome = None;
        }
        let error_json = guardrail_rejection_jsonrpc_body(
            rejection,
            &self.request_id,
            &self.server_name,
            &self.tool_name,
        );
        if let Ok(encoded) = serde_json::to_vec(&error_json) {
            let frame = match raw_event {
                Some(raw) => rewrite_sse_event_data(raw, &encoded),
                None => rewrite_sse_event_data(&[], &encoded),
            };
            self.pending_out
                .push_back(Ok((Bytes::from(frame), Vec::new())));
        }
        self.done = true;
    }

    fn record_findings(&self, findings: Vec<Finding>) {
        if findings.is_empty() {
            return;
        }
        let mut state = self
            .telemetry_state
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        for finding in findings {
            if !state
                .findings
                .iter()
                .any(|existing| existing.id == finding.id && existing.action == finding.action)
            {
                state.findings.push(finding);
            }
        }
    }

    fn record_rpc_outcome(&self, payload: &[u8]) {
        if !self.include_content || payload.len() > MAX_OUTPUT_CAPTURE_BYTES {
            if let Ok(envelope) = serde_json::from_slice::<MinimalRpcEnvelope<'_>>(payload)
                && (envelope.result.is_some() || envelope.error.is_some())
            {
                let outcome = envelope.into_outcome();
                self.telemetry_state
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .final_outcome = Some(outcome);
            }
            return;
        }
        if let Ok(mut value) = serde_json::from_slice::<Value>(payload)
            && (value.get("result").is_some() || value.get("error").is_some())
        {
            let outcome = extract_response_outcome(&mut value, true);
            self.telemetry_state
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .final_outcome = Some(outcome);
        }
    }
}

#[derive(Deserialize)]
struct MinimalRpcEnvelope<'a> {
    #[serde(default)]
    result: Option<MinimalRpcResult>,
    #[serde(borrow, default)]
    error: Option<MinimalRpcError<'a>>,
}

#[derive(Deserialize)]
struct MinimalRpcResult {
    #[serde(default, rename = "isError")]
    is_error: bool,
}

#[derive(Deserialize)]
struct MinimalRpcError<'a> {
    #[serde(borrow, default)]
    message: Option<std::borrow::Cow<'a, str>>,
}

impl MinimalRpcEnvelope<'_> {
    fn into_outcome(self) -> (bool, Option<String>, Option<Value>) {
        if let Some(error) = self.error {
            let message = error.message.map(std::borrow::Cow::into_owned);
            return (true, message, None);
        }
        let is_error = self.result.is_some_and(|result| result.is_error);
        (is_error, None, None)
    }
}

/// Returns `true` iff `data` is a JSON object carrying a single string `method`
/// key and no top-level `result` or `error` key (even if duplicated or `null`),
/// without allocating a JSON value tree.
fn is_jsonrpc_notification(data: &[u8]) -> bool {
    struct NotificationVisitor;

    impl<'de> serde::de::Visitor<'de> for NotificationVisitor {
        type Value = bool;

        fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            formatter.write_str("a JSON-RPC object")
        }

        fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
        where
            A: serde::de::MapAccess<'de>,
        {
            let mut method_count = 0usize;
            let mut method_is_string = false;
            let mut saw_response_field = false;
            while let Some(key) = map.next_key::<std::borrow::Cow<'de, str>>()? {
                match key.as_ref() {
                    "result" | "error" => {
                        saw_response_field = true;
                        let _ = map.next_value::<serde::de::IgnoredAny>()?;
                    }
                    "method" => {
                        method_count += 1;
                        let is_str = map.next_value::<IsString>()?.0;
                        method_is_string = is_str;
                    }
                    _ => {
                        let _ = map.next_value::<serde::de::IgnoredAny>()?;
                    }
                }
            }
            Ok(method_count == 1 && method_is_string && !saw_response_field)
        }
    }

    struct IsString(bool);

    impl<'de> Deserialize<'de> for IsString {
        fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
        where
            D: serde::Deserializer<'de>,
        {
            struct Visitor;
            impl<'de> serde::de::Visitor<'de> for Visitor {
                type Value = IsString;

                fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                    formatter.write_str("any JSON value")
                }

                fn visit_str<E>(self, _: &str) -> Result<Self::Value, E> {
                    Ok(IsString(true))
                }

                fn visit_bool<E>(self, _: bool) -> Result<Self::Value, E> {
                    Ok(IsString(false))
                }

                fn visit_i64<E>(self, _: i64) -> Result<Self::Value, E> {
                    Ok(IsString(false))
                }

                fn visit_u64<E>(self, _: u64) -> Result<Self::Value, E> {
                    Ok(IsString(false))
                }

                fn visit_f64<E>(self, _: f64) -> Result<Self::Value, E> {
                    Ok(IsString(false))
                }

                fn visit_unit<E>(self) -> Result<Self::Value, E> {
                    Ok(IsString(false))
                }

                fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
                where
                    A: serde::de::SeqAccess<'de>,
                {
                    while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                    Ok(IsString(false))
                }

                fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
                where
                    A: serde::de::MapAccess<'de>,
                {
                    while map
                        .next_entry::<serde::de::IgnoredAny, serde::de::IgnoredAny>()?
                        .is_some()
                    {}
                    Ok(IsString(false))
                }
            }
            deserializer.deserialize_any(Visitor)
        }
    }

    let mut de = serde_json::Deserializer::from_slice(data);
    serde::Deserializer::deserialize_map(&mut de, NotificationVisitor)
        .is_ok_and(|is_notif| is_notif && de.end().is_ok())
}

struct OversizedFrame {
    completed: Vec<FramedSseEvent>,
    buffered: Option<FramedSseEvent>,
    unconsumed_offset: usize,
}

enum FrameError {
    Oversized(OversizedFrame),
    Busy,
}

enum CapacityError {
    Oversized,
    Busy,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SseLineState {
    LineStart,
    InLine,
    AfterLineCr,
    SwallowBlankLf,
}

type FramedSseEvent = (Vec<u8>, Option<MemoryReservation>);

/// Bounded raw-SSE event framer matching WHATWG `EventSource` BOM and line-ending
/// semantics while charging peak per-event buffer memory to `memory_budget`.
struct SseEventFramer {
    bom_len: u8,
    bom_done: bool,
    buf: Vec<u8>,
    line_state: SseLineState,
    budget: Arc<tokio::sync::Semaphore>,
    reservation: Option<MemoryReservation>,
    reserved_bytes: usize,
}

impl SseEventFramer {
    fn new(budget: Arc<tokio::sync::Semaphore>) -> Self {
        Self {
            bom_len: 0,
            bom_done: false,
            buf: Vec::new(),
            line_state: SseLineState::LineStart,
            budget,
            reservation: None,
            reserved_bytes: 0,
        }
    }

    fn push(&mut self, bytes: &[u8]) -> Result<Vec<FramedSseEvent>, FrameError> {
        let mut events = Vec::new();
        let (prefix, rest) = self.strip_bom(bytes);
        if !prefix.is_empty()
            && let Err(error) = self.push_bytes(prefix, &mut events)
        {
            return Err(match error {
                (CapacityError::Oversized, _) => FrameError::Oversized(OversizedFrame {
                    completed: events,
                    buffered: self.take_trailing(),
                    unconsumed_offset: 0,
                }),
                (CapacityError::Busy, _) => FrameError::Busy,
            });
        }
        let rest_start = bytes.len().saturating_sub(rest.len());
        if let Err(error) = self.push_bytes(rest, &mut events) {
            return Err(match error {
                (CapacityError::Oversized, idx) => FrameError::Oversized(OversizedFrame {
                    completed: events,
                    buffered: self.take_trailing(),
                    unconsumed_offset: rest_start.saturating_add(idx),
                }),
                (CapacityError::Busy, _) => FrameError::Busy,
            });
        }
        Ok(events)
    }

    fn strip_bom<'a>(&mut self, bytes: &'a [u8]) -> (&'static [u8], &'a [u8]) {
        if self.bom_done {
            return (&[], bytes);
        }
        for (idx, &byte) in bytes.iter().enumerate() {
            let pos = usize::from(self.bom_len);
            if UTF8_BOM.get(pos) == Some(&byte) {
                self.bom_len += 1;
                if usize::from(self.bom_len) == UTF8_BOM.len() {
                    self.bom_done = true;
                    self.bom_len = 0;
                    return (&[], bytes.get(idx + 1..).unwrap_or_default());
                }
            } else {
                self.bom_done = true;
                let prefix = UTF8_BOM.get(..pos).unwrap_or_default();
                self.bom_len = 0;
                return (prefix, bytes.get(idx..).unwrap_or_default());
            }
        }
        (&[], &[])
    }

    fn ensure_capacity(&mut self, additional: usize) -> Result<(), CapacityError> {
        let next_len = self.buf.len().saturating_add(additional);
        if next_len > MAX_MCP_RESPONSE_BYTES {
            return Err(CapacityError::Oversized);
        }
        if next_len <= self.reserved_bytes {
            return Ok(());
        }
        let target = next_len
            .max(self.reserved_bytes.saturating_mul(2))
            .min(MAX_MCP_RESPONSE_BYTES);
        let delta = target.saturating_sub(self.reserved_bytes);
        if delta > 0 {
            match &mut self.reservation {
                Some(reservation) => {
                    reservation
                        .try_reserve_additional(delta, "mcp_sse_guardrails")
                        .map_err(|_| CapacityError::Busy)?;
                }
                None => {
                    self.reservation = Some(
                        MemoryReservation::from_budget(&self.budget, delta, "mcp_sse_guardrails")
                            .map_err(|_| CapacityError::Busy)?,
                    );
                }
            }
            self.reserved_bytes = target;
        }
        Ok(())
    }

    fn push_bytes(
        &mut self,
        bytes: &[u8],
        events: &mut Vec<(Vec<u8>, Option<MemoryReservation>)>,
    ) -> Result<(), (CapacityError, usize)> {
        for (idx, &byte) in bytes.iter().enumerate() {
            if self.line_state == SseLineState::SwallowBlankLf {
                self.line_state = SseLineState::LineStart;
                if byte == b'\n' {
                    continue;
                }
            } else if self.line_state == SseLineState::AfterLineCr {
                self.line_state = SseLineState::LineStart;
                if byte == b'\n' {
                    self.ensure_capacity(1).map_err(|err| (err, idx))?;
                    self.buf.push(b'\n');
                    continue;
                }
            }
            if byte == b'\r' || byte == b'\n' {
                if self.line_state == SseLineState::InLine {
                    self.ensure_capacity(1).map_err(|err| (err, idx))?;
                    self.buf.push(byte);
                    self.line_state = if byte == b'\r' {
                        SseLineState::AfterLineCr
                    } else {
                        SseLineState::LineStart
                    };
                } else if byte == b'\r' {
                    // Emit immediately so bare-CR events do not stall waiting
                    // for another byte, normalizing the blank line to `\r\n`
                    // and swallowing any paired `\n` that follows.
                    self.ensure_capacity(2).map_err(|err| (err, idx))?;
                    self.buf.extend_from_slice(b"\r\n");
                    events.push(self.take_event());
                    self.line_state = SseLineState::SwallowBlankLf;
                } else {
                    self.ensure_capacity(1).map_err(|err| (err, idx))?;
                    self.buf.push(b'\n');
                    events.push(self.take_event());
                    self.line_state = SseLineState::LineStart;
                }
            } else {
                self.ensure_capacity(1).map_err(|err| (err, idx))?;
                self.buf.push(byte);
                self.line_state = SseLineState::InLine;
            }
        }
        Ok(())
    }

    fn take_event(&mut self) -> (Vec<u8>, Option<MemoryReservation>) {
        self.reserved_bytes = 0;
        (std::mem::take(&mut self.buf), self.reservation.take())
    }

    fn take_trailing(&mut self) -> Option<(Vec<u8>, Option<MemoryReservation>)> {
        let reservation = self.reservation.take();
        self.reserved_bytes = 0;
        if self.buf.is_empty() {
            None
        } else {
            Some((std::mem::take(&mut self.buf), reservation))
        }
    }
}

/// Extracts joined `data:` payload bytes from a raw SSE event frame, or `None`
/// when the event contains no `data` field lines.
fn extract_sse_data(raw_event: &[u8]) -> Option<Vec<u8>> {
    let mut data = Vec::new();
    let mut has_data = false;
    for line in split_sse_lines(raw_event) {
        if let Some(value) = line
            .strip_prefix(b"data:")
            .map(|rest| rest.strip_prefix(b" ").unwrap_or(rest))
            .or_else(|| (line == b"data").then_some(b"".as_slice()))
        {
            if has_data {
                data.push(b'\n');
            }
            data.extend_from_slice(value);
            has_data = true;
        }
    }
    has_data.then_some(data)
}

/// Rebuilds an SSE event frame keeping all non-`data` lines (`id:`, `event:`,
/// `retry:`, comments) and replacing the `data:` lines with `new_payload`.
fn rewrite_sse_event_data(raw_event: &[u8], new_payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(raw_event.len().max(new_payload.len() + 16));
    for line in split_sse_lines(raw_event) {
        if line.is_empty() || line == b"data" || line.starts_with(b"data:") {
            continue;
        }
        out.extend_from_slice(line);
        out.push(b'\n');
    }
    for payload_line in new_payload.split(|&byte| byte == b'\n') {
        out.extend_from_slice(b"data: ");
        out.extend_from_slice(payload_line);
        out.push(b'\n');
    }
    out.push(b'\n');
    out
}

fn split_sse_lines(mut bytes: &[u8]) -> Vec<&[u8]> {
    let mut lines = Vec::new();
    while !bytes.is_empty() {
        let Some(pos) = bytes.iter().position(|&b| b == b'\n' || b == b'\r') else {
            lines.push(bytes);
            break;
        };
        if let Some(line) = bytes.get(..pos) {
            lines.push(line);
        }
        let next = if bytes.get(pos) == Some(&b'\r') && bytes.get(pos + 1) == Some(&b'\n') {
            pos + 2
        } else {
            pos + 1
        };
        bytes = bytes.get(next..).unwrap_or_default();
    }
    lines
}
