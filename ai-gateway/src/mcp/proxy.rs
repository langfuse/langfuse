use std::time::{Duration, Instant};

use axum::{
    body::Bytes,
    extract::Request,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use reqwest::Url;
use reqwest_tracing::DisableOtelPropagation;
use serde_json::Value;

use crate::{
    capture::sse::{SseDecoder, UTF8_BOM},
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob},
    http::{InferenceHttpError, read_request_body},
    inference::{InferenceService, MemoryReservation},
    observability::Wait,
    resolution::{
        McpAuthType, McpCredentialStatus, McpRemoteServerTarget, McpResolvedContext,
        McpServerTarget, ResolutionError,
    },
    telemetry::McpObservationLevel,
};

use super::{
    errors::{
        CredentialErrorReason, ForwardedResponseHeaders, PENDING_AUTH_SESSION_ID, ToolRejection,
        UpstreamCredentialContext, UpstreamReadError, accepted_response, buffered_mcp_response,
        http_error_response, json_mcp_response, mcp_http_error, resolution_error_response,
        tool_rejection_error_response, upstream_credential_error_response,
        upstream_rejected_reason,
    },
    guardrails::{CheckedRequest, GuardrailCallContext, response_fields},
    legacy_session::{
        EphemeralLegacyTarget, McpSessionBinding, NegotiatedSource, invalid_session_response,
        is_genuine_protocol_mismatch,
    },
    policy::{McpToolPolicySet, filter_tools_list_in_place},
    protocol::{
        CapabilityDecision, FilterOutcome, MCP_METHOD_HEADER, MCP_NAME_HEADER,
        MCP_PARAM_HEADER_PREFIX, MCP_PROTOCOL_VERSION_HEADER, MCP_SESSION_ID_HEADER,
        McpProtocolEra, ParsedMcpRequest, check_request_capabilities, extract_response_outcome,
        filter_upstream_json_response, insert_modern_result_type, is_json_rpc_response_payload,
        jsonrpc_has_error, jsonrpc_has_result, needs_capability_response_filtering,
        parse_mcp_request, probe_response_outcome, strip_tasks_extension, validate_http_headers,
    },
    sse::{SseRelayConfig, relay_sse_response, upstream_sse_chunks},
    telemetry::McpTelemetrySession,
};

pub(super) const MAX_MCP_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const INVALID_ANSWER_MESSAGE: &str =
    "Upstream MCP server did not return a valid JSON-RPC response to this request";
const FORWARDED_TRACE_HEADERS: &[&str] = &["traceparent", "tracestate", "baggage"];

pub(super) struct EarlyResponse {
    pub(super) status: u16,
    pub(super) level: McpObservationLevel,
    pub(super) error_message: Option<String>,
    pub(super) response: Response,
}

pub(super) struct UpstreamRejectCheck<'a> {
    pub(super) server: &'a McpRemoteServerTarget,
    pub(super) request_id: &'a Value,
    pub(super) method: &'a str,
    pub(super) era: McpProtocolEra,
    pub(super) protocol_version: Option<&'static str>,
    pub(super) is_notification: bool,
}

#[derive(Clone, Copy)]
struct DeliveryBudget {
    deadline: tokio::time::Instant,
    stall_timeout: Duration,
}

enum ProcessedUpstreamBody {
    Json {
        bytes: Vec<u8>,
        rpc_is_error: bool,
        rpc_error_message: Option<String>,
        output: Option<Value>,
        initialize_accepted: bool,
    },
    UnparseableFiltered,
    Raw {
        bytes: Vec<u8>,
        error_message: Option<String>,
    },
}

impl ProcessedUpstreamBody {
    fn is_accepted_initialize_result(&self) -> bool {
        matches!(
            self,
            Self::Json {
                initialize_accepted: true,
                ..
            }
        )
    }
}

struct UpstreamResponseContext<'a> {
    call: GuardrailCallContext<'a>,
    upstream_server: &'a McpRemoteServerTarget,
    session_binding: &'a McpSessionBinding<'a>,
    execution_limits: crate::config::ExecutionLimits,
    source: NegotiatedSource,
}

#[derive(Clone, Copy)]
enum TelemetryCapture {
    Disabled,
    MetadataOnly,
    FullContent,
}

impl TelemetryCapture {
    fn from_session(session: &McpTelemetrySession) -> Self {
        if !session.is_active() {
            Self::Disabled
        } else if session.is_full_ingestion() {
            Self::FullContent
        } else {
            Self::MetadataOnly
        }
    }
}

fn reserve_modernize_headroom(
    needed: bool,
    body_len: usize,
    reservation: &mut MemoryReservation,
) -> Result<(), ResolutionError> {
    if !needed || body_len == 0 {
        return Ok(());
    }
    reservation.try_reserve_additional(body_len.saturating_add(32), "mcp_response_modernize")
}

pub(super) fn finish_with_error(
    telemetry_session: McpTelemetrySession,
    response: Response,
    error_message: impl Into<String>,
) -> Response {
    telemetry_session.finish(
        Some(response.status().as_u16()),
        McpObservationLevel::Error,
        Some(error_message.into()),
        None,
    );
    response
}

fn finish_resolution_error(
    error: ResolutionError,
    telemetry_session: McpTelemetrySession,
    message: &str,
    correlation: &RequestCorrelation,
) -> Response {
    finish_with_error(
        telemetry_session,
        resolution_error_response(error, correlation),
        message,
    )
}

#[derive(Clone, Copy)]
struct BufferedResponseOptions {
    upstream_status: StatusCode,
    telemetry: TelemetryCapture,
    translate_result: bool,
    mismatch_check_era: Option<McpProtocolEra>,
}

