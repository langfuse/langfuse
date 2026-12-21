//! Guardrail evaluation for MCP `tools/call` requests and responses.
//!
//! Request and response payloads reuse [`crate::guardrails::Guardrails::check_payload`]
//! with declarative [`spec::Node`] schemas — matching how LLM formats declare
//! their request/response fields in [`crate::capture`].
//!
//! - Request guardrails run on `params.arguments` strings before forwarding upstream.
//! - Response guardrails run on `result.content[*]`, `result.structuredContent`,
//!   `error.message`, and `error.data` for both buffered JSON and buffered SSE
//!   responses, preserving non-text fields (images/audio) and `notifications/*`
//!   frames intact.

use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderValue, StatusCode},
    response::Response,
};
use futures_util::{StreamExt, stream};
use serde::Deserialize;
use serde_json::{Value, json, value::RawValue};

use crate::{
    capture::MAX_INPUT_CAPTURE_BYTES,
    correlation::RequestCorrelation,
    guardrails::{
        BlockReason, Guardrail, GuardrailLocation, GuardrailRejection, Outcome, PayloadSpec,
        fail_closed_response_outcome, response::ResponseFormat, spec, text::Speaker,
    },
    inference::{InferenceService, MemoryReservation},
    observability::{ErrorOrigin, RequestObservation},
    providers::{BufferedResponse, read_bounded_response},
    resolution::{McpResolvedContext, ResolutionError},
    telemetry::McpObservationLevel,
    transport::{self, ProviderError},
};

use super::{
    errors::{
        JSONRPC_INTERNAL_ERROR, accepted_response, apply_mcp_response_headers, json_mcp_response,
        mcp_http_error, resolution_error_response,
    },
    protocol::{JSONRPC_INVALID_PARAMS, ParsedMcpRequest, jsonrpc_error},
    proxy::MAX_MCP_RESPONSE_BYTES,
    sse::{SseRelayConfig, relay_sse_response, relay_sse_stream, upstream_sse_chunks},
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

const MCP_REQUEST_SPEC: PayloadSpec = PayloadSpec {
    node: &MCP_TOOLS_CALL_REQUEST_NODE,
    format: ResponseFormat::Json,
    location: GuardrailLocation::Request,
    speaker: Speaker::User,
};

const MCP_JSON_RESPONSE_SPEC: PayloadSpec = PayloadSpec {
    node: &MCP_TOOLS_CALL_RESPONSE_NODE,
    format: ResponseFormat::Json,
    location: GuardrailLocation::Response,
    speaker: Speaker::Tool,
};

const MCP_SSE_RESPONSE_SPEC: PayloadSpec = PayloadSpec {
    node: &MCP_TOOLS_CALL_RESPONSE_NODE,
    format: ResponseFormat::Sse,
    location: GuardrailLocation::Response,
    speaker: Speaker::Tool,
};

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
    observation.record_error(rejection.error_origin(), rejection.error_code());
    let rpc_code = if rejection.error_origin() == ErrorOrigin::Client {
        JSONRPC_INVALID_PARAMS
    } else {
        JSONRPC_INTERNAL_ERROR
    };
    let body = jsonrpc_error(
        parsed.id.as_ref().unwrap_or(&Value::Null),
        rpc_code,
        rejection.message(),
        Some(json!({
            "type": rejection.error_type(),
            "code": rejection.error_code(),
            "server": resolved.server().name(),
            "tool": parsed.target_name.as_deref().unwrap_or(""),
        })),
    );
    let mut response = json_mcp_response(StatusCode::OK, body, protocol_version);
    apply_mcp_response_headers(response.headers_mut(), None, session_id);
    (response, rejection.message().to_owned())
}

type GuardrailRejected = Box<(Response, String)>;
type GuardrailEvalResult = Result<(Option<Bytes>, Vec<MemoryReservation>), GuardrailRejected>;

