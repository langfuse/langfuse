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
    observability::ErrorOrigin,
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

pub(super) struct GuardrailCallContext<'a> {
    pub(super) inference: &'a InferenceService,
    pub(super) incoming_headers: &'a HeaderMap,
    pub(super) resolved: &'a McpResolvedContext,
    pub(super) parsed: &'a ParsedMcpRequest,
    pub(super) correlation: &'a RequestCorrelation,
}

type GuardrailRejected = Box<(Response, String)>;
type GuardrailEvalResult = Result<(Option<Bytes>, Vec<MemoryReservation>), GuardrailRejected>;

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

impl GuardrailCallContext<'_> {
    fn record_rejection_response(
        &self,
        rejection: &GuardrailRejection,
        protocol_version: Option<&'static str>,
        session_id: Option<HeaderValue>,
        telemetry_session: &mut McpTelemetrySession,
    ) -> (Response, String) {
        telemetry_session.record_guardrail_error(rejection.error_origin(), rejection.error_code());
        self.correlation
            .observation()
            .record_error(rejection.error_origin(), rejection.error_code());
        let rpc_code = if rejection.error_origin() == ErrorOrigin::Client {
            JSONRPC_INVALID_PARAMS
        } else {
            JSONRPC_INTERNAL_ERROR
        };
        let body = jsonrpc_error(
            self.parsed.id.as_ref().unwrap_or(&Value::Null),
            rpc_code,
            rejection.message(),
            Some(json!({
                "type": rejection.error_type(),
                "code": rejection.error_code(),
                "server": self.resolved.server().name(),
                "tool": self.parsed.target_name.as_deref().unwrap_or(""),
            })),
        );
        let mut response = json_mcp_response(StatusCode::OK, body, protocol_version);
        apply_mcp_response_headers(response.headers_mut(), None, session_id);
        (response, rejection.message().to_owned())
    }

    fn consume_outcome(
        &self,
        outcome: Outcome,
        protocol_version: Option<&'static str>,
        session_id: Option<HeaderValue>,
        telemetry_session: &mut McpTelemetrySession,
    ) -> GuardrailEvalResult {
        let rejection = outcome.rejection();
        let (findings, rewritten, reservations) = outcome.into_response_parts();
        telemetry_session.record_guardrails(findings);
        if let Some(rejection) = rejection {
            return Err(Box::new(self.record_rejection_response(
                &rejection,
                protocol_version,
                session_id,
                telemetry_session,
            )));
        }
        Ok((rewritten, reservations))
    }

    /// Evaluates fail-closed response guardrails when an upstream response is
    /// unreadable or exceeds `MAX_MCP_RESPONSE_BYTES`. Returns `Some((response, message))`
    /// if a guardrail blocks, or `None` when only `LOG` guardrails matched.
    pub(super) fn fail_closed_response(
        &self,
        reason: BlockReason,
        protocol_version: Option<&'static str>,
        session_id: Option<HeaderValue>,
        telemetry_session: &mut McpTelemetrySession,
    ) -> Option<(Response, String)> {
        self.correlation.observation().record_guardrails_evaluated();
        let outcome = fail_closed_response_outcome(self.resolved.response_guardrails(), reason);
        self.consume_outcome(outcome, protocol_version, session_id, telemetry_session)
            .err()
            .map(|rejected| *rejected)
    }

    /// Evaluates request guardrails on an MCP `tools/call` payload before forwarding
    /// upstream. Returns `Ok((possibly_redacted_body, reservations))` on allow or
    /// `Err(response)` when a guardrail blocks or capacity is exhausted.
    pub(super) async fn check_request(
        &self,
        forward_body: Bytes,
        telemetry_session: &mut McpTelemetrySession,
    ) -> Result<(Bytes, Vec<MemoryReservation>), GuardrailRejected> {
        if !has_active_request_guardrails(&self.parsed.method, self.resolved) {
            return Ok((forward_body, Vec::new()));
        }
        let outcome = match self
            .inference
            .guardrails()
            .check_payload(
                MCP_REQUEST_SPEC,
                self.resolved.guardrails(),
                self.resolved.attribution().organization_id().as_str(),
                vec![forward_body.clone()],
                self.incoming_headers,
                self.correlation.observation(),
            )
            .await
        {
            Ok(outcome) => outcome,
            Err(error) => {
                return Err(Box::new((
                    resolution_error_response(error, self.correlation),
                    "Failed to evaluate MCP request guardrails".to_owned(),
                )));
            }
        };

        if self.parsed.is_notification()
            && let Some(rejection) = outcome.rejection()
        {
            telemetry_session.record_guardrails(outcome.into_findings());
            telemetry_session
                .record_guardrail_error(rejection.error_origin(), rejection.error_code());
            self.correlation
                .observation()
                .record_error(rejection.error_origin(), rejection.error_code());
            return Err(Box::new((
                accepted_response(self.parsed.protocol_version, None),
                rejection.message().to_owned(),
            )));
        }

        let (rewritten, reservations) = self.consume_outcome(
            outcome,
            self.parsed.protocol_version,
            None,
            telemetry_session,
        )?;

        let next_body = if let Some(rewritten) = rewritten {
            if telemetry_session.is_full_ingestion() {
                telemetry_session.set_input(extract_params_for_telemetry(&rewritten));
            }
            rewritten
        } else {
            if telemetry_session.is_full_ingestion()
                && self
                    .resolved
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
    pub(super) async fn check_buffered_response(
        &self,
        identity_encoding: bool,
        body_bytes: Vec<u8>,
        session_id: Option<HeaderValue>,
        telemetry_session: &mut McpTelemetrySession,
    ) -> Result<(Vec<u8>, Vec<MemoryReservation>), GuardrailRejected> {
        let body = Bytes::from(body_bytes);
        let outcome = if identity_encoding {
            match self
                .inference
                .guardrails()
                .check_payload(
                    MCP_JSON_RESPONSE_SPEC,
                    self.resolved.response_guardrails(),
                    self.resolved.attribution().organization_id().as_str(),
                    vec![body.clone()],
                    self.incoming_headers,
                    self.correlation.observation(),
                )
                .await
            {
                Ok(outcome) => outcome,
                Err(error) => {
                    return Err(Box::new((
                        resolution_error_response(error, self.correlation),
                        "Failed to evaluate MCP response guardrails".to_owned(),
                    )));
                }
            }
        } else {
            self.correlation.observation().record_guardrails_evaluated();
            fail_closed_response_outcome(
                self.resolved.response_guardrails(),
                BlockReason::Unreadable,
            )
        };

        let (rewritten, reservations) = self.consume_outcome(
            outcome,
            self.parsed.protocol_version,
            session_id,
            telemetry_session,
        )?;
        let final_bytes = match rewritten {
            Some(rewritten) => Vec::from(rewritten),
            None => Vec::from(body),
        };
        Ok((final_bytes, reservations))
    }

    /// Buffers an MCP `tools/call` SSE response up to `MAX_MCP_RESPONSE_BYTES`,
    /// evaluates it through the shared [`ResponseFormat::Sse`] guardrail pipeline,
    /// and relays the checked stream via [`relay_sse_stream`].
    pub(super) async fn relay_guarded_sse(
        &self,
        upstream: reqwest::Response,
        reservation: MemoryReservation,
        mut telemetry_session: McpTelemetrySession,
        config: SseRelayConfig,
    ) -> Response {
        let status = upstream.status();
        if !transport::identity_encoding(upstream.headers()) {
            if let Some((response, message)) = self.fail_closed_response(
                BlockReason::Unreadable,
                config.protocol_version,
                config.session_id.clone(),
                &mut telemetry_session,
            ) {
                return finish_sse_rejection(response, message, telemetry_session, config);
            }
            return relay_sse_response(
                self.inference,
                upstream,
                reservation,
                telemetry_session,
                config,
            );
        }

        let remaining = config
            .max_execution_time
            .saturating_sub(telemetry_session.started().elapsed());
        let deadline = tokio::time::Instant::now() + remaining;

        let (chunks, buf_reservation) = match read_bounded_response(
            upstream,
            MAX_MCP_RESPONSE_BYTES,
            self.inference.guardrails().memory_budget(),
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
                if let Some((response, message)) = self.fail_closed_response(
                    BlockReason::InputTooLarge,
                    config.protocol_version,
                    config.session_id.clone(),
                    &mut telemetry_session,
                ) {
                    return finish_sse_rejection(response, message, telemetry_session, config);
                }
                let combined =
                    stream::iter(prefix.into_iter().map(Ok)).chain(upstream_sse_chunks(response));
                return relay_sse_stream(
                    self.inference,
                    status,
                    combined,
                    (reservation, buf_reservation),
                    telemetry_session,
                    config,
                );
            }
            BufferedResponse::Busy(_) => {
                let response = resolution_error_response(ResolutionError::Busy, self.correlation);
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
                let response = mcp_http_error(err_status, code, message, self.correlation);
                return finish_sse_rejection(
                    response,
                    message.to_owned(),
                    telemetry_session,
                    config,
                );
            }
        };

        self.evaluate_and_relay_buffered_sse(
            status,
            deadline,
            chunks,
            (reservation, buf_reservation),
            telemetry_session,
            config,
        )
        .await
    }

    async fn evaluate_and_relay_buffered_sse(
        &self,
        status: StatusCode,
        deadline: tokio::time::Instant,
        chunks: Vec<Bytes>,
        (reservation, buf_reservation): (MemoryReservation, MemoryReservation),
        mut telemetry_session: McpTelemetrySession,
        config: SseRelayConfig,
    ) -> Response {
        let outcome = match tokio::time::timeout_at(
            deadline,
            self.inference.guardrails().check_payload(
                MCP_SSE_RESPONSE_SPEC,
                self.resolved.response_guardrails(),
                self.resolved.attribution().organization_id().as_str(),
                chunks.clone(),
                self.incoming_headers,
                self.correlation.observation(),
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
                    self.correlation,
                );
                return finish_sse_rejection(
                    response,
                    message.to_owned(),
                    telemetry_session,
                    config,
                );
            }
            Ok(Err(ResolutionError::Busy)) => {
                let response = resolution_error_response(ResolutionError::Busy, self.correlation);
                return finish_sse_rejection(
                    response,
                    "Failed to evaluate MCP response guardrails".to_owned(),
                    telemetry_session,
                    config,
                );
            }
            Ok(Err(_)) => fail_closed_response_outcome(
                self.resolved.response_guardrails(),
                BlockReason::Unavailable,
            ),
        };

        let (rewritten, guardrail_reservations) = match self.consume_outcome(
            outcome,
            config.protocol_version,
            config.session_id.clone(),
            &mut telemetry_session,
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
            self.inference,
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
