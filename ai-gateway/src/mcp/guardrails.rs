//! Guardrail evaluation for MCP `tools/call` requests and responses, and for the
//! `tasks/*` messages that carry the same data later.
//!
//! Request and response payloads reuse [`crate::guardrails::Guardrails::check_payload`]
//! with declarative [`spec::Node`] schemas — matching how LLM formats declare
//! their request/response fields in [`crate::capture`].
//!
//! - Request guardrails run on every string and object key of the request before
//!   forwarding upstream, and of a client's answers to a server's questions.
//! - Response guardrails run on every string and object key in `result` and
//!   `error`, for both JSON and SSE responses. Messages an SSE response carries
//!   before the result, such as progress and questions, are relayed live, unchecked.
//! - Object keys, numbers, tool names and other protocol values cannot be
//!   redacted, so a match there blocks.
//! - `requestState` and base64 data (`data` of images and audio, `blob`) are
//!   skipped, since the receiver needs them unchanged.

use std::borrow::Cow;

use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderValue, StatusCode},
    response::Response,
};
use serde::Deserialize;
use serde_json::{Value, json, value::RawValue};

use crate::{
    capture::MAX_INPUT_CAPTURE_BYTES,
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob},
    guardrails::{
        Guardrail, GuardrailLocation, GuardrailRejection, Outcome, PayloadSpec,
        response::ResponseFormat, spec, text::Speaker,
    },
    inference::{InferenceService, MemoryReservation},
    observability::ErrorOrigin,
    resolution::{McpResolvedContext, ResolutionError},
};

use super::{
    errors::{
        JSONRPC_INTERNAL_ERROR, accepted_response, apply_mcp_response_headers, json_mcp_response,
        resolution_error_response,
    },
    live_sse::ResultCheck,
    param_headers::{has_param_headers, sync_param_headers},
    protocol::{
        JSONRPC_INVALID_PARAMS, META_PROTOCOL_VERSION_KEY, ParsedMcpRequest, jsonrpc_error,
    },
    sse::{SseRelayConfig, relay_sse_stream},
    telemetry::McpTelemetrySession,
};

// The trees name members only to treat them differently or to keep their
// protocol names out of the scanned text; `open` objects read all others.

static MCP_REQUEST_NODE: spec::Node = spec::Object::new(&[
    // Both were checked against their only valid values when the request was parsed.
    ("jsonrpc", spec::OPAQUE),
    ("method", spec::OPAQUE),
    ("id", spec::FIXED),
    (
        "params",
        spec::Object::new(&[
            ("name", spec::FIXED),
            ("arguments", spec::EVERYTHING),
            (
                "_meta",
                spec::Object::new(&[
                    ("progressToken", spec::FIXED),
                    // Checked against the supported versions when the request is parsed.
                    (META_PROTOCOL_VERSION_KEY, spec::OPAQUE),
                ])
                .open()
                .node(),
            ),
            (
                "inputResponses",
                spec::Object::new(&[])
                    .open_with(&MCP_ANSWER_OR_MESSAGE)
                    .node(),
            ),
            ("taskId", spec::FIXED),
            ("requestState", spec::OPAQUE),
        ])
        .open()
        .node(),
    ),
    // A client's answer to a question the server asked.
    ("result", MCP_ANSWER_OR_MESSAGE),
    ("error", MCP_ERROR),
])
.open()
.node();

const MCP_RESULT_META: spec::Node = spec::Object::new(&[(
    "io.modelcontextprotocol/related-task",
    spec::Object::new(&[("taskId", spec::FIXED)]).open().node(),
)])
.open()
.node();

const MCP_ERROR: spec::Node = spec::Object::new(&[
    ("code", spec::EVERYTHING),
    ("message", spec::EVERYTHING),
    ("data", spec::EVERYTHING),
])
.open()
.node();

const MCP_MEDIA: spec::Object = spec::Object::new(&[("data", spec::OPAQUE)]);

const MCP_CONTENT_ITEM: spec::Node = spec::Object::new(&[
    ("type", spec::FIXED),
    ("text", spec::EVERYTHING),
    ("mimeType", spec::EVERYTHING),
    ("name", spec::EVERYTHING),
    ("title", spec::EVERYTHING),
    ("description", spec::EVERYTHING),
    ("uri", spec::EVERYTHING),
    ("annotations", spec::EVERYTHING),
    ("_meta", spec::EVERYTHING),
])
.open()
.by(
    "type",
    &[
        ("image", MCP_MEDIA),
        ("audio", MCP_MEDIA),
        (
            "resource",
            spec::Object::new(&[(
                "resource",
                spec::Object::new(&[
                    ("uri", spec::EVERYTHING),
                    ("mimeType", spec::EVERYTHING),
                    ("text", spec::EVERYTHING),
                    ("blob", spec::OPAQUE),
                    ("_meta", spec::EVERYTHING),
                ])
                .open()
                .node(),
            )]),
        ),
    ],
    None,
)
.node();