fn consume_outcome(
    outcome: Outcome,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    protocol_version: Option<&'static str>,
    session_id: Option<HeaderValue>,
    telemetry_session: &mut McpTelemetrySession,
    observation: &RequestObservation,
) -> GuardrailEvalResult {
    let rejection = outcome.rejection();
    let (findings, rewritten, reservations) = outcome.into_response_parts();
    telemetry_session.record_guardrails(findings);
    if let Some(rejection) = rejection {
        return Err(Box::new(record_rejection_response(
            &rejection,
            resolved,
            parsed,
            protocol_version,
            session_id,
            telemetry_session,
            observation,
        )));
    }
    Ok((rewritten, reservations))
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
        .check_payload(
            MCP_REQUEST_SPEC,
            resolved.guardrails(),
            resolved.attribution().organization_id().as_str(),
            vec![forward_body.clone()],
            incoming_headers,
            correlation.observation(),
        )
        .await
    {
        Ok(outcome) => outcome,
        Err(error) => {
            return Err(Box::new((
                resolution_error_response(error, correlation),
                "Failed to evaluate MCP request guardrails".to_owned(),
            )));
        }
    };

    if parsed.is_notification()
        && let Some(rejection) = outcome.rejection()
    {
        telemetry_session.record_guardrails(outcome.into_findings());
        telemetry_session.record_guardrail_error(rejection.error_origin(), rejection.error_code());
        correlation
            .observation()
            .record_error(rejection.error_origin(), rejection.error_code());
        return Err(Box::new((
            accepted_response(parsed.protocol_version, None),
            rejection.message().to_owned(),
        )));
    }

    let (rewritten, reservations) = consume_outcome(
        outcome,
        resolved,
        parsed,
        parsed.protocol_version,
        None,
        telemetry_session,
        correlation.observation(),
    )?;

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
/// Fails closed on non-identity `Content-Encoding` or unreadable/unparsable JSON.
#[expect(
    clippy::too_many_arguments,
    reason = "evaluates response guardrails with headers, resolved config, telemetry, and correlation"
)]
pub(super) async fn check_buffered_response_guardrails(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    identity_encoding: bool,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    body_bytes: Vec<u8>,
    session_id: Option<HeaderValue>,
    telemetry_session: &mut McpTelemetrySession,
    correlation: &RequestCorrelation,
) -> Result<(Vec<u8>, Vec<MemoryReservation>), Box<(Response, String)>> {
    let body = Bytes::from(body_bytes);
    let outcome = if identity_encoding {
        match inference
            .guardrails()
            .check_payload(
                MCP_JSON_RESPONSE_SPEC,
                resolved.response_guardrails(),
                resolved.attribution().organization_id().as_str(),
                vec![body.clone()],
                incoming_headers,
                correlation.observation(),
            )
            .await
        {
            Ok(outcome) => outcome,
            Err(error) => {
                return Err(Box::new((
                    resolution_error_response(error, correlation),
                    "Failed to evaluate MCP response guardrails".to_owned(),
                )));
            }
        }
    } else {
        correlation.observation().record_guardrails_evaluated();
        fail_closed_response_outcome(resolved.response_guardrails(), BlockReason::Unreadable)
    };

    let (rewritten, reservations) = consume_outcome(
        outcome,
        resolved,
        parsed,
        parsed.protocol_version,
        session_id,
        telemetry_session,
        correlation.observation(),
    )?;
    let final_bytes = match rewritten {
        Some(rewritten) => Vec::from(rewritten),
        None => Vec::from(body),
    };
    Ok((final_bytes, reservations))
}

/// Evaluates fail-closed response guardrails when a buffered upstream response
/// exceeds `MAX_MCP_RESPONSE_BYTES`. Returns `Some((response, message))` if a
/// guardrail blocks, or `None` when only `LOG` guardrails matched.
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
    consume_outcome(
        outcome,
        resolved,
        parsed,
        parsed.protocol_version,
        session_id,
        telemetry_session,
        correlation.observation(),
    )
    .err()
    .map(|rejected| *rejected)
}

fn fail_closed_sse(
    reason: BlockReason,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    config: &SseRelayConfig,
    telemetry_session: &mut McpTelemetrySession,
    observation: &RequestObservation,
) -> Option<(Response, String)> {
    observation.record_guardrails_evaluated();
    let outcome = fail_closed_response_outcome(resolved.response_guardrails(), reason);
    consume_outcome(
        outcome,
        resolved,
        parsed,
        config.protocol_version,
        config.session_id.clone(),
        telemetry_session,
        observation,
    )
    .err()
    .map(|rejected| *rejected)
}

