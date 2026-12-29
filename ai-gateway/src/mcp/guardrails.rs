//! Guardrail evaluation for MCP messages. [`GUARDED_METHODS`] says per method which
//! fields of the request and of its response are checked; everything else passes.
//! The response is held until it is checked only when response guardrails apply.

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
        BlockReason, GuardrailLocation, GuardrailRejection, Outcome, PayloadSpec,
        fail_closed_response_outcome, response::ResponseFormat, spec, text::Speaker,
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
    guarded_sse::{EventCheck, guarded_sse_chunks},
    param_headers::{has_param_headers, sync_param_headers},
    protocol::{
        JSONRPC_INVALID_PARAMS, JSONRPC_METHOD_NOT_FOUND, ParsedMcpRequest, TaskParam,
        jsonrpc_error,
    },
    sse::{SseRelayConfig, relay_sse_response},
    telemetry::McpTelemetrySession,
};

/// A method whose messages carry guarded text.
pub(super) struct GuardedMethod {
    pub(super) name: &'static str,
    request: Option<&'static spec::Node>,
    response: GuardedResponse,
}

enum GuardedResponse {
    Check(&'static spec::Node),
    /// Returns tool results in a form that is not checked, so the method is refused
    /// unless all response guardrails only log.
    Refuse,
}

pub(super) static GUARDED_METHODS: [GuardedMethod; 3] = [
    GuardedMethod {
        name: "tools/call",
        request: Some(&TOOL_CALL),
        response: GuardedResponse::Check(&TOOL_RESULT),
    },
    GuardedMethod {
        name: "tasks/get",
        request: None,
        response: GuardedResponse::Refuse,
    },
    GuardedMethod {
        name: "tasks/result",
        request: None,
        response: GuardedResponse::Refuse,
    },
];

static TOOL_CALL: spec::Node = spec::Object::new(&[(
    "params",
    spec::Object::new(&[("arguments", spec::strings(spec::LEAF))]).node(),
)])
.node();

static TOOL_RESULT: spec::Node = spec::Object::new(&[
    (
        "result",
        spec::Object::new(&[
            ("content", spec::each(&CONTENT_ITEM)),
            ("structuredContent", spec::everything(spec::LEAF)),
        ])
        .strict()
        .node(),
    ),
    (
        "error",
        spec::Object::new(&[("message", spec::text(spec::LEAF))])
            .strict()
            .node(),
    ),
])
.strict()
.node();

const CONTENT_ITEM: spec::Node = spec::Object::new(&[
    ("text", spec::text(spec::LEAF)),
    (
        "resource",
        spec::Object::new(&[("text", spec::text(spec::LEAF))])
            .strict()
            .node(),
    ),
])
.strict()
.node();

fn guarded_method(method: &str) -> Option<&'static GuardedMethod> {
    GUARDED_METHODS
        .iter()
        .find(|guarded| guarded.name == method)
}

/// The fields to check in a successful response to `method`, if any guardrail applies.
pub(super) fn response_fields(
    method: &str,
    upstream_status: StatusCode,
    resolved: &McpResolvedContext,
) -> Option<&'static spec::Node> {
    match guarded_method(method)?.response {
        GuardedResponse::Check(fields)
            if upstream_status.is_success()
                && is_any_active(resolved, GuardrailLocation::Response) =>
        {
            Some(fields)
        }
        GuardedResponse::Check(_) | GuardedResponse::Refuse => None,
    }
}

fn is_any_active(resolved: &McpResolvedContext, location: GuardrailLocation) -> bool {
    resolved
        .guardrails()
        .iter()
        .any(|guardrail| guardrail.is_active_on(location))
}

