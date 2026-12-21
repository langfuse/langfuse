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
    capture::sse::SseDecoder,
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
    guardrails::{
        check_buffered_response_guardrails, check_request_guardrails,
        handle_oversized_buffered_response_guardrails, has_active_response_guardrails,
        relay_guarded_sse_response,
    },
    legacy_session::{EphemeralLegacyTarget, McpSessionBinding, invalid_session_response},
    policy::{McpToolPolicySet, filter_tools_list_in_place},
    protocol::{
        CapabilityDecision, FilterOutcome, MCP_METHOD_HEADER, MCP_NAME_HEADER,
        MCP_PARAM_HEADER_PREFIX, MCP_PROTOCOL_VERSION_HEADER, MCP_SESSION_ID_HEADER,
        McpProtocolEra, ParsedMcpRequest, check_request_capabilities, extract_response_outcome,
        filter_upstream_json_response, is_json_rpc_response_payload, jsonrpc_has_error,
        jsonrpc_has_result, needs_capability_response_filtering, parse_mcp_request,
        validate_http_headers,
    },
    sse::{SseRelayConfig, relay_sse_response},
    telemetry::McpTelemetrySession,
};

pub(super) const MAX_MCP_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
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
    Raw(Vec<u8>),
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

struct BufferedResponseContext<'a> {
    incoming_headers: &'a HeaderMap,
    resolved: &'a McpResolvedContext,
    server: &'a McpRemoteServerTarget,
    tool_policy: &'a McpToolPolicySet,
    req_info: &'a ParsedMcpRequest,
    session_binding: &'a McpSessionBinding<'a>,
    execution_limits: crate::config::ExecutionLimits,
    is_sse: bool,
}

struct UpstreamResponseContext<'a> {
    inference: &'a InferenceService,
    incoming_headers: &'a HeaderMap,
    resolved: &'a McpResolvedContext,
    upstream_server: &'a McpRemoteServerTarget,
    parsed: &'a ParsedMcpRequest,
    session_binding: &'a McpSessionBinding<'a>,
    execution_limits: crate::config::ExecutionLimits,
}

#[derive(Clone, Copy)]
struct BufferedResponseOptions {
    is_success_status: bool,
    needs_telemetry: bool,
    include_content: bool,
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
                request_bytes,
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

    if remote.credential_status() != McpCredentialStatus::Ready {
        return missing_credential_response(inference, resolved, remote, &mut parsed, correlation);
    }

    forward_mcp_request(
        inference,
        incoming_headers,
        resolved,
        remote,
        parsed,
        UpstreamBody::Single(forward_body),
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

#[derive(Clone)]
pub(super) enum UpstreamBody {
    Single(Bytes),
    Spliced([Bytes; 3]),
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
    forward_body: UpstreamBody,
    mode: ForwardMode<'_>,
    mut reservation: MemoryReservation,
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

    let (forward_body, _request_guardrail_reservations) = match check_request_guardrails(
        inference,
        incoming_headers,
        resolved,
        &parsed,
        forward_body,
        &mut telemetry_session,
        correlation,
    )
    .await
    {
        Ok(result) => result,
        Err(rejected) => {
            let (response, error_message) = *rejected;
            telemetry_session.finish(
                Some(response.status().as_u16()),
                McpObservationLevel::Error,
                Some(error_message),
                None,
            );
            return response;
        }
    };

    let send_result = send_upstream_mcp_request(
        inference,
        incoming_headers,
        upstream_server,
        &upstream_url,
        &parsed,
        forward_body,
        mode,
        telemetry_session.started(),
        remaining_budget(telemetry_session.started(), execution_limits),
        &mut reservation,
    )
    .await;

    let (upstream_response, legacy_session) = match send_result {
        Ok(result) => result,
        Err((status, code, message)) => {
            telemetry_session.finish(
                Some(status.as_u16()),
                McpObservationLevel::Error,
                Some(message.to_owned()),
                None,
            );
            return mcp_http_error(status, code, message, correlation);
        }
    };

    let ctx = UpstreamResponseContext {
        inference,
        incoming_headers,
        resolved,
        upstream_server,
        parsed: &parsed,
        session_binding: &session_binding,
        execution_limits,
    };
    finish_upstream_mcp_response(
        &ctx,
        upstream_response,
        legacy_session,
        reservation,
        telemetry_session,
        correlation,
    )
    .await
}

#[expect(
    clippy::too_many_arguments,
    reason = "forwards either a direct remote POST or virtual tool call with fallback"
)]
async fn send_upstream_mcp_request(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    upstream_server: &McpRemoteServerTarget,
    upstream_url: &Url,
    parsed: &ParsedMcpRequest,
    forward_body: UpstreamBody,
    mode: ForwardMode<'_>,
    started: Instant,
    max_execution_time: Duration,
    reservation: &mut MemoryReservation,
) -> Result<
    (
        reqwest::Response,
        Option<super::legacy_session::LegacySessionGuard>,
    ),
    (StatusCode, &'static str, &'static str),