/// A sampling message, or a client's answer to a question. Only sampling content
/// comes with a `role`; form answers in `content` are read in full.
const MCP_ANSWER_OR_MESSAGE: spec::Node = spec::Object::new(&[
    ("role", spec::FIXED),
    ("action", spec::FIXED),
    ("stopReason", spec::FIXED),
    ("_meta", MCP_RESULT_META),
])
.open()
.by(
    "role",
    &[
        ("user", MCP_SAMPLING_CONTENT),
        ("assistant", MCP_SAMPLING_CONTENT),
    ],
    None,
)
.node();

const MCP_SAMPLING_CONTENT: spec::Object = spec::Object::new(&[(
    "content",
    spec::Node::OneOrMany(
        &spec::Object::new(&[("type", spec::FIXED)])
            .open()
            .by(
                "type",
                &[
                    ("image", MCP_MEDIA),
                    ("audio", MCP_MEDIA),
                    (
                        "tool_use",
                        spec::Object::new(&[("id", spec::FIXED), ("name", spec::FIXED)]),
                    ),
                    (
                        "tool_result",
                        spec::Object::new(&[
                            ("toolUseId", spec::FIXED),
                            ("content", spec::Node::OneOrMany(&MCP_CONTENT_ITEM)),
                        ]),
                    ),
                ],
                None,
            )
            .node(),
    ),
)]);

/// The questions a server asks before it returns a result, by their key.
const MCP_INPUT_REQUESTS: spec::Node = spec::Object::new(&[])
    .open_with(
        &spec::Object::new(&[
            ("method", spec::FIXED),
            (
                "params",
                spec::Object::new(&[("messages", spec::Node::OneOrMany(&MCP_ANSWER_OR_MESSAGE))])
                    .open()
                    .node(),
            ),
        ])
        .open()
        .node(),
    )
    .node();

const MCP_TOOL_RESULT: spec::Node = spec::Object::new(&[
    ("content", spec::each(&MCP_CONTENT_ITEM)),
    ("structuredContent", spec::EVERYTHING),
    ("isError", spec::EVERYTHING),
    ("_meta", MCP_RESULT_META),
    ("resultType", spec::FIXED),
    ("inputRequests", MCP_INPUT_REQUESTS),
    ("requestState", spec::OPAQUE),
    // A call that became a task returns its state in `task` (2025-11-25) or
    // directly in the result (2026-07-28).
    (
        "task",
        spec::Object::new(&[
            ("taskId", spec::FIXED),
            ("status", spec::FIXED),
            ("createdAt", spec::FIXED),
            ("lastUpdatedAt", spec::FIXED),
        ])
        .open()
        .node(),
    ),
    ("taskId", spec::FIXED),
    ("status", spec::FIXED),
    ("createdAt", spec::FIXED),
    ("lastUpdatedAt", spec::FIXED),
])
.open()
.node();

/// A task's state, with the tool result, error or questions it has so far.
const MCP_TASK: spec::Node = spec::Object::new(&[
    ("result", MCP_TOOL_RESULT),
    ("error", MCP_ERROR),
    ("inputRequests", MCP_INPUT_REQUESTS),
    ("_meta", MCP_RESULT_META),
    ("resultType", spec::FIXED),
    ("taskId", spec::FIXED),
    ("status", spec::FIXED),
    ("createdAt", spec::FIXED),
    ("lastUpdatedAt", spec::FIXED),
])
.open()
.node();

static MCP_TOOL_RESPONSE_NODE: spec::Node =
    spec::Object::new(&[("result", MCP_TOOL_RESULT), ("error", MCP_ERROR)])
        .strict()
        .node();

static MCP_TASK_RESPONSE_NODE: spec::Node =
    spec::Object::new(&[("result", MCP_TASK), ("error", MCP_ERROR)])
        .strict()
        .node();

const MCP_REQUEST_SPEC: PayloadSpec = PayloadSpec {
    node: &MCP_REQUEST_NODE,
    format: ResponseFormat::Json,
    location: GuardrailLocation::Request,
    speaker: Speaker::User,
};

fn mcp_response_node(method: &str) -> &'static spec::Node {
    if method == "tasks/get" {
        &MCP_TASK_RESPONSE_NODE
    } else {
        &MCP_TOOL_RESPONSE_NODE
    }
}

pub(super) const fn mcp_response_spec(
    node: &'static spec::Node,
    format: ResponseFormat,
) -> PayloadSpec {
    PayloadSpec {
        node,
        format,
        location: GuardrailLocation::Response,
        speaker: Speaker::Tool,
    }
}