const fn response_spec(node: &'static spec::Node, format: ResponseFormat) -> PayloadSpec {
    PayloadSpec {
        node,
        format,
        location: GuardrailLocation::Response,
        speaker: Speaker::Tool,
    }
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
    async fn evaluate(&self, spec: PayloadSpec, body: Bytes) -> Result<Outcome, ResolutionError> {
        self.inference
            .guardrails()
            .check_payload(
                spec,
                self.resolved.guardrails(),
                self.resolved.attribution().organization_id().as_str(),
                vec![body],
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
        let response = if self.parsed.is_notification() {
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

    /// Evaluates request guardrails before forwarding upstream. Returns the possibly
    /// redacted body and matching request headers, or `Err(response)` when the call is
    /// refused.
    pub(super) async fn check_request(
        &self,
        forward_body: Bytes,
        telemetry_session: &mut McpTelemetrySession,
    ) -> Result<CheckedRequest<'_>, GuardrailRejected> {
        let method = guarded_method(&self.parsed.method);
        let is_result_unchecked = self.parsed.task_param == Some(TaskParam::Subscription)
            || method.is_some_and(|method| {
                self.parsed.task_param.is_some()
                    || matches!(method.response, GuardedResponse::Refuse)
            });
        if is_result_unchecked
            && fail_closed_response_outcome(self.resolved.guardrails(), BlockReason::Unreadable)
                .rejection()
                .is_some()
        {
            return Err(Box::new(self.refuse_unchecked_result()));
        }
        let fields = method
            .and_then(|method| method.request)
            .filter(|_| is_any_active(self.resolved, GuardrailLocation::Request));
        let Some(node) = fields else {
            return Ok(CheckedRequest {
                body: forward_body,
                headers: Cow::Borrowed(self.incoming_headers),
                reservations: Vec::new(),
            });
        };
        let spec = PayloadSpec {
            node,
            format: ResponseFormat::Json,
            location: GuardrailLocation::Request,
            speaker: Speaker::User,
        };
        let outcome = self
            .evaluate(spec, forward_body.clone())
            .await
            .map_err(|error| {
                Box::new((
                    resolution_error_response(error, self.correlation),
                    "Failed to evaluate MCP request guardrails".to_owned(),
                ))
            })?;

        let (rewritten, reservations) = self.consume_outcome(outcome, None, telemetry_session)?;

        let next_body = rewritten.unwrap_or_else(|| forward_body.clone());
        if telemetry_session.is_checked_input_needed() {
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

    fn refuse_unchecked_result(&self) -> (Response, String) {
        let message = "Tasks are unavailable while guardrails check tool call results";
        let protocol_version = self.parsed.protocol_version;
        let response = if self.parsed.is_notification() {
            accepted_response(protocol_version, None)
        } else {
            let id = self.parsed.id.as_ref().unwrap_or(&Value::Null);
            let body = jsonrpc_error(id, JSONRPC_METHOD_NOT_FOUND, message, None);
            json_mcp_response(StatusCode::OK, body, protocol_version)
        };
        (response, message.to_owned())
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
        fields: &'static spec::Node,
        body_bytes: Vec<u8>,
        session_id: Option<HeaderValue>,
        telemetry_session: &mut McpTelemetrySession,
    ) -> Result<(Vec<u8>, Vec<MemoryReservation>), GuardrailRejected> {
        let body = Bytes::from(body_bytes);
        let outcome = self
            .evaluate(response_spec(fields, ResponseFormat::Json), body.clone())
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

    /// Relays an SSE response, holding each event until its `fields` are checked.
    pub(super) fn relay_guarded_sse(
        &self,
        fields: &'static spec::Node,
        upstream: reqwest::Response,
        reservation: MemoryReservation,
        telemetry_session: McpTelemetrySession,
        config: SseRelayConfig,
    ) -> Response {
        self.correlation.observation().record_guardrails_evaluated();
        let check = EventCheck {
            guardrails: self.inference.guardrails().clone(),
            rules: self.resolved.guardrails().to_vec(),
            spec: response_spec(fields, ResponseFormat::Sse),
            organization_id: self
                .resolved
                .attribution()
                .organization_id()
                .as_str()
                .to_owned(),
            incoming_headers: self.incoming_headers.clone(),
            correlation: self.correlation.clone(),
            request_id: self.parsed.id.clone(),
            server_name: self.resolved.server().name().to_owned(),
            tool_name: self.parsed.tool_name().map(str::to_owned),
            record: telemetry_session.guardrails().clone(),
        };
        relay_sse_response(
            self.inference,
            upstream.status(),
            guarded_sse_chunks(check, upstream),
            reservation,
            telemetry_session,
            config,
        )
    }
}
