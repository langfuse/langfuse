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
        McpAuthType, McpCredentialStatus, McpResolvedContext, McpServerTarget, ResolutionError,
        signing::{McpSessionScope, unwrap_mcp_session_id, wrap_mcp_session_id},
    },
    telemetry::McpObservationLevel,
};

use super::{
    errors::{
        CredentialErrorReason, ForwardedResponseHeaders, PENDING_AUTH_SESSION_ID,
        UpstreamCredentialContext, UpstreamReadError, accepted_response, buffered_mcp_response,
        http_error_response, json_mcp_response, mcp_http_error, method_not_allowed_response,
        resolution_error_response, tool_not_allowed_error_response,
        upstream_credential_error_response, upstream_rejected_reason,
    },
    policy::{McpToolPolicySet, filter_tools_list_in_place},
    protocol::{
        CapabilityDecision, DeleteHeaderRejection, FilterOutcome, MCP_METHOD_HEADER,
        MCP_NAME_HEADER, MCP_PARAM_HEADER_PREFIX, MCP_PROTOCOL_VERSION_HEADER,
        MCP_SESSION_ID_HEADER, McpProtocolEra, ParsedDeleteRequest, ParsedMcpRequest,
        check_request_capabilities, extract_response_outcome, extract_response_session_id,
        filter_upstream_json_response, is_json_rpc_response_payload, jsonrpc_error,
        jsonrpc_has_error, jsonrpc_has_result, needs_capability_response_filtering,
        parse_mcp_request, validate_delete_headers, validate_http_headers,
    },
    sse::{SseRelayConfig, SseResponseFilter, relay_sse_response},
    telemetry::McpTelemetrySession,
};

const MAX_MCP_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const FORWARDED_TRACE_HEADERS: &[&str] = &["traceparent", "tracestate", "baggage"];
const JSONRPC_SESSION_NOT_FOUND: i64 = -32000;

struct McpSessionBinding<'a> {
    key: &'a [u8; 32],
    organization_id: &'a str,
    server_id: &'a str,
    principal: String,
}

impl<'a> McpSessionBinding<'a> {
    fn new(key: &'a [u8; 32], resolved: &'a McpResolvedContext) -> Self {
        let attribution = resolved.attribution();
        let principal = match attribution.user_id() {
            Some(user_id) => format!("user:{user_id}"),
            None => format!("key:{}", attribution.key_id()),
        };
        Self {
            key,
            organization_id: attribution.organization_id().as_str(),
            server_id: resolved.server().id(),
            principal,
        }
    }

    fn scope(&self) -> McpSessionScope<'_> {
        McpSessionScope {
            organization_id: self.organization_id,
            server_id: self.server_id,
            principal: &self.principal,
        }
    }

    fn unwrap_request_session(&self, parsed: &mut ParsedMcpRequest) -> bool {
        if parsed.era == McpProtocolEra::Legacy
            && let Some(client_sid) = parsed.session_id.as_deref()
        {
            let Some(upstream_sid) = self.unwrap(client_sid) else {
                return false;
            };
            parsed.session_id = Some(upstream_sid.to_owned());
        }
        true
    }

    fn unwrap<'b>(&self, client_sid: &'b str) -> Option<&'b str> {
        unwrap_mcp_session_id(self.key, &self.scope(), client_sid)
    }

    fn wrap_for_post(
        &self,
        headers: &HeaderMap,
        req: &ParsedMcpRequest,
        is_success: bool,
    ) -> Option<HeaderValue> {
        self.wrap_if_allowed(
            headers,
            req.era,
            is_success,
            req.method == "initialize",
            req.session_id.as_deref(),
        )
    }

    fn wrap_for_delete(
        &self,
        headers: &HeaderMap,
        verified_sid: &str,
        is_success: bool,
    ) -> Option<HeaderValue> {
        self.wrap_if_allowed(
            headers,
            McpProtocolEra::Legacy,
            is_success,
            false,
            Some(verified_sid),
        )
    }

    fn wrap_if_allowed(
        &self,
        headers: &HeaderMap,
        era: McpProtocolEra,
        is_success: bool,
        allow_new_session: bool,
        verified_inbound_sid: Option<&str>,
    ) -> Option<HeaderValue> {
        let raw_sid = extract_response_session_id(headers, era, is_success)?;
        // Only `initialize` mints a new session; on subsequent calls, echo a
        // wrapped session ID only when upstream confirms the already-verified ID
        // so a reflecting upstream cannot act as an HMAC signing oracle.
        if !allow_new_session && verified_inbound_sid != Some(raw_sid) {
            return None;
        }
        let wrapped = wrap_mcp_session_id(self.key, &self.scope(), raw_sid);
        HeaderValue::from_str(&wrapped).ok()
    }
}