pub(crate) async fn handle_mcp_post(
    inference: &InferenceService,
    gateway_key: &str,
    server_name: &str,
    request: Request,
    correlation: &mut RequestCorrelation,
) -> Response {
    if !crate::transport::identity_encoding(request.headers()) {
        return http_error_response(&InferenceHttpError::UnsupportedEncoding, correlation);
    }

    if let Err(rejection) = validate_http_headers(request.headers()) {
        return json_mcp_response(rejection.status, rejection.body, None);
    }

    let reservation = match inference.try_reserve_memory("mcp_request") {
        Ok(reservation) => reservation,
        Err(error) => return resolution_error_response(error, correlation),
    };

    let (parts, body) = request.into_parts();
    let started_body = Instant::now();
    let read = read_request_body(
        body,
        &parts.headers,
        inference.max_request_bytes(),
        reservation,
    )
    .await;
    correlation
        .observation()
        .record_wait(Wait::RequestBody, started_body.elapsed());
    let (bytes, reservation) = match read {
        Ok(result) => result,
        Err(error) => return http_error_response(&error, correlation),
    };

    let request_bytes = bytes.len();
    correlation
        .observation()
        .record_request_bytes(request_bytes);

    let (parsed, reservation) = match parse_request_on_cpu(
        inference,
        &parts.headers,
        bytes,
        request_bytes,
        reservation,
        correlation,
    )
    .await
    {
        Ok(result) => result,
        Err(response) => return *response,
    };

    let resolved = match resolve_mcp_context(
        inference,
        gateway_key,
        server_name,
        request_bytes,
        correlation,
    )
    .await
    {
        Ok(resolved) => resolved,
        Err(error) => return resolution_error_response(error, correlation),
    };

    match resolved.server() {
        McpServerTarget::Remote(remote) => {
            handle_remote_mcp_post(
                inference,
                &parts.headers,
                &resolved,
                remote,
                parsed,
                request_bytes,
                reservation,
                correlation,
            )
            .await
        }
        McpServerTarget::Virtual(virtual_server) => {
            super::virtual_proxy::handle_virtual_mcp_post(
                inference,
                &parts.headers,
                &resolved,
                virtual_server,
                parsed,
                reservation,
                correlation,
            )
            .await
        }
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "dispatches a resolved remote MCP request with its body reservation and correlation"
)]
async fn handle_remote_mcp_post(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    remote: &McpRemoteServerTarget,
    parsed: ParsedMcpRequest,
    request_bytes: usize,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    let (mut parsed, decision, reservation) =
        match evaluate_capabilities_on_cpu(inference, parsed, remote, request_bytes, reservation)
            .await
        {
            Ok(result) => result,
            Err(error) => return resolution_error_response(error, correlation),
        };

    let forward_body = match decision {
        CapabilityDecision::Forward(body) => body,
        CapabilityDecision::Synthetic(body) => {
            return json_mcp_response(StatusCode::OK, body, parsed.protocol_version);
        }
        CapabilityDecision::DropNotification => {
            return accepted_response(parsed.protocol_version, None);
        }
    };

    if parsed.method == "tools/call"
        && !resolved
            .tool_policy()
            .allows_call(remote.name(), parsed.target_name.as_deref())
    {
        return tool_rejection_response(
            inference,
            resolved,
            &mut parsed,
            ToolRejection::NotAllowed,
            correlation,
        );
    }

    // A task request does not say which tool or key started the task, so only keys that
    // may use every tool can send one.
    if parsed.is_task_request() && !resolved.tool_policy().is_unrestricted(remote.name()) {
        return tool_rejection_response(
            inference,
            resolved,
            &mut parsed,
            ToolRejection::TasksNotAllowed,
            correlation,
        );
    }

    if remote.credential_status() != McpCredentialStatus::Ready {
        return missing_credential_response(inference, resolved, remote, &mut parsed, correlation);
    }

    forward_mcp_request(
        inference,
        incoming_headers,
        resolved,
        remote,
        parsed,
        forward_body,
        ForwardMode::Remote,
        reservation,
        correlation,
    )
    .await
}

pub(super) fn remaining_budget(
    started: Instant,
    limits: crate::config::ExecutionLimits,
) -> Duration {
    limits.max_execution_time.saturating_sub(started.elapsed())
}

pub(super) async fn resolve_mcp_context(
    inference: &InferenceService,
    gateway_key: &str,
    server_name: &str,
    request_bytes: usize,
    correlation: &mut RequestCorrelation,
) -> Result<McpResolvedContext, ResolutionError> {
    let resolved = inference
        .resolve_mcp(gateway_key, server_name, request_bytes, correlation)
        .await
        .inspect_err(|error| {
            if let ResolutionError::RateLimited(limit) = error {
                correlation.record_rate_limit(limit);
            }
        })?;
    correlation.record_mcp_resolution(&resolved);
    Ok(resolved)
}

pub(super) fn delivery_deadline(
    started: Instant,
    limits: crate::config::ExecutionLimits,
) -> tokio::time::Instant {
    let remaining = limits.max_execution_time.saturating_sub(started.elapsed());
    tokio::time::Instant::now() + remaining.max(limits.stall_timeout)
}

async fn parse_request_on_cpu(
    inference: &InferenceService,
    headers: &HeaderMap,
    bytes: Bytes,
    request_bytes: usize,
    reservation: MemoryReservation,
    correlation: &RequestCorrelation,
) -> Result<(ParsedMcpRequest, MemoryReservation), Box<Response>> {
    let parse_headers = headers.clone();
    let (parsed_result, reservation) = inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            request_bytes,
            move || (parse_mcp_request(&parse_headers, bytes), reservation),
        )
        .await
        .map_err(|error| Box::new(resolution_error_response(error, correlation)))?;
    let parsed = parsed_result
        .map_err(|rejection| Box::new(json_mcp_response(rejection.status, rejection.body, None)))?;
    Ok((parsed, reservation))
}

pub(super) fn tool_rejection_response(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    parsed: &mut ParsedMcpRequest,
    rejection: ToolRejection,
    correlation: &mut RequestCorrelation,
) -> Response {
    if parsed.is_notification() {
        return accepted_response(parsed.protocol_version, None);
    }
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, parsed, correlation);
    let (message, response) = tool_rejection_error_response(
        rejection,
        resolved.server().name(),
        parsed.id.as_ref().unwrap_or(&Value::Null),
        parsed.target_name.as_deref().unwrap_or(""),
        parsed.protocol_version,
        correlation,
    );
    telemetry_session.finish(
        Some(StatusCode::OK.as_u16()),
        McpObservationLevel::Error,
        Some(message),
        None,
    );
    response
}

