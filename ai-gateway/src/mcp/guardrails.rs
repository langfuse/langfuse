//! MCP `tools/call` guardrail evaluation for request arguments and buffered or
//! streamed (SSE) JSON-RPC responses.
use std::{
    borrow::Cow,
    collections::VecDeque,
    sync::{Arc, Mutex, PoisonError},
};

use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderValue, StatusCode},
    response::Response,
};
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{Value, json, value::RawValue};
use tokio::sync::Semaphore;

use crate::{
    capture::{MAX_INPUT_CAPTURE_BYTES, MAX_OUTPUT_CAPTURE_BYTES, RelayOutcome},
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob, CpuWork},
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
        insert_modern_result_type, jsonrpc_error,
    },
    protocol_cache::SourceProtocolCache,
    sse::{
        CompletedSseEvent, SseEventFramer, SseFrameError, SseOutcome, SseRelayConfig,
        build_sse_response, classify_sse_finish, extract_sse_data, map_reqwest_stream_error,
        rebuild_sse_event_bytes,
    },
    telemetry::McpTelemetrySession,
};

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
    upstream_status: StatusCode,
    resolved: &McpResolvedContext,
) -> bool {
    method == "tools/call"
        && upstream_status.is_success()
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
            "type": rejection.error_type(),
            "code": rejection.error_code(),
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

fn record_rejection_response(
    rejection: &GuardrailRejection,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    protocol_version: Option<&'static str>,
    session_id: Option<HeaderValue>,
    telemetry_session: &mut McpTelemetrySession,
    observation: &RequestObservation,
) -> (Response, String) {
    telemetry_session.record_guardrail_error(rejection.error_origin(), rejection.error_code());
    let response = guardrail_rejection_response(
        rejection,
        parsed.id.as_ref().unwrap_or(&Value::Null),
        resolved.server().name(),
        parsed.target_name.as_deref().unwrap_or(""),
        protocol_version,
        session_id,
        observation,
    );
    (response, rejection.message().to_owned())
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
    let outcome = match inference
        .guardrails()
        .check_json_payload(
            &MCP_TOOLS_CALL_REQUEST_NODE,
            resolved.guardrails(),
            resolved.attribution().organization_id().as_str(),
            GuardrailLocation::Request,
            Speaker::User,
            vec![forward_body.clone()],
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
        if parsed.is_notification() {
            telemetry_session
                .record_guardrail_error(rejection.error_origin(), rejection.error_code());
            return Err(Box::new((
                accepted_response(parsed.protocol_version, None),
                rejection.message().to_owned(),
            )));
        }
        return Err(Box::new(record_rejection_response(
            &rejection,
            resolved,
            parsed,
            parsed.protocol_version,
            None,
            telemetry_session,
            correlation.observation(),
        )));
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

/// Evaluates response guardrails on a buffered MCP `tools/call` JSON response.
/// Fails closed on non-identity `Content-Encoding` or unreadable/unparseable JSON.
#[expect(
    clippy::too_many_arguments,
    reason = "evaluates response guardrails with headers, resolved config, telemetry, and correlation"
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
    let body = Bytes::from(body_bytes);
    let outcome = if transport::identity_encoding(upstream_headers) {
        match inference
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
        }
    } else {
        correlation.observation().record_guardrails_evaluated();
        fail_closed_response_outcome(resolved.response_guardrails(), BlockReason::Unreadable)
    };

    let rejection = outcome.rejection();
    let (findings, rewritten, reservations) = outcome.into_response_parts();
    telemetry_session.record_guardrails(findings);
    if let Some(rejection) = rejection {
        return Err(Box::new(record_rejection_response(
            &rejection,
            resolved,
            parsed,
            parsed.protocol_version,
            session_id,
            telemetry_session,
            correlation.observation(),
        )));
    }
    let final_bytes = match rewritten {
        Some(rewritten) => Vec::from(rewritten),
        None => Vec::from(body),
    };
    Ok((final_bytes, reservations))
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
    telemetry_session.record_guardrails(outcome.into_findings());
    let rejection = rejection?;
    Some(record_rejection_response(
        &rejection,
        resolved,
        parsed,
        parsed.protocol_version,
        session_id,
        telemetry_session,
        correlation.observation(),
    ))
}

#[derive(Default)]
struct GuardedSseTelemetryState {
    final_outcome: Option<SseOutcome>,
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

        let (level, error_message, recorded_output) =
            if let Some(block_message) = state.guardrail_block_message {
                (McpObservationLevel::Error, Some(block_message), None)
            } else {
                classify_sse_finish(self.status, outcome, state.final_outcome, state.passthrough)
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

    let memory_budget = Arc::clone(inference.guardrails().memory_budget());
    let driver = GuardedSseDriver {
        upstream: Box::pin(upstream.bytes_stream()),
        framer: SseEventFramer::new(Arc::clone(&memory_budget), "mcp_sse_guardrails"),
        memory_budget,
        cpu: inference.cpu(),
        pending_events: VecDeque::new(),
        pending_out: VecDeque::new(),
        guardrails: inference.guardrails().clone(),
        response_guardrails: resolved.response_guardrails().into(),
        organization_id: resolved.attribution().organization_id().as_str().to_owned(),
        incoming_headers: incoming_headers.clone(),
        observation: correlation.observation().clone(),
        server_name: resolved.server().name().to_owned(),
        tool_name: parsed.target_name.clone().unwrap_or_default(),
        request_id: parsed.id.clone().unwrap_or(Value::Null),
        include_content,
        translate_result,
        telemetry_state,
        status,
        protocol_cache,
        state: SseDriverState::Guarding,
    };

    let guarded_stream = futures_util::stream::unfold(driver, |mut driver| async move {
        driver.next_item().await.map(|item| (item, driver))
    });

    let body = transport::relay_observed_stream(
        guarded_stream,
        "mcp",
        deadline,
        remaining,
        config.stall_timeout,
        reservation,
        observer,
    );

    build_sse_response(status, body, config.protocol_version, config.session_id)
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
        let (response, message) = record_rejection_response(
            &rejection,
            resolved,
            parsed,
            config.protocol_version,
            config.session_id,
            &mut telemetry_session,
            correlation.observation(),
        );
        drop(config.source);
        telemetry_session.finish(
            Some(StatusCode::OK.as_u16()),
            McpObservationLevel::Error,
            Some(message),
            None,
        );
        return response;
    }
    super::sse::relay_sse_response(inference, upstream, reservation, telemetry_session, config)
}

type UpstreamByteStream = std::pin::Pin<
    Box<dyn futures_util::Stream<Item = Result<Bytes, reqwest::Error>> + Send + 'static>,
>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum SseDriverState {
    Guarding,
    Passthrough,
    Done,
}

struct GuardedSseDriver {
    upstream: UpstreamByteStream,
    framer: SseEventFramer,
    memory_budget: Arc<Semaphore>,
    cpu: CpuWork,
    pending_events: VecDeque<CompletedSseEvent>,
    pending_out: VecDeque<Result<Bytes, ProviderError>>,
    guardrails: Guardrails,
    response_guardrails: Arc<[Guardrail]>,
    organization_id: String,
    incoming_headers: HeaderMap,
    observation: RequestObservation,
    server_name: String,
    tool_name: String,
    request_id: Value,
    include_content: bool,
    translate_result: bool,
    telemetry_state: Arc<Mutex<GuardedSseTelemetryState>>,
    status: StatusCode,
    protocol_cache: Option<(McpProtocolEra, SourceProtocolCache)>,
    state: SseDriverState,
}

impl GuardedSseDriver {
    async fn next_item(&mut self) -> Option<Result<Bytes, ProviderError>> {
        loop {
            if let Some(item) = self.pending_out.pop_front() {
                return Some(item);
            }
            if let Some(event) = self.pending_events.pop_front() {
                self.handle_event(event).await;
                continue;
            }
            if self.state == SseDriverState::Done {
                return None;
            }
            match self.upstream.next().await {
                Some(Ok(chunk)) if self.state == SseDriverState::Passthrough => {
                    return Some(Ok(chunk));
                }
                Some(Ok(chunk)) => match self.framer.push(&chunk, &mut self.pending_events) {
                    Ok(()) => {}
                    Err(SseFrameError::Oversized {
                        buffered,
                        unconsumed_offset,
                    }) => {
                        self.handle_oversized_chunk(chunk, buffered, unconsumed_offset)
                            .await;
                    }
                    Err(SseFrameError::Capacity) => {
                        self.state = SseDriverState::Done;
                        return Some(Err(ProviderError::Transport));
                    }
                },
                Some(Err(error)) => {
                    self.state = SseDriverState::Done;
                    return Some(Err(map_reqwest_stream_error(&error)));
                }
                None => {
                    self.state = SseDriverState::Done;
                    let mut trailing = VecDeque::new();
                    if self.framer.finish(&mut trailing).is_err() {
                        return Some(Err(ProviderError::Transport));
                    }
                    for event in trailing {
                        self.handle_trailing_event(event);
                    }
                }
            }
        }
    }

    async fn handle_oversized_chunk(
        &mut self,
        chunk: Bytes,
        buffered: Option<CompletedSseEvent>,
        unconsumed_offset: usize,
    ) {
        while let Some(event) = self.pending_events.pop_front() {
            self.handle_event(event).await;
            if self.state == SseDriverState::Done {
                return;
            }
        }
        if !self.fail_closed_stream(BlockReason::InputTooLarge, None) {
            self.state = SseDriverState::Passthrough;
            self.telemetry_state
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .passthrough = true;
            if let Some(buffered) = buffered {
                self.pending_out.push_back(Ok(Bytes::from_owner(buffered)));
            }
            if unconsumed_offset < chunk.len() {
                self.pending_out
                    .push_back(Ok(chunk.slice(unconsumed_offset..)));
            }
        }
    }

    fn handle_trailing_event(&mut self, event: CompletedSseEvent) {
        let raw_bytes = Bytes::from_owner(event);
        if extract_sse_data(&raw_bytes).is_some() {
            if !self.fail_closed_stream(BlockReason::Unreadable, None) {
                self.telemetry_state
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .passthrough = true;
                self.pending_out.push_back(Ok(raw_bytes));
            }
        } else if !raw_bytes.is_empty() {
            self.pending_out.push_back(Ok(raw_bytes));
        }
    }

    async fn handle_event(&mut self, event: CompletedSseEvent) {
        let terminated = event.terminated;
        let raw_bytes = Bytes::from_owner(event);
        let payload = match extract_sse_data(&raw_bytes) {
            None => {
                self.pending_out.push_back(Ok(raw_bytes));
                return;
            }
            Some(data) if data.trim_ascii().is_empty() || is_jsonrpc_notification(&data) => {
                self.pending_out.push_back(Ok(raw_bytes));
                return;
            }
            Some(Cow::Borrowed(slice)) => raw_bytes.slice_ref(slice),
            Some(Cow::Owned(joined)) => Bytes::from(joined),
        };

        if let Some((_, cache)) = self
            .protocol_cache
            .take_if(|(era, _)| is_genuine_protocol_mismatch(*era, self.status, &payload))
        {
            tokio::spawn(async move { cache.invalidate().await });
        }

        let rewritten = match self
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
            Ok(outcome) => {
                let rejection = outcome.rejection();
                let (findings, rewritten, _reservations) = outcome.into_response_parts();
                self.record_findings(findings);
                if let Some(rejection) = rejection {
                    self.emit_block_frame(&rejection, Some(&raw_bytes));
                    return;
                }
                rewritten
            }
            Err(ResolutionError::Busy) => {
                self.abort_transport();
                return;
            }
            Err(_) => {
                if self.fail_closed_stream(BlockReason::Unavailable, Some(&raw_bytes)) {
                    return;
                }
                None
            }
        };

        self.modernize_and_emit(raw_bytes, payload, rewritten, terminated)
            .await;
    }

    async fn modernize_and_emit(
        &mut self,
        raw_bytes: Bytes,
        payload: Bytes,
        rewritten: Option<Bytes>,
        terminated: bool,
    ) {
        let final_payload = rewritten.as_ref().unwrap_or(&payload);
        self.record_rpc_outcome(final_payload);

        let modernized = if self.translate_result {
            let input = final_payload.clone();
            let input_len = input.len();
            let Ok(_modernize_reservation) = MemoryReservation::from_budget(
                &self.memory_budget,
                input_len.saturating_add(64),
                "mcp_sse_modernize",
            ) else {
                self.abort_transport();
                return;
            };
            let Some(modernized) = self
                .cpu
                .run(
                    CpuJob::ParseRequest,
                    CpuClass::Standard,
                    input_len,
                    move || insert_modern_result_type(&input),
                )
                .await
            else {
                self.abort_transport();
                return;
            };
            modernized
        } else {
            None
        };

        let rewritten_payload: Option<&[u8]> = modernized.as_deref().or(rewritten.as_deref());
        let emitted = if let Some(new_payload) = rewritten_payload {
            let estimated = raw_bytes
                .len()
                .max(new_payload.len().saturating_add(16))
                .saturating_add(size_of::<CompletedSseEvent>());
            let Ok(mut reservation) = MemoryReservation::from_budget(
                &self.memory_budget,
                estimated,
                "mcp_sse_guardrails",
            ) else {
                self.abort_transport();
                return;
            };
            let rebuilt = rebuild_sse_event_bytes(&raw_bytes, new_payload, terminated);
            let actual = rebuilt.len().saturating_add(size_of::<CompletedSseEvent>());
            if actual > estimated
                && reservation
                    .try_reserve_body(actual, "mcp_sse_guardrails")
                    .is_err()
            {
                self.abort_transport();
                return;
            }
            Bytes::from_owner(CompletedSseEvent {
                raw: rebuilt,
                terminated,
                reservation,
            })
        } else {
            raw_bytes
        };
        self.pending_out.push_back(Ok(emitted));
    }

    fn abort_transport(&mut self) {
        self.state = SseDriverState::Done;
        self.pending_out.push_back(Err(ProviderError::Transport));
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
            let frame = rebuild_sse_event_bytes(raw_event.unwrap_or(&[]), &encoded, true);
            self.pending_out.push_back(Ok(Bytes::from(frame)));
        }
        self.state = SseDriverState::Done;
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
        if payload.len() > MAX_OUTPUT_CAPTURE_BYTES {
            return;
        }
        if !self.include_content {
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
    message: Option<Cow<'a, str>>,
}

impl MinimalRpcEnvelope<'_> {
    fn into_outcome(self) -> SseOutcome {
        if let Some(error) = self.error {
            return (true, error.message.map(Cow::into_owned), None);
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
            while let Some(key) = map.next_key::<Cow<'de, str>>()? {
                match key.as_ref() {
                    "result" | "error" => {
                        saw_response_field = true;
                        let _ = map.next_value::<serde::de::IgnoredAny>()?;
                    }
                    "method" => {
                        method_count += 1;
                        let raw = map.next_value::<&RawValue>()?;
                        method_is_string = raw.get().starts_with('"');
                    }
                    _ => {
                        let _ = map.next_value::<serde::de::IgnoredAny>()?;
                    }
                }
            }
            Ok(method_count == 1 && method_is_string && !saw_response_field)
        }
    }

    let mut de = serde_json::Deserializer::from_slice(data);
    serde::Deserializer::deserialize_map(&mut de, NotificationVisitor)
        .is_ok_and(|is_notif| is_notif && de.end().is_ok())
}