struct EarlyResponse {
    status: u16,
    level: McpObservationLevel,
    error_message: Option<String>,
    response: Response,
}

struct UpstreamRejectCheck<'a> {
    server: &'a McpServerTarget,
    request_id: &'a Value,
    method: &'a str,
    era: McpProtocolEra,
    protocol_version: Option<&'static str>,
    is_notification: bool,
}

struct DeleteResponseContext<'a> {
    server: &'a McpServerTarget,
    session_binding: &'a McpSessionBinding<'a>,
    parsed: &'a ParsedDeleteRequest,
    started: Instant,
    execution_limits: crate::config::ExecutionLimits,
}

#[derive(Clone, Copy)]
struct DeliveryBudget {
    deadline: tokio::time::Instant,
    stall_timeout: Duration,
}

fn invalid_session_response(
    id: Option<&Value>,
    protocol_version: Option<&'static str>,
) -> Response {
    json_mcp_response(
        StatusCode::NOT_FOUND,
        jsonrpc_error(
            id.unwrap_or(&Value::Null),
            JSONRPC_SESSION_NOT_FOUND,
            "MCP session not found or expired",
            None,
        ),
        protocol_version,
    )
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
    server: &'a McpServerTarget,
    tool_policy: &'a McpToolPolicySet,
    req_info: &'a ParsedMcpRequest,
    session_binding: &'a McpSessionBinding<'a>,
    execution_limits: crate::config::ExecutionLimits,
    is_sse: bool,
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

    let (mut parsed, decision, reservation) = match evaluate_capabilities_on_cpu(
        inference,
        parsed,
        resolved.server(),
        request_bytes,
        reservation,
    )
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
            .allows_call(resolved.server().name(), parsed.target_name.as_deref())
    {
        return tool_not_allowed_response(inference, &resolved, &mut parsed, correlation);
    }

    if resolved.server().credential_status() != McpCredentialStatus::Ready {
        return missing_credential_response(inference, &resolved, &mut parsed, correlation);
    }

    forward_mcp_request(
        inference,
        &parts.headers,
        resolved,
        parsed,
        forward_body,
        reservation,
        correlation,
    )
    .await
}

pub(crate) async fn handle_mcp_delete(
    inference: &InferenceService,
    gateway_key: &str,
    server_name: &str,
    request: Request,
    correlation: &mut RequestCorrelation,
) -> Response {
    if !crate::transport::identity_encoding(request.headers()) {
        return http_error_response(&InferenceHttpError::UnsupportedEncoding, correlation);
    }

    let mut parsed = match validate_delete_headers(request.headers()) {
        Ok(parsed) => parsed,
        Err(DeleteHeaderRejection::ModernMethodNotAllowed) => {
            return method_not_allowed_response(
                correlation,
                "POST",
                "MCP 2026-07-28 stateless transport does not support DELETE",
            );
        }
        Err(DeleteHeaderRejection::Protocol(rejection)) => {
            return json_mcp_response(rejection.status, rejection.body, None);
        }
    };

    let reservation = match inference.try_reserve_memory("mcp_request") {
        Ok(reservation) => reservation,
        Err(error) => return resolution_error_response(error, correlation),
    };

    let resolved =
        match resolve_mcp_context(inference, gateway_key, server_name, 0, correlation).await {
            Ok(resolved) => resolved,
            Err(error) => return resolution_error_response(error, correlation),
        };

    if resolved.server().credential_status() != McpCredentialStatus::Ready {
        return upstream_credential_error_response(
            &UpstreamCredentialContext {
                server: resolved.server(),
                request_id: &Value::Null,
                method: "",
                era: McpProtocolEra::Legacy,
                protocol_version: parsed.protocol_version,
                reason: CredentialErrorReason::Missing,
            },
            correlation,
        )
        .1;
    }

    let session_binding = McpSessionBinding::new(inference.mcp_session_key(), &resolved);
    let Some(upstream_sid) = session_binding.unwrap(&parsed.session_id) else {
        return invalid_session_response(None, parsed.protocol_version);
    };
    parsed.session_id = upstream_sid.to_owned();

    let upstream_url = match validate_upstream_url(inference, resolved.server().url()) {
        Ok(url) => url,
        Err((code, message)) => {
            return mcp_http_error(StatusCode::BAD_GATEWAY, code, message, correlation);
        }
    };

    let started = Instant::now();
    let execution_limits = inference.mcp_execution_limits();
    let upstream_headers = build_upstream_delete_headers(
        request.headers(),
        &parsed,
        resolved.server(),
        inference.hop_token(),
    );
    let upstream_response = match send_upstream(
        inference,
        reqwest::Method::DELETE,
        upstream_url,
        upstream_headers,
        None,
        execution_limits.max_execution_time,
    )
    .await
    {
        Ok(response) => response,
        Err((status, code, message)) => return mcp_http_error(status, code, message, correlation),
    };

    let delete_ctx = DeleteResponseContext {
        server: resolved.server(),
        session_binding: &session_binding,
        parsed: &parsed,
        started,
        execution_limits,
    };
    finish_delete_response(upstream_response, &delete_ctx, reservation, correlation).await
}