pub(super) fn missing_credential_response(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    upstream_server: &McpRemoteServerTarget,
    parsed: &mut ParsedMcpRequest,
    correlation: &mut RequestCorrelation,
) -> Response {
    if parsed.is_notification() {
        return accepted_response(parsed.protocol_version, None);
    }
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, parsed, correlation);
    let (telemetry_reason, response) = upstream_credential_error_response(
        &UpstreamCredentialContext {
            server: upstream_server,
            request_id: parsed.id.as_ref().unwrap_or(&Value::Null),
            method: &parsed.method,
            era: parsed.era,
            protocol_version: parsed.protocol_version,
            reason: CredentialErrorReason::Missing,
        },
        correlation,
    );
    telemetry_session.finish(
        Some(StatusCode::OK.as_u16()),
        McpObservationLevel::Error,
        Some(telemetry_reason.to_owned()),
        None,
    );
    response
}

async fn evaluate_capabilities_on_cpu(
    inference: &InferenceService,
    mut parsed: ParsedMcpRequest,
    server: &McpRemoteServerTarget,
    request_bytes: usize,
    reservation: MemoryReservation,
) -> Result<(ParsedMcpRequest, CapabilityDecision, MemoryReservation), ResolutionError> {
    let server = server.clone();
    inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            request_bytes,
            move || {
                let decision = check_request_capabilities(&mut parsed, &server);
                (parsed, decision, reservation)
            },
        )
        .await
}

fn needs_response_filtering(
    method: &str,
    server: &McpRemoteServerTarget,
    tool_policy: &McpToolPolicySet,
) -> bool {
    needs_capability_response_filtering(method, server)
        || (method == "tools/list" && !tool_policy.is_unrestricted(server.name()))
}

pub(super) enum UpstreamBody {
    Single(Bytes),
    Chunks(Vec<Bytes>),
}

impl From<Bytes> for UpstreamBody {
    fn from(bytes: Bytes) -> Self {
        Self::Single(bytes)
    }
}

pub(super) enum ForwardMode<'a> {
    Remote,
    VirtualToolCall { upstream_tool_name: &'a str },
}

fn prepare_forward_session(
    session_binding: &McpSessionBinding<'_>,
    parsed: &mut ParsedMcpRequest,
    is_remote: bool,
) -> Option<Response> {
    if !is_remote {
        parsed.session_id = None;
        return None;
    }
    if parsed.era == McpProtocolEra::Legacy
        && parsed.method == "notifications/initialized"
        && parsed.session_id.as_deref() == Some(PENDING_AUTH_SESSION_ID)
    {
        return Some(accepted_response(parsed.protocol_version, None));
    }
    if !session_binding.unwrap_request_session(parsed) {
        return Some(invalid_session_response(
            parsed.id.as_ref(),
            parsed.protocol_version,
        ));
    }
    None
}

/// Sends the request to a remote server, after the edits its body needs.
async fn send_remote(
    call: &GuardrailCallContext<'_>,
    server: &McpRemoteServerTarget,
    url: Url,
    headers: HeaderMap,
    body: Bytes,
    budget: Duration,
    reservation: MemoryReservation,
) -> Result<(reqwest::Response, MemoryReservation), (StatusCode, &'static str, &'static str)> {
    let parsed = call.parsed;
    // A key that may not send task requests could never fetch a task.
    let is_task_unfetchable = parsed.method == "tools/call"
        && parsed.is_task_result_accepted
        && !call.resolved.tool_policy().is_unrestricted(server.name());
    let (body, reservation) = if is_task_unfetchable {
        call.inference
            .run_cpu(
                CpuJob::ParseRequest,
                CpuClass::Standard,
                body.len(),
                move || {
                    let body = strip_tasks_extension(&body)
                        .map_or_else(|| body.into(), UpstreamBody::Chunks);
                    (body, reservation)
                },
            )
            .await
            .map_err(|_| {
                (
                    StatusCode::SERVICE_UNAVAILABLE,
                    "capacity",
                    "Gateway is at capacity",
                )
            })?
    } else {
        let body = parsed
            .rewrite_initialize_version(&body)
            .map_or_else(|| body.into(), UpstreamBody::Chunks);
        (body, reservation)
    };
    let method = reqwest::Method::POST;
    send_upstream(call.inference, method, url, headers, Some(body), budget)
        .await
        .map(|response| (response, reservation))
}

#[expect(
    clippy::too_many_arguments,
    reason = "forwards a validated MCP request (remote or virtual tool call) with telemetry and reservation"
)]
pub(super) async fn forward_mcp_request(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    upstream_server: &McpRemoteServerTarget,
    mut parsed: ParsedMcpRequest,
    forward_body: Bytes,
    mode: ForwardMode<'_>,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    let session_binding = McpSessionBinding::new(inference.mcp_session_key(), resolved);
    let is_remote = matches!(mode, ForwardMode::Remote);
    if let Some(early) = prepare_forward_session(&session_binding, &mut parsed, is_remote) {
        return early;
    }

    let upstream_url = match validate_upstream_url(inference, upstream_server.url()) {
        Ok(url) => url,
        Err((code, message)) => {
            return mcp_http_error(StatusCode::BAD_GATEWAY, code, message, correlation);
        }
    };

    let mut telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, &mut parsed, correlation);
    parsed.trace_headers.clear();
    let execution_limits = inference.mcp_execution_limits();

    let call = GuardrailCallContext {
        inference,
        incoming_headers,
        resolved,
        parsed: &parsed,
        correlation,
    };
    let CheckedRequest {
        body: forward_body,
        headers: checked_headers,
        reservations: _request_guardrail_reservations,
    } = match call
        .check_request(forward_body, &mut telemetry_session)
        .await
    {
        Ok(checked) => checked,
        Err(rejected) => return finish_with_error(telemetry_session, rejected.0, rejected.1),
    };

    let send_started = Instant::now();
    let send_result = match mode {
        ForwardMode::Remote => {
            let headers = build_upstream_headers(
                &checked_headers,
                &parsed,
                upstream_server,
                inference.hop_token(),
            );
            let budget = remaining_budget(telemetry_session.started(), execution_limits);
            send_remote(
                &call,
                upstream_server,
                upstream_url,
                headers,
                forward_body,
                budget,
                reservation,
            )
            .await
            .map(|(resp, reservation)| (resp, NegotiatedSource::for_era(parsed.era), reservation))
        }
        ForwardMode::VirtualToolCall { upstream_tool_name } => {
            let target = EphemeralLegacyTarget {
                inference,
                incoming_headers: &checked_headers,
                server: upstream_server,
                url: &upstream_url,
                started: telemetry_session.started(),
                max_execution_time: execution_limits.max_execution_time,
            };
            target
                .send_virtual_tool_call(
                    parsed.era,
                    upstream_tool_name,
                    forward_body,
                    reservation,
                    resolved,
                )
                .await
        }
    };
    correlation
        .observation()
        .record_wait(Wait::ProviderHeaders, send_started.elapsed());

    let (upstream_response, source, reservation) = match send_result {
        Ok(result) => result,
        Err((status, code, message)) => {
            return finish_with_error(
                telemetry_session,
                mcp_http_error(status, code, message, correlation),
                message,
            );
        }
    };

    let ctx = UpstreamResponseContext {
        call,
        upstream_server,
        session_binding: &session_binding,
        execution_limits,
        source,
    };
    finish_upstream_mcp_response(ctx, upstream_response, reservation, telemetry_session).await
}