/// Buffers an MCP `tools/call` SSE response up to `MAX_MCP_RESPONSE_BYTES`,
/// evaluates it through the shared [`ResponseFormat::Sse`] guardrail pipeline,
/// and relays the checked stream via [`relay_sse_stream`].
#[expect(
    clippy::too_many_arguments,
    reason = "evaluates guarded MCP SSE response with telemetry, session cleanup, and correlation"
)]
pub(super) async fn relay_guarded_sse_response(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    upstream: reqwest::Response,
    reservation: MemoryReservation,
    mut telemetry_session: McpTelemetrySession,
    config: SseRelayConfig,
    correlation: &RequestCorrelation,
) -> Response {
    let status = upstream.status();
    if !transport::identity_encoding(upstream.headers()) {
        if let Some((response, message)) = fail_closed_sse(
            BlockReason::Unreadable,
            resolved,
            parsed,
            &config,
            &mut telemetry_session,
            correlation.observation(),
        ) {
            return finish_sse_rejection(response, message, telemetry_session, config);
        }
        return relay_sse_response(inference, upstream, reservation, telemetry_session, config);
    }

    let remaining = config
        .max_execution_time
        .saturating_sub(telemetry_session.started().elapsed());
    let deadline = tokio::time::Instant::now() + remaining;

    let (chunks, buf_reservation) = match read_bounded_response(
        upstream,
        MAX_MCP_RESPONSE_BYTES,
        inference.guardrails().memory_budget(),
        deadline,
        config.stall_timeout,
    )
    .await
    {
        BufferedResponse::Complete(chunks, buf_reservation) => (chunks, buf_reservation),
        BufferedResponse::TooLarge {
            prefix,
            response,
            reservation: buf_reservation,
        } => {
            if let Some((response, message)) = fail_closed_sse(
                BlockReason::InputTooLarge,
                resolved,
                parsed,
                &config,
                &mut telemetry_session,
                correlation.observation(),
            ) {
                return finish_sse_rejection(response, message, telemetry_session, config);
            }
            let combined =
                stream::iter(prefix.into_iter().map(Ok)).chain(upstream_sse_chunks(response));
            return relay_sse_stream(
                inference,
                status,
                combined,
                (reservation, buf_reservation),
                telemetry_session,
                config,
            );
        }
        BufferedResponse::Busy(_) => {
            let response = resolution_error_response(ResolutionError::Busy, correlation);
            return finish_sse_rejection(
                response,
                "Gateway capacity exceeded while buffering MCP SSE response".to_owned(),
                telemetry_session,
                config,
            );
        }
        BufferedResponse::UpstreamError(error, _) => {
            let (err_status, code, message) = match error {
                ProviderError::Timeout => (
                    StatusCode::GATEWAY_TIMEOUT,
                    "upstream_timeout",
                    "Upstream MCP SSE stream timed out",
                ),
                ProviderError::Transport | ProviderError::Configuration => (
                    StatusCode::BAD_GATEWAY,
                    "upstream_error",
                    "Upstream MCP SSE stream transport error",
                ),
            };
            let response = mcp_http_error(err_status, code, message, correlation);
            return finish_sse_rejection(response, message.to_owned(), telemetry_session, config);
        }
    };

    evaluate_and_relay_buffered_sse(
        inference,
        incoming_headers,
        resolved,
        parsed,
        status,
        deadline,
        chunks,
        reservation,
        buf_reservation,
        telemetry_session,
        config,
        correlation,
    )
    .await
}

#[expect(
    clippy::too_many_arguments,
    reason = "evaluates buffered MCP SSE response guardrails and relays the checked stream"
)]
async fn evaluate_and_relay_buffered_sse(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    parsed: &ParsedMcpRequest,
    status: StatusCode,
    deadline: tokio::time::Instant,
    chunks: Vec<Bytes>,
    reservation: MemoryReservation,
    buf_reservation: MemoryReservation,
    mut telemetry_session: McpTelemetrySession,
    config: SseRelayConfig,
    correlation: &RequestCorrelation,
) -> Response {
    let outcome = match tokio::time::timeout_at(
        deadline,
        inference.guardrails().check_payload(
            MCP_SSE_RESPONSE_SPEC,
            resolved.response_guardrails(),
            resolved.attribution().organization_id().as_str(),
            chunks.clone(),
            incoming_headers,
            correlation.observation(),
        ),
    )
    .await
    {
        Ok(Ok(outcome)) => outcome,
        Err(_) => {
            let message = "Upstream MCP SSE stream timed out";
            let response = mcp_http_error(
                StatusCode::GATEWAY_TIMEOUT,
                "upstream_timeout",
                message,
                correlation,
            );
            return finish_sse_rejection(response, message.to_owned(), telemetry_session, config);
        }
        Ok(Err(ResolutionError::Busy)) => {
            let response = resolution_error_response(ResolutionError::Busy, correlation);
            return finish_sse_rejection(
                response,
                "Failed to evaluate MCP response guardrails".to_owned(),
                telemetry_session,
                config,
            );
        }
        Ok(Err(_)) => {
            fail_closed_response_outcome(resolved.response_guardrails(), BlockReason::Unavailable)
        }
    };

    let (rewritten, guardrail_reservations) = match consume_outcome(
        outcome,
        resolved,
        parsed,
        config.protocol_version,
        config.session_id.clone(),
        &mut telemetry_session,
        correlation.observation(),
    ) {
        Ok(result) => result,
        Err(rejected) => {
            let (response, message) = *rejected;
            return finish_sse_rejection(response, message, telemetry_session, config);
        }
    };

    let (output_chunks, retained_buf_reservation) = match rewritten {
        Some(rewritten) => {
            drop(chunks);
            drop(buf_reservation);
            (vec![rewritten], None)
        }
        None => (chunks, Some(buf_reservation)),
    };

    relay_sse_stream(
        inference,
        status,
        stream::iter(output_chunks.into_iter().map(Ok)),
        (
            reservation,
            retained_buf_reservation,
            guardrail_reservations,
        ),
        telemetry_session,
        config,
    )
}

fn finish_sse_rejection(
    response: Response,
    error_message: String,
    telemetry_session: McpTelemetrySession,
    config: SseRelayConfig,
) -> Response {
    drop(config.source);
    telemetry_session.finish(
        Some(response.status().as_u16()),
        McpObservationLevel::Error,
        Some(error_message),
        None,
    );
    response
}