> {
    match mode {
        ForwardMode::Remote => {
            let headers = build_upstream_headers(
                incoming_headers,
                parsed,
                upstream_server,
                inference.hop_token(),
            );
            send_upstream(
                inference,
                reqwest::Method::POST,
                upstream_url.clone(),
                headers,
                Some(forward_body),
                max_execution_time,
            )
            .await
            .map(|resp| (resp, None))
        }
        ForwardMode::VirtualToolCall { upstream_tool_name } => {
            let target = EphemeralLegacyTarget {
                inference,
                incoming_headers,
                server: upstream_server,
                url: upstream_url,
                started,
                max_execution_time,
            };
            target
                .send_tool_call_with_fallback(
                    parsed.era,
                    upstream_tool_name,
                    forward_body,
                    reservation,
                )
                .await
        }
    }
}

async fn finish_upstream_mcp_response(
    ctx: &UpstreamResponseContext<'_>,
    upstream_response: reqwest::Response,
    legacy_session: Option<super::legacy_session::LegacySessionGuard>,
    reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    correlation: &mut RequestCorrelation,
) -> Response {
    if let Some(early) = handle_upstream_short_circuit(
        upstream_response.status(),
        upstream_response.headers(),
        ctx.upstream_server,
        ctx.parsed,
        ctx.session_binding,
        correlation,
    ) {
        if let Some(guard) = legacy_session {
            guard.close().await;
        }
        telemetry_session.finish(Some(early.status), early.level, early.error_message, None);
        return early.response;
    }

    let is_sse = is_sse_content_type(upstream_response.headers());
    if is_sse
        && (!upstream_response.status().is_success()
            || !needs_response_filtering(
                &ctx.parsed.method,
                ctx.upstream_server,
                ctx.resolved.tool_policy(),
            ))
    {
        let on_finish =
            legacy_session.map(super::legacy_session::LegacySessionGuard::into_callback);
        let config = build_sse_relay_config(
            &upstream_response,
            ctx.parsed,
            ctx.session_binding,
            ctx.execution_limits,
            on_finish,
        );
        if has_active_response_guardrails(
            &ctx.parsed.method,
            upstream_response.status(),
            ctx.resolved,
        ) {
            return relay_guarded_sse_response(
                ctx.inference,
                ctx.incoming_headers,
                ctx.resolved,
                ctx.parsed,
                upstream_response,
                reservation,
                telemetry_session,
                config,
                correlation,
            );
        }
        return relay_sse_response(upstream_response, reservation, telemetry_session, config);
    }

    let response_ctx = BufferedResponseContext {
        incoming_headers: ctx.incoming_headers,
        resolved: ctx.resolved,
        server: ctx.upstream_server,
        tool_policy: ctx.resolved.tool_policy(),
        req_info: ctx.parsed,
        session_binding: ctx.session_binding,
        execution_limits: ctx.execution_limits,
        is_sse,
    };
    let response = handle_buffered_upstream_response(
        ctx.inference,
        upstream_response,
        response_ctx,
        reservation,
        telemetry_session,
        correlation,
    )
    .await;
    if let Some(guard) = legacy_session {
        guard.close().await;
    }
    response
}