async fn finish_upstream_mcp_response(
    mut ctx: UpstreamResponseContext<'_>,
    upstream_response: reqwest::Response,
    reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
) -> Response {
    let correlation = ctx.call.correlation;
    if let Some(early) = handle_upstream_short_circuit(
        upstream_response.status(),
        upstream_response.headers(),
        ctx.upstream_server,
        ctx.call.parsed,
        ctx.session_binding,
        correlation,
    ) {
        close_legacy_session(&mut ctx.source, correlation).await;
        telemetry_session.finish(Some(early.status), early.level, early.error_message, None);
        return early.response;
    }

    let is_success = upstream_response.status().is_success();
    let is_sse = is_sse_content_type(upstream_response.headers());
    if is_sse
        && (!is_success
            || !needs_response_filtering(
                &ctx.call.parsed.method,
                ctx.upstream_server,
                ctx.call.resolved.tool_policy(),
            ))
    {
        crate::providers::record_provider_status(
            correlation.observation(),
            upstream_response.status(),
        );
        let config = SseRelayConfig {
            expected_id: ctx.call.parsed.id.clone(),
            protocol_version: is_success
                .then_some(ctx.call.parsed.protocol_version)
                .flatten(),
            session_id: ctx.session_binding.wrap_for_post(
                upstream_response.headers(),
                ctx.call.parsed,
                is_success,
            ),
            max_execution_time: ctx.execution_limits.max_execution_time,
            stall_timeout: ctx.execution_limits.stall_timeout,
            source: ctx.source,
        };
        if let Some(fields) = response_fields(
            &ctx.call.parsed.method,
            upstream_response.status(),
            ctx.call.resolved,
        ) {
            return ctx.call.relay_guarded_sse(
                fields,
                upstream_response,
                reservation,
                telemetry_session,
                config,
            );
        }
        return relay_sse_response(
            ctx.call.inference,
            upstream_response.status(),
            upstream_sse_chunks(upstream_response),
            reservation,
            telemetry_session,
            config,
        );
    }

    let response = handle_buffered_upstream_response(
        &ctx,
        upstream_response,
        is_sse,
        reservation,
        telemetry_session,
    )
    .await;
    close_legacy_session(&mut ctx.source, correlation).await;
    response
}

async fn close_legacy_session(source: &mut NegotiatedSource, correlation: &RequestCorrelation) {
    if source.session_id().is_some() {
        let started = Instant::now();
        source.close_session().await;
        correlation
            .observation()
            .record_wait(Wait::ProviderHeaders, started.elapsed());
    }
}

fn handle_upstream_short_circuit(
    status: StatusCode,
    upstream_headers: &HeaderMap,
    server: &McpRemoteServerTarget,
    req_info: &ParsedMcpRequest,
    session_binding: &McpSessionBinding<'_>,
    correlation: &RequestCorrelation,
) -> Option<EarlyResponse> {
    if let Some(early) = check_redirect_or_auth_rejection(
        status,
        &UpstreamRejectCheck {
            server,
            request_id: req_info.id.as_ref().unwrap_or(&Value::Null),
            method: &req_info.method,
            era: req_info.era,
            protocol_version: req_info.protocol_version,
            is_notification: req_info.is_notification(),
        },
        correlation,
    ) {
        return Some(early);
    }
    if req_info.is_notification() && status == StatusCode::ACCEPTED {
        let session_id = session_binding.wrap_for_post(upstream_headers, req_info, true);
        return Some(EarlyResponse {
            status: StatusCode::ACCEPTED.as_u16(),
            level: McpObservationLevel::Default,
            error_message: None,
            response: accepted_response(req_info.protocol_version, session_id),
        });
    }
    None
}

pub(super) fn check_redirect_or_auth_rejection(
    status: StatusCode,
    check: &UpstreamRejectCheck<'_>,
    correlation: &RequestCorrelation,
) -> Option<EarlyResponse> {
    if status.is_redirection() {
        let message = "Configured MCP server URL returned a redirect; configure the final URL";
        return Some(EarlyResponse {
            status: status.as_u16(),
            level: McpObservationLevel::Error,
            error_message: Some(message.to_owned()),
            response: mcp_http_error(
                StatusCode::BAD_GATEWAY,
                "upstream_redirect",
                message,
                correlation,
            ),
        });
    }
    if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        && check.server.auth_type() != McpAuthType::None
    {
        let (telemetry_reason, response) = if check.is_notification {
            (
                upstream_rejected_reason(status),
                accepted_response(check.protocol_version, None),
            )
        } else {
            upstream_credential_error_response(
                &UpstreamCredentialContext {
                    server: check.server,
                    request_id: check.request_id,
                    method: check.method,
                    era: check.era,
                    protocol_version: check.protocol_version,
                    reason: CredentialErrorReason::UpstreamRejected(status),
                },
                correlation,
            )
        };
        return Some(EarlyResponse {
            status: status.as_u16(),
            level: McpObservationLevel::Error,
            error_message: Some(telemetry_reason.to_owned()),
            response,
        });
    }
    None
}