pub(super) fn has_active_request_guardrails(
    parsed: &ParsedMcpRequest,
    resolved: &McpResolvedContext,
) -> bool {
    (matches!(parsed.method.as_str(), "tools/call" | "tasks/update") || parsed.is_client_response)
        && resolved.guardrails().iter().any(Guardrail::is_active)
}

pub(super) fn has_active_response_guardrails(
    method: &str,
    upstream_status: StatusCode,
    resolved: &McpResolvedContext,
) -> bool {
    matches!(method, "tools/call" | "tasks/result" | "tasks/get")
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

/// The JSON-RPC error a client gets instead of a blocked call or its result.
pub(super) fn rejection_error(
    request_id: Option<&Value>,
    rejection: &GuardrailRejection,
    server_name: &str,
    tool_name: Option<&str>,
) -> Value {
    let rpc_code = if rejection.error_origin() == ErrorOrigin::Client {
        JSONRPC_INVALID_PARAMS
    } else {
        JSONRPC_INTERNAL_ERROR
    };
    jsonrpc_error(
        request_id.unwrap_or(&Value::Null),
        rpc_code,
        rejection.message(),
        Some(json!({
            "type": rejection.error_type(),
            "code": rejection.error_code(),
            "server": server_name,
            "tool": tool_name.unwrap_or(""),
        })),
    )
}

type GuardrailRejected = Box<(Response, String)>;
type GuardrailEvalResult = Result<(Option<Bytes>, Vec<MemoryReservation>), GuardrailRejected>;

pub(super) struct CheckedRequest<'a> {
    pub(super) body: Bytes,
    pub(super) headers: Cow<'a, HeaderMap>,
    pub(super) reservations: Vec<MemoryReservation>,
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

impl GuardrailCallContext<'_> {
    async fn evaluate(
        &self,
        spec: PayloadSpec,
        guardrails: &[Guardrail],
        chunks: Vec<Bytes>,
    ) -> Result<Outcome, ResolutionError> {
        self.inference
            .guardrails()
            .check_payload(
                spec,
                guardrails,
                self.resolved.attribution().organization_id().as_str(),
                chunks,
                self.incoming_headers,
                self.correlation.observation(),
            )
            .await
    }

    fn record_rejection_response(
        &self,
        rejection: &GuardrailRejection,
        session_id: Option<HeaderValue>,
        telemetry_session: &mut McpTelemetrySession,
    ) -> (Response, String) {
        telemetry_session
            .guardrails()
            .record_error(rejection.error_origin(), rejection.error_code());
        self.correlation
            .observation()
            .record_error(rejection.error_origin(), rejection.error_code());
        let protocol_version = self.parsed.protocol_version;
        let response = if self.parsed.is_client_response {
            // The id names the server's question, not a request of this client.
            let body = jsonrpc_error(
                &Value::Null,
                JSONRPC_INVALID_PARAMS,
                rejection.message(),
                Some(json!({"type": rejection.error_type(), "code": rejection.error_code()})),
            );
            json_mcp_response(StatusCode::BAD_REQUEST, body, protocol_version)
        } else if self.parsed.is_notification() {
            accepted_response(protocol_version, None)
        } else {
            let body = rejection_error(
                self.parsed.id.as_ref(),
                rejection,
                self.resolved.server().name(),
                self.parsed.tool_name(),
            );
            let mut response = json_mcp_response(StatusCode::OK, body, protocol_version);
            apply_mcp_response_headers(response.headers_mut(), None, session_id);
            response
        };
        (response, rejection.message().to_owned())
    }

    fn consume_outcome(
        &self,
        outcome: Outcome,
        session_id: Option<HeaderValue>,
        telemetry_session: &mut McpTelemetrySession,
    ) -> GuardrailEvalResult {
        let rejection = outcome.rejection();
        let (findings, rewritten, reservations) = outcome.into_response_parts();
        telemetry_session.guardrails().record_findings(findings);
        if let Some(rejection) = rejection {
            return Err(Box::new(self.record_rejection_response(
                &rejection,
                session_id,
                telemetry_session,
            )));
        }
        Ok((rewritten, reservations))
    }

    /// Evaluates request guardrails on an MCP `tools/call` payload, or on a client's
    /// answers to a server's questions, before forwarding
    /// upstream. Returns the possibly redacted body and matching request headers on
    /// allow or `Err(response)` when a guardrail blocks or capacity is exhausted.
    pub(super) async fn check_request(
        &self,
        forward_body: Bytes,
        telemetry_session: &mut McpTelemetrySession,
    ) -> Result<CheckedRequest<'_>, GuardrailRejected> {
        if !has_active_request_guardrails(self.parsed, self.resolved) {
            return Ok(CheckedRequest {
                body: forward_body,
                headers: Cow::Borrowed(self.incoming_headers),
                reservations: Vec::new(),
            });
        }
        let outcome = self
            .evaluate(
                MCP_REQUEST_SPEC,
                self.resolved.guardrails(),
                vec![forward_body.clone()],
            )
            .await
            .map_err(|error| {
                Box::new((
                    resolution_error_response(error, self.correlation),
                    "Failed to evaluate MCP request guardrails".to_owned(),
                ))
            })?;

        let (rewritten, reservations) = self.consume_outcome(outcome, None, telemetry_session)?;

        let next_body = rewritten.unwrap_or_else(|| forward_body.clone());
        if telemetry_session.needs_checked_input() {
            let body = next_body.clone();
            let input = self
                .inference
                .run_cpu(
                    CpuJob::ParseRequest,
                    CpuClass::Standard,
                    body.len(),
                    move || extract_params_for_telemetry(&body),
                )
                .await;
            telemetry_session.set_input(input.ok().flatten());
        }
        let headers = self.sync_param_headers(forward_body, &next_body).await?;
        Ok(CheckedRequest {
            body: next_body,
            headers,
            reservations,
        })
    }

    async fn sync_param_headers(
        &self,
        original_body: Bytes,
        checked_body: &Bytes,
    ) -> Result<Cow<'_, HeaderMap>, GuardrailRejected> {
        if !has_param_headers(self.incoming_headers) {
            return Ok(Cow::Borrowed(self.incoming_headers));
        }
        let headers = self.incoming_headers.clone();
        let checked_body = checked_body.clone();
        self.inference
            .run_cpu(
                CpuJob::ParseRequest,
                CpuClass::Standard,
                original_body.len().saturating_add(checked_body.len()),
                move || sync_param_headers(&headers, &original_body, &checked_body),
            )
            .await
            .map(Cow::Owned)
            .map_err(|error| {
                Box::new((
                    resolution_error_response(error, self.correlation),
                    "Gateway is at capacity".to_owned(),
                ))
            })
    }

    /// Evaluates response guardrails on a buffered JSON response with a tool result.
    /// Fails closed on unreadable JSON, which includes a compressed body.
    pub(super) async fn check_buffered_response(
        &self,
        body_bytes: Vec<u8>,
        session_id: Option<HeaderValue>,
        telemetry_session: &mut McpTelemetrySession,
    ) -> Result<(Vec<u8>, Vec<MemoryReservation>), GuardrailRejected> {
        let body = Bytes::from(body_bytes);
        let outcome = self
            .evaluate(
                mcp_response_spec(mcp_response_node(&self.parsed.method), ResponseFormat::Json),
                self.resolved.response_guardrails(),
                vec![body.clone()],
            )
            .await
            .map_err(|error| {
                Box::new((
                    resolution_error_response(error, self.correlation),
                    "Failed to evaluate MCP response guardrails".to_owned(),
                ))
            })?;

        let (rewritten, reservations) =
            self.consume_outcome(outcome, session_id, telemetry_session)?;
        Ok((Vec::from(rewritten.unwrap_or(body)), reservations))
    }

    /// Relays an SSE response whose tool result is checked before the client gets it.
    pub(super) fn relay_guarded_sse(
        &self,
        upstream: reqwest::Response,
        reservation: MemoryReservation,
        telemetry_session: McpTelemetrySession,
        config: SseRelayConfig,
    ) -> Response {
        self.correlation.observation().record_guardrails_evaluated();
        let remaining = config
            .max_execution_time
            .saturating_sub(telemetry_session.started().elapsed());
        let check = ResultCheck {
            guardrails: self.inference.guardrails().clone(),
            response_guardrails: self.resolved.response_guardrails().to_vec(),
            response_node: mcp_response_node(&self.parsed.method),
            organization_id: self
                .resolved
                .attribution()
                .organization_id()
                .as_str()
                .to_owned(),
            incoming_headers: self.incoming_headers.clone(),
            correlation: self.correlation.clone(),
            cpu: self.inference.cpu(),
            request_id: self.parsed.id.clone(),
            server_name: self.resolved.server().name().to_owned(),
            tool_name: self.parsed.tool_name().map(str::to_owned),
            deadline: tokio::time::Instant::now() + remaining,
            stall_timeout: config.stall_timeout,
            record: telemetry_session.guardrails().clone(),
        };
        relay_sse_stream(
            self.inference,
            upstream.status(),
            check.into_live_stream(upstream),
            reservation,
            telemetry_session,
            config,
        )
    }
}