async fn finish_delete_response(
    upstream_response: reqwest::Response,
    ctx: &DeleteResponseContext<'_>,
    mut reservation: MemoryReservation,
    correlation: &RequestCorrelation,
) -> Response {
    let status = upstream_response.status();
    if let Some(early) = check_redirect_or_auth_rejection(
        status,
        &UpstreamRejectCheck {
            server: ctx.server,
            request_id: &Value::Null,
            method: "",
            era: McpProtocolEra::Legacy,
            protocol_version: ctx.parsed.protocol_version,
            is_notification: false,
        },
        correlation,
    ) {
        return early.response;
    }
    let forwarded_headers = ForwardedResponseHeaders::from_upstream(
        upstream_response.headers(),
        status
            .is_success()
            .then_some(ctx.parsed.protocol_version)
            .flatten(),
        ctx.session_binding.wrap_for_delete(
            upstream_response.headers(),
            &ctx.parsed.session_id,
            status.is_success(),
        ),
    );
    let body_bytes = match read_bounded_upstream_body(
        upstream_response,
        remaining_budget(ctx.started, ctx.execution_limits),
        &mut reservation,
    )
    .await
    {
        Ok(bytes) => bytes,
        Err(error) => {
            let (err_status, code, message) = error.details();
            return mcp_http_error(err_status, code, message, correlation);
        }
    };
    buffered_mcp_response(
        status,
        body_bytes,
        forwarded_headers,
        delivery_deadline(ctx.started, ctx.execution_limits),
        ctx.execution_limits.stall_timeout,
        reservation,
    )
}

fn remaining_budget(started: Instant, limits: crate::config::ExecutionLimits) -> Duration {
    limits.max_execution_time.saturating_sub(started.elapsed())
}