pub(super) fn validate_upstream_url(
    inference: &InferenceService,
    raw_url: &str,
) -> Result<Url, (&'static str, &'static str)> {
    let url = Url::parse(raw_url).map_err(|_| {
        (
            "invalid_upstream_url",
            "Configured MCP server URL is invalid",
        )
    })?;
    inference
        .mcp_outbound_policy()
        .check_url(&url)
        .map_err(|_| {
            (
                "blocked_upstream_url",
                "Configured MCP server destination is not allowed",
            )
        })?;
    Ok(url)
}

pub(super) async fn send_upstream(
    inference: &InferenceService,
    method: reqwest::Method,
    upstream_url: Url,
    upstream_headers: HeaderMap,
    body: Option<UpstreamBody>,
    timeout: Duration,
) -> Result<reqwest::Response, (StatusCode, &'static str, &'static str)> {
    let mut upstream_request = inference
        .mcp_client()
        .request(method, upstream_url)
        .with_extension(DisableOtelPropagation)
        .headers(upstream_headers);
    if let Some(body) = body {
        upstream_request = match body {
            UpstreamBody::Single(bytes) => upstream_request.body(bytes),
            UpstreamBody::Chunks(chunks) => {
                let len: usize = chunks.iter().map(Bytes::len).sum();
                let stream = futures_util::stream::iter(
                    chunks.into_iter().map(Ok::<_, std::convert::Infallible>),
                );
                upstream_request
                    .header(header::CONTENT_LENGTH, len)
                    .body(reqwest::Body::wrap_stream(stream))
            }
        };
    }
    match tokio::time::timeout(timeout, upstream_request.send()).await {
        Ok(Ok(response)) => Ok(response),
        Ok(Err(error)) if error.is_timeout() => Err((
            StatusCode::GATEWAY_TIMEOUT,
            "upstream_timeout",
            "Upstream MCP server timed out",
        )),
        Ok(Err(_)) => Err((
            StatusCode::BAD_GATEWAY,
            "upstream_transport_error",
            "Upstream MCP server request failed",
        )),
        Err(_) => Err((
            StatusCode::GATEWAY_TIMEOUT,
            "upstream_timeout",
            "Upstream MCP server timed out",
        )),
    }
}

async fn run_buffered_response_processing(
    ctx: &UpstreamResponseContext<'_>,
    body_bytes: Vec<u8>,
    options: BufferedResponseOptions,
    reservation: MemoryReservation,
) -> Result<(ProcessedUpstreamBody, bool, MemoryReservation), ResolutionError> {
    let body_len = body_bytes.len();
    let method_owned = ctx.call.parsed.method.clone();
    let expected_id_owned = ctx.call.parsed.id.clone();
    let server_owned = ctx.upstream_server.clone();
    let policy_owned = ctx.call.resolved.tool_policy().clone();
    ctx.call
        .inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            body_len,
            move || {
                let protocol_mismatch = options.mismatch_check_era.is_some_and(|used_era| {
                    is_genuine_protocol_mismatch(used_era, options.upstream_status, &body_bytes)
                });
                let processed = process_buffered_response(
                    body_bytes,
                    &method_owned,
                    expected_id_owned.as_ref(),
                    &server_owned,
                    &policy_owned,
                    options,
                );
                (processed, protocol_mismatch, reservation)
            },
        )
        .await
}

fn buffered_payload_mode(is_success: bool, expected_id: Option<&Value>) -> BufferedPayloadMode<'_> {
    if is_success {
        BufferedPayloadMode::Required {
            expected_id,
            max_bytes: MAX_MCP_RESPONSE_BYTES,
        }
    } else {
        BufferedPayloadMode::OptionalError {
            max_bytes: MAX_MCP_RESPONSE_BYTES,
        }
    }
}

async fn handle_buffered_upstream_response(
    ctx: &UpstreamResponseContext<'_>,
    upstream_response: reqwest::Response,
    is_sse: bool,
    mut reservation: MemoryReservation,
    mut telemetry_session: McpTelemetrySession,
) -> Response {
    let correlation = ctx.call.correlation;
    let upstream_status = upstream_response.status();
    let is_success = upstream_status.is_success();
    let mut forwarded_headers = ForwardedResponseHeaders::from_upstream(
        upstream_response.headers(),
        is_success
            .then_some(ctx.call.parsed.protocol_version)
            .flatten(),
        ctx.session_binding
            .wrap_for_post(upstream_response.headers(), ctx.call.parsed, is_success),
    );
    if is_sse {
        forwarded_headers.content_type = Some(HeaderValue::from_static("application/json"));
    }
    let payload_mode = buffered_payload_mode(is_success, ctx.call.parsed.id.as_ref());
    let (body_bytes, _response_guardrail_reservations) = match read_and_guard_buffered_body(
        ctx,
        upstream_response,
        is_sse,
        payload_mode,
        forwarded_headers.session_id.clone(),
        &mut reservation,
        &mut telemetry_session,
    )
    .await
    {
        Ok(result) => result,
        Err(rejected) => return finish_with_error(telemetry_session, rejected.0, rejected.1),
    };

    let translate_result = is_success && ctx.source.is_translation_required();
    if let Err(error) =
        reserve_modernize_headroom(translate_result, body_bytes.len(), &mut reservation)
    {
        return finish_resolution_error(
            error,
            telemetry_session,
            "Gateway is at capacity",
            correlation,
        );
    }
    let options = BufferedResponseOptions {
        upstream_status,
        telemetry: TelemetryCapture::from_session(&telemetry_session),
        translate_result,
        mismatch_check_era: ctx.source.cache.as_ref().map(|_| ctx.source.era),
    };
    let (processed, protocol_mismatch, reservation) =
        match run_buffered_response_processing(ctx, body_bytes, options, reservation).await {
            Ok(result) => result,
            Err(error) => {
                return finish_resolution_error(
                    error,
                    telemetry_session,
                    "Failed to process upstream MCP response",
                    correlation,
                );
            }
        };
    if protocol_mismatch && let Some(cache) = &ctx.source.cache {
        cache.invalidate().await;
    }

    // Always grant at least `stall_timeout` to deliver an already-complete buffered body.
    let budget = DeliveryBudget {
        deadline: delivery_deadline(telemetry_session.started(), ctx.execution_limits),
        stall_timeout: ctx.execution_limits.stall_timeout,
    };

    if ctx.call.parsed.method == "initialize" && !processed.is_accepted_initialize_result() {
        forwarded_headers.session_id = None;
    }

    finalize_buffered_response(
        processed,
        upstream_status,
        forwarded_headers,
        telemetry_session,
        correlation,
        budget,
        reservation,
    )
}