fn build_sse_relay_config(
    upstream_response: &reqwest::Response,
    req_info: &ParsedMcpRequest,
    session_binding: &McpSessionBinding<'_>,
    execution_limits: crate::config::ExecutionLimits,
    on_finish: Option<Box<dyn FnOnce() + Send>>,
) -> SseRelayConfig {
    let is_success = upstream_response.status().is_success();
    SseRelayConfig {
        protocol_version: is_success.then_some(req_info.protocol_version).flatten(),
        session_id: session_binding.wrap_for_post(
            upstream_response.headers(),
            req_info,
            is_success,
        ),
        max_execution_time: execution_limits.max_execution_time,
        stall_timeout: execution_limits.stall_timeout,
        on_finish,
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
            UpstreamBody::Spliced(chunks) => {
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

async fn handle_buffered_upstream_response(
    inference: &InferenceService,
    upstream_response: reqwest::Response,
    ctx: BufferedResponseContext<'_>,
    mut reservation: MemoryReservation,
    mut telemetry_session: McpTelemetrySession,
    correlation: &RequestCorrelation,
) -> Response {
    let upstream_status = upstream_response.status();
    let is_success = upstream_status.is_success();
    let response_guardrails_active =
        has_active_response_guardrails(&ctx.req_info.method, upstream_status, ctx.resolved);
    let upstream_headers = response_guardrails_active.then(|| upstream_response.headers().clone());
    let mut forwarded_headers = ForwardedResponseHeaders::from_upstream(
        upstream_response.headers(),
        is_success
            .then_some(ctx.req_info.protocol_version)
            .flatten(),
        ctx.session_binding
            .wrap_for_post(upstream_response.headers(), ctx.req_info, is_success),
    );
    if ctx.is_sse {
        forwarded_headers.content_type = Some(HeaderValue::from_static("application/json"));
    }
    let (body_bytes, _response_guardrail_reservations) = match read_and_guard_buffered_body(
        inference,
        upstream_response,
        &ctx,
        upstream_headers.as_ref(),
        forwarded_headers.session_id.clone(),
        &mut reservation,
        &mut telemetry_session,
        correlation,
    )
    .await
    {
        Ok(result) => result,
        Err(rejected) => {
            let (response, error_message) = *rejected;
            telemetry_session.finish(
                Some(response.status().as_u16()),
                McpObservationLevel::Error,
                Some(error_message),
                None,
            );
            return response;
        }
    };

    let options = BufferedResponseOptions {
        is_success_status: is_success,
        needs_telemetry: telemetry_session.is_active(),
        include_content: telemetry_session.is_full_ingestion(),
    };
    let body_len = body_bytes.len();
    let method_owned = ctx.req_info.method.clone();
    let expected_id_owned = ctx.req_info.id.clone();
    let server_owned = ctx.server.clone();
    let policy_owned = ctx.tool_policy.clone();
    let (processed, reservation) = match inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            body_len,
            move || {
                let processed = process_buffered_response(
                    body_bytes,
                    &method_owned,
                    expected_id_owned.as_ref(),
                    &server_owned,
                    &policy_owned,
                    options,
                );
                (processed, reservation)
            },
        )
        .await
    {
        Ok(result) => result,
        Err(error) => {
            let response = resolution_error_response(error, correlation);
            telemetry_session.finish(
                Some(response.status().as_u16()),
                McpObservationLevel::Error,
                Some("Failed to process upstream MCP response".to_owned()),
                None,
            );
            return response;
        }
    };

    // Always grant at least `stall_timeout` to deliver an already-complete buffered body.
    let budget = DeliveryBudget {
        deadline: delivery_deadline(telemetry_session.started(), ctx.execution_limits),
        stall_timeout: ctx.execution_limits.stall_timeout,
    };

    if ctx.req_info.method == "initialize" && !processed.is_accepted_initialize_result() {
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

#[expect(
    clippy::too_many_arguments,
    reason = "reads bounded upstream payload and evaluates optional response guardrails"
)]
async fn read_and_guard_buffered_body(
    inference: &InferenceService,
    upstream_response: reqwest::Response,
    ctx: &BufferedResponseContext<'_>,
    upstream_headers: Option<&HeaderMap>,
    session_id: Option<HeaderValue>,
    reservation: &mut MemoryReservation,
    telemetry_session: &mut McpTelemetrySession,
    correlation: &RequestCorrelation,
) -> Result<(Vec<u8>, Vec<MemoryReservation>), Box<(Response, String)>> {
    let timeout = remaining_budget(telemetry_session.started(), ctx.execution_limits);
    let read_result = if upstream_headers.is_some() && !ctx.is_sse {
        match read_bounded_upstream_body(upstream_response, timeout, reservation).await {
            Ok(bytes) => Ok(bytes),
            Err(UpstreamReadError::TooLarge) => {
                if let Some((response, message)) = handle_oversized_buffered_response_guardrails(
                    ctx.resolved,
                    ctx.req_info,
                    session_id.clone(),
                    telemetry_session,
                    correlation,
                ) {
                    return Err(Box::new((response, message)));
                }
                Err(UpstreamReadError::TooLarge.details())
            }
            Err(error) => Err(error.details()),
        }
    } else {
        read_buffered_payload(
            inference,
            upstream_response,
            ctx.is_sse,
            ctx.req_info.id.as_ref(),
            timeout,
            reservation,
        )
        .await
    };
    let body_bytes = match read_result {
        Ok(bytes) => bytes,
        Err((status, code, message)) => {
            return Err(Box::new((
                mcp_http_error(status, code, message, correlation),
                message.to_owned(),
            )));
        }
    };
    if let Some(upstream_headers) = upstream_headers {
        check_buffered_response_guardrails(
            inference,
            ctx.incoming_headers,
            upstream_headers,
            ctx.resolved,
            ctx.req_info,
            body_bytes,
            session_id,
            telemetry_session,
            correlation,
        )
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
        ProcessedUpstreamBody::Raw(raw_bytes) => {
            let level = if http_is_error {
                McpObservationLevel::Error
            } else {
                McpObservationLevel::Default
            };
            telemetry_session.finish(
                Some(upstream_status.as_u16()),
                level,
                http_is_error.then(|| format!("Upstream MCP HTTP {}", upstream_status.as_u16())),
                None,
            );
            buffered_mcp_response(
                upstream_status,
                raw_bytes,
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
    let filter_required =
        options.is_success_status && needs_response_filtering(method, server, tool_policy);
    if body_bytes.is_empty() {
        return if filter_required {
            ProcessedUpstreamBody::UnparseableFiltered
        } else {
            ProcessedUpstreamBody::Raw(body_bytes)
        };
    }
    // Avoid allocating a serde_json::Value DOM altogether when nothing inspects
    // or mutates the body (e.g. unrestricted tools/list or IngestionMode::None).
    if !filter_required && !options.needs_telemetry {
        return ProcessedUpstreamBody::Raw(body_bytes);
    }
    let Ok(mut json_value) = serde_json::from_slice::<Value>(&body_bytes) else {
        return if filter_required {
            ProcessedUpstreamBody::UnparseableFiltered
        } else {
            ProcessedUpstreamBody::Raw(body_bytes)
        };
    };
    let output_bytes = if filter_required {
        if method == "tools/list" {
            if filter_tools_list_in_place(&mut json_value, server.name(), tool_policy) {
                let Ok(bytes) = serde_json::to_vec(&json_value) else {
                    return ProcessedUpstreamBody::UnparseableFiltered;
                };
                bytes
            } else {
                body_bytes
            }
        } else {
            match filter_upstream_json_response(&mut json_value, method, server) {
                FilterOutcome::Invalid => return ProcessedUpstreamBody::UnparseableFiltered,
                FilterOutcome::Modified => {
                    let Ok(bytes) = serde_json::to_vec(&json_value) else {
                        return ProcessedUpstreamBody::UnparseableFiltered;
                    };
                    bytes
                }
                FilterOutcome::Unchanged => body_bytes,
            }
        }
    } else {
        body_bytes
    };
    let initialize_accepted = method == "initialize"
        && jsonrpc_has_result(&json_value)
        && !jsonrpc_has_error(&json_value)
        && expected_id.is_none_or(|id| json_value.get("id") == Some(id));
    let (rpc_is_error, rpc_error_message, output) = if options.needs_telemetry {
        let (is_error, error_message, output) =
            extract_response_outcome(&mut json_value, options.include_content);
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
    mut response: reqwest::Response,
    timeout: Duration,
    reservation: &mut MemoryReservation,
) -> Result<Vec<u8>, UpstreamReadError> {
    tokio::time::timeout(timeout, async {
        let declared = response
            .content_length()
            .and_then(|len| usize::try_from(len).ok());
        if declared.is_some_and(|len| len > MAX_MCP_RESPONSE_BYTES) {
            return Err(UpstreamReadError::TooLarge);
        }
        let capacity_limit = declared.unwrap_or(MAX_MCP_RESPONSE_BYTES);
        let mut bytes = Vec::new();
        let mut reserved_capacity = 0usize;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| UpstreamReadError::Transport)?
        {
            if chunk.len() > MAX_MCP_RESPONSE_BYTES.saturating_sub(bytes.len()) {
                return Err(UpstreamReadError::TooLarge);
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

pub(super) async fn read_buffered_payload(
    inference: &InferenceService,
    upstream_response: reqwest::Response,
    is_sse: bool,
    expected_id: Option<&Value>,
    timeout: Duration,
    reservation: &mut MemoryReservation,
) -> Result<Vec<u8>, (StatusCode, &'static str, &'static str)> {
    if !is_sse {
        return read_bounded_upstream_body(upstream_response, timeout, reservation)
            .await
            .map_err(UpstreamReadError::details);
    }
    match read_bounded_sse_json_rpc_payload(
        inference,
        upstream_response,
        expected_id,
        timeout,
        reservation,
    )
    .await
    {
        Ok(Some(bytes)) => Ok(bytes),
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
    reservation: &mut MemoryReservation,
) -> Result<Option<Vec<u8>>, UpstreamReadError> {
    tokio::time::timeout(timeout, async {
        let mut decoder = SseDecoder::default();
        let mut total_read = 0usize;
        let mut reserved_bytes = 0usize;
        let mut pending_events = Vec::new();
        let event_limit = MAX_MCP_RESPONSE_BYTES.saturating_add(1);

        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| UpstreamReadError::Transport)?
        {
            if chunk.len() > MAX_MCP_RESPONSE_BYTES.saturating_sub(total_read) {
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