async fn resolve_mcp_context(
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

fn delivery_deadline(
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

fn tool_not_allowed_response(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    parsed: &mut ParsedMcpRequest,
    correlation: &mut RequestCorrelation,
) -> Response {
    if parsed.is_notification() {
        return accepted_response(parsed.protocol_version, None);
    }
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, parsed, correlation);
    let (message, response) = tool_not_allowed_error_response(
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

fn missing_credential_response(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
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
            server: resolved.server(),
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
    server: &McpServerTarget,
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
    server: &McpServerTarget,
    tool_policy: &McpToolPolicySet,
) -> bool {
    needs_capability_response_filtering(method, server)
        || (method == "tools/list" && !tool_policy.is_unrestricted(server.name()))
}

async fn forward_mcp_request(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: McpResolvedContext,
    mut parsed: ParsedMcpRequest,
    forward_body: Bytes,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    let session_binding = McpSessionBinding::new(inference.mcp_session_key(), &resolved);
    if parsed.era == McpProtocolEra::Legacy
        && parsed.method == "notifications/initialized"
        && parsed.session_id.as_deref() == Some(PENDING_AUTH_SESSION_ID)
    {
        return accepted_response(parsed.protocol_version, None);
    }
    if !session_binding.unwrap_request_session(&mut parsed) {
        return invalid_session_response(parsed.id.as_ref(), parsed.protocol_version);
    }
    let upstream_url = match validate_upstream_url(inference, resolved.server().url()) {
        Ok(url) => url,
        Err((code, message)) => {
            return mcp_http_error(StatusCode::BAD_GATEWAY, code, message, correlation);
        }
    };

    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), &resolved, &mut parsed, correlation);
    let upstream_headers = build_upstream_headers(
        incoming_headers,
        &parsed,
        resolved.server(),
        inference.hop_token(),
    );
    parsed.trace_headers.clear();
    let execution_limits = inference.mcp_execution_limits();

    let upstream_response = match send_upstream(
        inference,
        reqwest::Method::POST,
        upstream_url,
        upstream_headers,
        Some(forward_body),
        execution_limits.max_execution_time,
    )
    .await
    {
        Ok(response) => response,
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

    if let Some(early) = handle_upstream_short_circuit(
        upstream_response.status(),
        upstream_response.headers(),
        resolved.server(),
        &parsed,
        &session_binding,
        correlation,
    ) {
        telemetry_session.finish(Some(early.status), early.level, early.error_message, None);
        return early.response;
    }

    let is_sse = is_sse_content_type(upstream_response.headers());
    let buffer_sse_for_tool_policy = is_sse
        && upstream_response.status().is_success()
        && parsed.method == "tools/list"
        && !resolved
            .tool_policy()
            .is_unrestricted(resolved.server().name());
    if is_sse && !buffer_sse_for_tool_policy {
        let config = build_sse_relay_config(
            &upstream_response,
            resolved.server(),
            &parsed,
            &session_binding,
            execution_limits,
        );
        return relay_sse_response(upstream_response, reservation, telemetry_session, config).await;
    }

    let response_ctx = BufferedResponseContext {
        server: resolved.server(),
        tool_policy: resolved.tool_policy(),
        req_info: &parsed,
        session_binding: &session_binding,
        execution_limits,
        is_sse,
    };
    handle_buffered_upstream_response(
        inference,
        upstream_response,
        response_ctx,
        reservation,
        telemetry_session,
        correlation,
    )
    .await
}

fn build_sse_relay_config(
    upstream_response: &reqwest::Response,
    server: &McpServerTarget,
    req_info: &ParsedMcpRequest,
    session_binding: &McpSessionBinding<'_>,
    execution_limits: crate::config::ExecutionLimits,
) -> SseRelayConfig {
    let is_success = upstream_response.status().is_success();
    let filter = (is_success && needs_capability_response_filtering(&req_info.method, server))
        .then(|| SseResponseFilter {
            method: req_info.method.clone(),
            expected_id: req_info.id.clone(),
            server: server.clone(),
        });
    SseRelayConfig {
        protocol_version: is_success.then_some(req_info.protocol_version).flatten(),
        session_id: session_binding.wrap_for_post(
            upstream_response.headers(),
            req_info,
            is_success,
        ),
        filter,
        max_execution_time: execution_limits.max_execution_time,
        stall_timeout: execution_limits.stall_timeout,
    }
}

fn handle_upstream_short_circuit(
    status: StatusCode,
    upstream_headers: &HeaderMap,
    server: &McpServerTarget,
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

fn check_redirect_or_auth_rejection(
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

fn validate_upstream_url(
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

async fn send_upstream(
    inference: &InferenceService,
    method: reqwest::Method,
    upstream_url: Url,
    upstream_headers: HeaderMap,
    body: Option<Bytes>,
    timeout: Duration,
) -> Result<reqwest::Response, (StatusCode, &'static str, &'static str)> {
    let mut upstream_request = inference
        .mcp_client()
        .request(method, upstream_url)
        .with_extension(DisableOtelPropagation)
        .headers(upstream_headers);
    if let Some(body) = body {
        upstream_request = upstream_request.body(body);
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
    telemetry_session: McpTelemetrySession,
    correlation: &RequestCorrelation,
) -> Response {
    let upstream_status = upstream_response.status();
    let is_success = upstream_status.is_success();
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
    let body_bytes = match read_buffered_payload(
        inference,
        upstream_response,
        ctx.is_sse,
        remaining_budget(telemetry_session.started(), ctx.execution_limits),
        &mut reservation,
    )
    .await
    {
        Ok(bytes) => bytes,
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
    server: &McpServerTarget,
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

fn apply_common_upstream_headers(
    headers: &mut HeaderMap,
    incoming: &HeaderMap,
    protocol_version: Option<&'static str>,
    session_id: Option<&str>,
    forward_mcp_params: bool,
    server: &McpServerTarget,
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

fn build_upstream_headers(
    incoming: &HeaderMap,
    parsed: &ParsedMcpRequest,
    server: &McpServerTarget,
    own_hop_token: &str,
) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    let accept = incoming
        .get(header::ACCEPT)
        .cloned()
        .unwrap_or_else(|| HeaderValue::from_static("application/json, text/event-stream"));
    headers.insert(header::ACCEPT, accept);
    let is_modern = parsed.era == McpProtocolEra::Modern;
    if is_modern {
        if let Ok(method_value) = HeaderValue::from_str(&parsed.method) {
            headers.insert(HeaderName::from_static(MCP_METHOD_HEADER), method_value);
        }
        if let Some(target_name) = &parsed.target_name
            && let Ok(name_value) = HeaderValue::from_str(target_name)
        {
            headers.insert(HeaderName::from_static(MCP_NAME_HEADER), name_value);
        }
    }
    apply_common_upstream_headers(
        &mut headers,
        incoming,
        parsed.protocol_version,
        (!is_modern)
            .then_some(parsed.session_id.as_deref())
            .flatten(),
        is_modern,
        server,
        own_hop_token,
    );
    headers
}

fn build_upstream_delete_headers(
    incoming: &HeaderMap,
    parsed: &ParsedDeleteRequest,
    server: &McpServerTarget,
    own_hop_token: &str,
) -> HeaderMap {
    let mut headers = HeaderMap::new();
    if let Some(accept) = incoming.get(header::ACCEPT) {
        headers.insert(header::ACCEPT, accept.clone());
    }
    apply_common_upstream_headers(
        &mut headers,
        incoming,
        parsed.protocol_version,
        Some(&parsed.session_id),
        false,
        server,
        own_hop_token,
    );
    headers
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

async fn read_bounded_upstream_body(
    mut response: reqwest::Response,
    timeout: Duration,
    reservation: &mut MemoryReservation,
) -> Result<Vec<u8>, UpstreamReadError> {
    tokio::time::timeout(timeout, async {
        let declared = response
            .content_length()
            .and_then(|len| usize::try_from(len).ok());
        if declared.is_some_and(|len| len > MAX_MCP_RESPONSE_BYTES) {
            return Err(UpstreamReadError::Transport);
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

async fn read_buffered_payload(
    inference: &InferenceService,
    upstream_response: reqwest::Response,
    is_sse: bool,
    timeout: Duration,
    reservation: &mut MemoryReservation,
) -> Result<Vec<u8>, (StatusCode, &'static str, &'static str)> {
    if !is_sse {
        return read_bounded_upstream_body(upstream_response, timeout, reservation)
            .await
            .map_err(UpstreamReadError::details);
    }
    match read_bounded_sse_json_rpc_payload(inference, upstream_response, timeout, reservation)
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
            if let Some(found) =
                find_json_rpc_response_event(inference, &mut pending_events).await?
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
        find_json_rpc_response_event(inference, &mut pending_events).await
    })
    .await
    .map_err(|_| UpstreamReadError::Timeout)?
}

async fn find_json_rpc_response_event(
    inference: &InferenceService,
    pending_events: &mut Vec<Vec<u8>>,
) -> Result<Option<Vec<u8>>, UpstreamReadError> {
    for payload in pending_events.drain(..) {
        let len = payload.len();
        let (matched, payload) = inference
            .run_cpu(CpuJob::ParseRequest, CpuClass::Standard, len, move || {
                let matched = is_json_rpc_response_payload(&payload);
                (matched, payload)
            })
            .await
            .map_err(|_| UpstreamReadError::Capacity)?;
        if matched {
            return Ok(Some(payload));
        }
    }
    Ok(None)
}

fn is_sse_content_type(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|raw| raw.split(';').next())
        .is_some_and(|media| media.trim().eq_ignore_ascii_case("text/event-stream"))
}