async fn read_and_guard_buffered_body(
    ctx: &UpstreamResponseContext<'_>,
    upstream_response: reqwest::Response,
    is_sse: bool,
    payload_mode: BufferedPayloadMode<'_>,
    session_id: Option<HeaderValue>,
    reservation: &mut MemoryReservation,
    telemetry_session: &mut McpTelemetrySession,
) -> Result<(Vec<u8>, Vec<MemoryReservation>), Box<(Response, String)>> {
    let correlation = ctx.call.correlation;
    let guarded_fields = response_fields(
        &ctx.call.parsed.method,
        upstream_response.status(),
        ctx.call.resolved,
    );
    let timeout = remaining_budget(telemetry_session.started(), ctx.execution_limits);
    let read_started = Instant::now();
    let read_result = read_buffered_payload(
        ctx.call.inference,
        upstream_response,
        is_sse,
        payload_mode,
        timeout,
        reservation,
    )
    .await;
    correlation
        .observation()
        .record_wait(Wait::ProviderHeaders, read_started.elapsed());

    let body_bytes = match read_result {
        Ok(bytes) => bytes,
        Err((status, code, message)) => {
            return Err(Box::new((
                mcp_http_error(status, code, message, correlation),
                message.to_owned(),
            )));
        }
    };
    if let Some(fields) = guarded_fields {
        ctx.call
            .check_buffered_response(fields, body_bytes, session_id, telemetry_session)
            .await
    } else {
        Ok((body_bytes, Vec::new()))
    }
}

fn finalize_buffered_response(
    processed: ProcessedUpstreamBody,
    upstream_status: StatusCode,
    mut forwarded_headers: ForwardedResponseHeaders,
    telemetry_session: McpTelemetrySession,
    correlation: &RequestCorrelation,
    budget: DeliveryBudget,
    reservation: MemoryReservation,
) -> Response {
    let http_is_error = upstream_status.is_client_error() || upstream_status.is_server_error();
    match processed {
        ProcessedUpstreamBody::Json {
            bytes,
            rpc_is_error,
            rpc_error_message,
            output,
            ..
        } => {
            let error_message = rpc_error_message.or_else(|| {
                http_is_error.then(|| format!("Upstream MCP HTTP {}", upstream_status.as_u16()))
            });
            let level = if http_is_error || rpc_is_error {
                McpObservationLevel::Error
            } else {
                McpObservationLevel::Default
            };
            telemetry_session.finish(Some(upstream_status.as_u16()), level, error_message, output);
            crate::providers::record_provider_status(correlation.observation(), upstream_status);
            forwarded_headers.content_type = Some(HeaderValue::from_static("application/json"));
            buffered_mcp_response(
                upstream_status,
                bytes,
                forwarded_headers,
                budget.deadline,
                budget.stall_timeout,
                reservation,
            )
        }
        ProcessedUpstreamBody::UnparseableFiltered => {
            let message = "Upstream MCP response could not be parsed for policy filtering";
            telemetry_session.finish(
                Some(StatusCode::BAD_GATEWAY.as_u16()),
                McpObservationLevel::Error,
                Some(message.to_owned()),
                None,
            );
            mcp_http_error(
                StatusCode::BAD_GATEWAY,
                "invalid_upstream_response",
                message,
                correlation,
            )
        }
        ProcessedUpstreamBody::Raw {
            bytes,
            error_message,
        } => {
            let level = if http_is_error || error_message.is_some() {
                McpObservationLevel::Error
            } else {
                McpObservationLevel::Default
            };
            telemetry_session.finish(
                Some(upstream_status.as_u16()),
                level,
                error_message.or_else(|| {
                    http_is_error.then(|| format!("Upstream MCP HTTP {}", upstream_status.as_u16()))
                }),
                None,
            );
            crate::providers::record_provider_status(correlation.observation(), upstream_status);
            buffered_mcp_response(
                upstream_status,
                bytes,
                forwarded_headers,
                budget.deadline,
                budget.stall_timeout,
                reservation,
            )
        }
    }
}

fn process_buffered_response(
    body_bytes: Vec<u8>,
    method: &str,
    expected_id: Option<&Value>,
    server: &McpRemoteServerTarget,
    tool_policy: &McpToolPolicySet,
    options: BufferedResponseOptions,
) -> ProcessedUpstreamBody {
    let filter_required = options.upstream_status.is_success()
        && needs_response_filtering(method, server, tool_policy);
    let needs_telemetry = !matches!(options.telemetry, TelemetryCapture::Disabled);
    // Translation works on raw bytes. Only filtering and telemetry need a JSON tree.
    let mut parsed = if (filter_required || needs_telemetry) && !body_bytes.is_empty() {
        serde_json::from_slice::<Value>(&body_bytes).ok()
    } else {
        None
    };
    let mut output_bytes = body_bytes;
    if filter_required {
        let Some(value) = parsed.as_mut() else {
            return ProcessedUpstreamBody::UnparseableFiltered;
        };
        let modified = if method == "tools/list" {
            filter_tools_list_in_place(value, server.name(), tool_policy)
        } else {
            match filter_upstream_json_response(value, method, server) {
                FilterOutcome::Invalid => return ProcessedUpstreamBody::UnparseableFiltered,
                FilterOutcome::Modified => true,
                FilterOutcome::Unchanged => false,
            }
        };
        if modified {
            let Ok(bytes) = serde_json::to_vec(value) else {
                return ProcessedUpstreamBody::UnparseableFiltered;
            };
            output_bytes = bytes;
        }
    }
    if options.translate_result
        && let Some(translated) = insert_modern_result_type(&output_bytes)
    {
        output_bytes = translated;
    }
    let requires_answer =
        needs_telemetry && options.upstream_status.is_success() && expected_id.is_some();
    let Some(mut json_value) = parsed else {
        let error_message = if requires_answer {
            // HTTP clients ignore a leading BOM when they decode a JSON body.
            let payload = output_bytes
                .strip_prefix(&UTF8_BOM)
                .unwrap_or(&output_bytes);
            probe_response_outcome(payload, expected_id).map_or_else(
                || Some(INVALID_ANSWER_MESSAGE.to_owned()),
                |(_, error_message, _)| error_message,
            )
        } else {
            None
        };
        return ProcessedUpstreamBody::Raw {
            bytes: output_bytes,
            error_message,
        };
    };
    let initialize_accepted = method == "initialize"
        && jsonrpc_has_result(&json_value)
        && !jsonrpc_has_error(&json_value)
        && expected_id.is_none_or(|id| json_value.get("id") == Some(id));
    let (rpc_is_error, rpc_error_message, output) = if needs_telemetry {
        let include_content = matches!(options.telemetry, TelemetryCapture::FullContent);
        let (is_error, error_message, output) =
            extract_response_outcome(&mut json_value, expected_id, include_content).unwrap_or_else(
                || {
                    let message = requires_answer.then(|| INVALID_ANSWER_MESSAGE.to_owned());
                    (requires_answer, message, None)
                },
            );
        let bounded_output = (output_bytes.len() <= crate::capture::MAX_OUTPUT_CAPTURE_BYTES)
            .then_some(output)
            .flatten();
        (is_error, error_message, bounded_output)
    } else {
        (jsonrpc_has_error(&json_value), None, None)
    };
    ProcessedUpstreamBody::Json {
        bytes: output_bytes,
        rpc_is_error,
        rpc_error_message,
        output,
        initialize_accepted,
    }
}

pub(super) fn apply_common_upstream_headers(
    headers: &mut HeaderMap,
    incoming: &HeaderMap,
    protocol_version: Option<&'static str>,
    session_id: Option<&str>,
    forward_mcp_params: bool,
    server: &McpRemoteServerTarget,
    own_hop_token: &str,
) {
    headers.insert(
        HeaderName::from_static(crate::http::GATEWAY_HOP_HEADER),
        crate::http::next_gateway_hop_header(incoming, own_hop_token),
    );
    if let Some(version) = protocol_version {
        headers.insert(
            HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
            HeaderValue::from_static(version),
        );
    }
    if let Some(session_id) = session_id
        && let Ok(session_value) = HeaderValue::from_str(session_id)
    {
        headers.insert(
            HeaderName::from_static(MCP_SESSION_ID_HEADER),
            session_value,
        );
    }
    for (name, value) in incoming {
        let lower = name.as_str();
        if (forward_mcp_params && lower.starts_with(MCP_PARAM_HEADER_PREFIX))
            || FORWARDED_TRACE_HEADERS.contains(&lower)
        {
            headers.append(name.clone(), value.clone());
        }
    }
    if let Some(auth_header) = server.auth_header()
        && let Some((name, value)) = auth_header.to_header_pair()
    {
        headers.insert(name, value);
    }
}

pub(super) struct McpPostHeaders<'a> {
    pub(super) era: McpProtocolEra,
    pub(super) protocol_version: Option<&'static str>,
    pub(super) method: Option<&'a str>,
    pub(super) target_name: Option<&'a str>,
    pub(super) session_id: Option<&'a str>,
    pub(super) forward_mcp_params: bool,
    pub(super) inherit_accept: bool,
}

pub(super) fn build_mcp_post_headers(
    incoming: &HeaderMap,
    opts: &McpPostHeaders<'_>,
    server: &McpRemoteServerTarget,
    own_hop_token: &str,
) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    let accept = opts
        .inherit_accept
        .then(|| incoming.get(header::ACCEPT).cloned())
        .flatten()
        .unwrap_or_else(|| HeaderValue::from_static("application/json, text/event-stream"));
    headers.insert(header::ACCEPT, accept);
    let is_modern = opts.era == McpProtocolEra::Modern;
    if is_modern {
        if let Some(method) = opts.method
            && let Ok(method_value) = HeaderValue::from_str(method)
        {
            headers.insert(HeaderName::from_static(MCP_METHOD_HEADER), method_value);
        }
        if let Some(target_name) = opts.target_name
            && let Ok(name_value) = HeaderValue::from_str(target_name)
        {
            headers.insert(HeaderName::from_static(MCP_NAME_HEADER), name_value);
        }
    }
    apply_common_upstream_headers(
        &mut headers,
        incoming,
        opts.protocol_version,
        (!is_modern).then_some(opts.session_id).flatten(),
        opts.forward_mcp_params,
        server,
        own_hop_token,
    );
    headers
}

fn build_upstream_headers(
    incoming: &HeaderMap,
    parsed: &ParsedMcpRequest,
    server: &McpRemoteServerTarget,
    own_hop_token: &str,
) -> HeaderMap {
    build_mcp_post_headers(
        incoming,
        &McpPostHeaders {
            era: parsed.era,
            protocol_version: parsed.protocol_version,
            method: Some(&parsed.method),
            target_name: parsed.target_name.as_deref(),
            session_id: parsed.session_id.as_deref(),
            forward_mcp_params: parsed.era == McpProtocolEra::Modern,
            inherit_accept: true,
        },
        server,
        own_hop_token,
    )
}

fn reserve_buffer_capacity(
    buffer: &mut Vec<u8>,
    total: usize,
    capacity_limit: usize,
    reservation: &mut MemoryReservation,
    reserved_capacity: &mut usize,
) -> Result<(), ResolutionError> {
    if total <= buffer.capacity() {
        return Ok(());
    }
    let capacity = buffer
        .capacity()
        .saturating_mul(2)
        .clamp(total, capacity_limit.max(total));
    if let Some(additional) = capacity.checked_sub(*reserved_capacity)
        && additional > 0
    {
        reservation.try_reserve_additional(additional, "mcp_response")?;
        *reserved_capacity = capacity;
    }
    buffer.reserve_exact(capacity - buffer.len());
    Ok(())
}

pub(super) async fn read_bounded_upstream_body(
    response: reqwest::Response,
    timeout: Duration,
    reservation: &mut MemoryReservation,
) -> Result<Vec<u8>, UpstreamReadError> {
    read_bounded_upstream_body_with_limit(response, timeout, MAX_MCP_RESPONSE_BYTES, reservation)
        .await
}

async fn read_bounded_upstream_body_with_limit(
    mut response: reqwest::Response,
    timeout: Duration,
    max_bytes: usize,
    reservation: &mut MemoryReservation,
) -> Result<Vec<u8>, UpstreamReadError> {
    tokio::time::timeout(timeout, async {
        let declared = response
            .content_length()
            .and_then(|len| usize::try_from(len).ok());
        if declared.is_some_and(|len| len > max_bytes) {
            return Err(UpstreamReadError::Transport);
        }
        let capacity_limit = declared.unwrap_or(max_bytes);
        let mut bytes = Vec::new();
        let mut reserved_capacity = 0usize;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| UpstreamReadError::Transport)?
        {
            if chunk.len() > max_bytes.saturating_sub(bytes.len()) {
                return Err(UpstreamReadError::Transport);
            }
            let total = bytes.len() + chunk.len();
            reserve_buffer_capacity(
                &mut bytes,
                total,
                capacity_limit,
                reservation,
                &mut reserved_capacity,
            )
            .map_err(|_| UpstreamReadError::Capacity)?;
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    })
    .await
    .map_err(|_| UpstreamReadError::Timeout)?
}

pub(super) enum BufferedPayloadMode<'a> {
    /// Requires a JSON-RPC response event when the upstream answers with SSE.
    Required {
        expected_id: Option<&'a Value>,
        max_bytes: usize,
    },
    /// Treats a completed SSE error stream with no JSON-RPC event as an empty
    /// body while still propagating transport, timeout, and capacity failures.
    OptionalError { max_bytes: usize },
}

pub(super) async fn read_buffered_payload(
    inference: &InferenceService,
    upstream_response: reqwest::Response,
    is_sse: bool,
    mode: BufferedPayloadMode<'_>,
    timeout: Duration,
    reservation: &mut MemoryReservation,
) -> Result<Vec<u8>, (StatusCode, &'static str, &'static str)> {
    let (expected_id, allow_empty_sse, max_bytes) = match mode {
        BufferedPayloadMode::Required {
            expected_id,
            max_bytes,
        } => (expected_id, false, max_bytes),
        BufferedPayloadMode::OptionalError { max_bytes } => (None, true, max_bytes),
    };
    if !is_sse {
        return read_bounded_upstream_body_with_limit(
            upstream_response,
            timeout,
            max_bytes,
            reservation,
        )
        .await
        .map_err(UpstreamReadError::details);
    }
    match read_bounded_sse_json_rpc_payload(
        inference,
        upstream_response,
        expected_id,
        timeout,
        max_bytes,
        reservation,
    )
    .await
    {
        Ok(Some(bytes)) => Ok(bytes),
        Ok(None) if allow_empty_sse => Ok(Vec::new()),
        Ok(None) => Err((
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP response could not be parsed for policy filtering",
        )),
        Err(error) => Err(error.details()),
    }
}

/// Streams an upstream `text/event-stream` response through `SseDecoder` and stops
/// as soon as the JSON-RPC response event (`result` or `error`) arrives, so upstreams
/// that keep the SSE stream open (e.g. with keepalive comments) do not stall until timeout.
async fn read_bounded_sse_json_rpc_payload(
    inference: &InferenceService,
    mut response: reqwest::Response,
    expected_id: Option<&Value>,
    timeout: Duration,
    max_bytes: usize,
    reservation: &mut MemoryReservation,
) -> Result<Option<Vec<u8>>, UpstreamReadError> {
    tokio::time::timeout(timeout, async {
        let mut decoder = SseDecoder::default();
        let mut total_read = 0usize;
        let mut reserved_bytes = 0usize;
        let mut pending_events = Vec::new();
        let event_limit = max_bytes.saturating_add(1);

        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| UpstreamReadError::Transport)?
        {
            if chunk.len() > max_bytes.saturating_sub(total_read) {
                return Err(UpstreamReadError::Transport);
            }
            total_read += chunk.len();
            if let Some(additional) = total_read.checked_sub(reserved_bytes)
                && additional > 0
            {
                reservation
                    .try_reserve_additional(additional, "mcp_response")
                    .map_err(|_| UpstreamReadError::Capacity)?;
                reserved_bytes = total_read;
            }
            decoder.push(&chunk, event_limit, |payload| {
                if !payload.trim_ascii().is_empty() {
                    pending_events.push(payload.to_vec());
                }
            });
            if decoder.incomplete {
                return Err(UpstreamReadError::Transport);
            }
            if let Some(found) = find_json_rpc_response_event(
                inference,
                &mut pending_events,
                expected_id,
                reservation,
            )
            .await?
            {
                return Ok(Some(found));
            }
        }

        decoder.push(b"\n\n", event_limit, |payload| {
            if !payload.trim_ascii().is_empty() {
                pending_events.push(payload.to_vec());
            }
        });
        if decoder.incomplete {
            return Err(UpstreamReadError::Transport);
        }
        find_json_rpc_response_event(inference, &mut pending_events, expected_id, reservation).await
    })
    .await
    .map_err(|_| UpstreamReadError::Timeout)?
}

async fn find_json_rpc_response_event(
    inference: &InferenceService,
    pending_events: &mut Vec<Vec<u8>>,
    expected_id: Option<&Value>,
    reservation: &mut MemoryReservation,
) -> Result<Option<Vec<u8>>, UpstreamReadError> {
    for payload in pending_events.drain(..) {
        let len = payload.len();
        let expected_id_owned = expected_id.cloned();
        let guard = reservation.split_off(len);
        let (matched, payload, guard) = inference
            .run_cpu(CpuJob::ParseRequest, CpuClass::Standard, len, move || {
                let matched = is_json_rpc_response_payload(&payload, expected_id_owned.as_ref());
                (matched, payload, guard)
            })
            .await
            .map_err(|_| UpstreamReadError::Capacity)?;
        if let Some(guard) = guard {
            reservation.absorb(guard);
        }
        if matched {
            return Ok(Some(payload));
        }
    }
    Ok(None)
}

pub(super) fn is_sse_content_type(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|raw| raw.split(';').next())
        .is_some_and(|media| media.trim().eq_ignore_ascii_case("text/event-stream"))
}
