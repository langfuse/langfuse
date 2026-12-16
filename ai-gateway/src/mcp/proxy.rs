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
        CredentialErrorReason, ForwardedResponseHeaders, UpstreamCredentialContext,
        UpstreamReadError, accepted_response, buffered_mcp_response, http_error_response,
        json_mcp_response, mcp_http_error, method_not_allowed_response, resolution_error_response,
        upstream_credential_error_response, upstream_rejected_reason,
    },
    protocol::{
        CapabilityDecision, DeleteHeaderRejection, FilterOutcome, MCP_METHOD_HEADER,
        MCP_NAME_HEADER, MCP_PARAM_HEADER_PREFIX, MCP_PROTOCOL_VERSION_HEADER,
        MCP_SESSION_ID_HEADER, McpProtocolEra, ParsedDeleteRequest, ParsedMcpRequest,
        check_request_capabilities, extract_response_outcome, extract_response_session_id,
        filter_upstream_json_response, jsonrpc_error, needs_response_filtering, parse_mcp_request,
        validate_delete_headers, validate_http_headers,
    },
    sse::{SseRelayConfig, SseResponseFilter, relay_sse_response},
    telemetry::McpTelemetrySession,
};

const MAX_MCP_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const FORWARDED_TRACE_HEADERS: &[&str] = &["traceparent", "tracestate", "baggage"];
const JSONRPC_SESSION_NOT_FOUND: i64 = -32000;

struct McpSessionBinding {
    key: [u8; 32],
    organization_id: String,
    server_id: String,
    principal: String,
}

impl McpSessionBinding {
    fn new(key: &[u8; 32], resolved: &McpResolvedContext) -> Self {
        let attribution = resolved.attribution();
        let principal = match attribution.user_id() {
            Some(user_id) => format!("user:{user_id}"),
            None => format!("key:{}", attribution.key_id()),
        };
        Self {
            key: *key,
            organization_id: attribution.organization_id().as_str().to_owned(),
            server_id: resolved.server().id().to_owned(),
            principal,
        }
    }

    fn scope(&self) -> McpSessionScope<'_> {
        McpSessionScope {
            organization_id: &self.organization_id,
            server_id: &self.server_id,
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

    fn unwrap<'a>(&self, client_sid: &'a str) -> Option<&'a str> {
        unwrap_mcp_session_id(&self.key, &self.scope(), client_sid)
    }

    fn wrap_from_headers(
        &self,
        headers: &HeaderMap,
        era: McpProtocolEra,
        is_success: bool,
    ) -> Option<HeaderValue> {
        let raw_sid = extract_response_session_id(headers, era, is_success)?;
        let wrapped = wrap_mcp_session_id(&self.key, &self.scope(), raw_sid);
        HeaderValue::from_str(&wrapped).ok()
    }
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
    },
    UnparseableFiltered,
    Raw(Vec<u8>),
}

impl ProcessedUpstreamBody {
    fn is_valid_json_result(&self) -> bool {
        matches!(
            self,
            Self::Json {
                rpc_is_error: false,
                ..
            }
        )
    }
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

    let parse_headers = parts.headers.clone();
    let (parsed_result, reservation) = match inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            request_bytes,
            move || (parse_mcp_request(&parse_headers, bytes), reservation),
        )
        .await
    {
        Ok(result) => result,
        Err(error) => return resolution_error_response(error, correlation),
    };
    let parsed = match parsed_result {
        Ok(parsed) => parsed,
        Err(rejection) => return json_mcp_response(rejection.status, rejection.body, None),
    };

    let resolved = match inference
        .resolve_mcp(gateway_key, server_name, request_bytes, correlation)
        .await
    {
        Ok(resolved) => resolved,
        Err(error) => {
            if let ResolutionError::RateLimited(limit) = &error {
                correlation.record_rate_limit(limit);
            }
            return resolution_error_response(error, correlation);
        }
    };

    correlation.record_mcp_resolution(&resolved);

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

    let resolved = match inference
        .resolve_mcp(gateway_key, server_name, 0, correlation)
        .await
    {
        Ok(resolved) => resolved,
        Err(error) => {
            if let ResolutionError::RateLimited(limit) = &error {
                correlation.record_rate_limit(limit);
            }
            return resolution_error_response(error, correlation);
        }
    };

    correlation.record_mcp_resolution(&resolved);

    if resolved.server().credential_status() != McpCredentialStatus::Ready {
        let (_, response) = upstream_credential_error_response(
            &UpstreamCredentialContext {
                server: resolved.server(),
                request_id: &Value::Null,
                method: "",
                era: McpProtocolEra::Legacy,
                protocol_version: parsed.protocol_version,
                reason: CredentialErrorReason::Missing,
            },
            correlation,
        );
        return response;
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
    let upstream_response = match send_upstream_delete(
        inference,
        upstream_url,
        upstream_headers,
        execution_limits.max_execution_time,
    )
    .await
    {
        Ok(response) => response,
        Err((status, code, message)) => return mcp_http_error(status, code, message, correlation),
    };

    finalize_delete_response(
        upstream_response,
        resolved.server(),
        &session_binding,
        parsed.protocol_version,
        started,
        execution_limits,
        reservation,
        correlation,
    )
    .await
}

#[expect(
    clippy::too_many_arguments,
    reason = "handles upstream DELETE response validation, session wrapping, and bounded body relay"
)]
async fn finalize_delete_response(
    upstream_response: reqwest::Response,
    server: &McpServerTarget,
    session_binding: &McpSessionBinding,
    protocol_version: Option<&'static str>,
    started: Instant,
    execution_limits: crate::config::ExecutionLimits,
    mut reservation: MemoryReservation,
    correlation: &RequestCorrelation,
) -> Response {
    let status = upstream_response.status();
    if status.is_redirection() {
        return mcp_http_error(
            StatusCode::BAD_GATEWAY,
            "upstream_redirect",
            "Configured MCP server URL returned a redirect; configure the final URL",
            correlation,
        );
    }
    if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        && server.auth_type() != McpAuthType::None
    {
        let (_, response) = upstream_credential_error_response(
            &UpstreamCredentialContext {
                server,
                request_id: &Value::Null,
                method: "",
                era: McpProtocolEra::Legacy,
                protocol_version,
                reason: CredentialErrorReason::UpstreamRejected(status),
            },
            correlation,
        );
        return response;
    }

    let forwarded_headers = ForwardedResponseHeaders {
        content_type: upstream_response
            .headers()
            .get(header::CONTENT_TYPE)
            .cloned(),
        retry_after: upstream_response
            .headers()
            .get(header::RETRY_AFTER)
            .cloned(),
        allow: upstream_response.headers().get(header::ALLOW).cloned(),
        protocol_version: status.is_success().then_some(protocol_version).flatten(),
        session_id: session_binding.wrap_from_headers(
            upstream_response.headers(),
            McpProtocolEra::Legacy,
            status.is_success(),
        ),
    };

    let remaining_budget = execution_limits
        .max_execution_time
        .saturating_sub(started.elapsed());
    let body_bytes =
        match read_bounded_upstream_body(upstream_response, remaining_budget, &mut reservation)
            .await
        {
            Ok(bytes) => bytes,
            Err(error) => {
                let (err_status, code, message) = error.details();
                return mcp_http_error(err_status, code, message, correlation);
            }
        };

    let remaining = execution_limits
        .max_execution_time
        .saturating_sub(started.elapsed());
    let delivery_deadline =
        tokio::time::Instant::now() + remaining.max(execution_limits.stall_timeout);

    buffered_mcp_response(
        status,
        body_bytes,
        forwarded_headers,
        delivery_deadline,
        execution_limits.stall_timeout,
        reservation,
    )
}

struct ForwardRequestInfo {
    id: Option<Value>,
    method: String,
    is_client_response: bool,
    era: McpProtocolEra,
    protocol_version: Option<&'static str>,
}

impl ForwardRequestInfo {
    fn is_notification(&self) -> bool {
        self.id.is_none() || self.is_client_response
    }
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
    if !session_binding.unwrap_request_session(&mut parsed) {
        return invalid_session_response(parsed.id.as_ref(), parsed.protocol_version);
    }
    let upstream_url = match validate_upstream_url(inference, resolved.server().url()) {
        Ok(url) => url,
        Err((code, message)) => {
            return mcp_http_error(StatusCode::BAD_GATEWAY, code, message, correlation);
        }
    };

    let (telemetry_session, upstream_headers, req_info) = {
        let telemetry_session =
            McpTelemetrySession::start(inference.telemetry(), &resolved, &mut parsed, correlation);
        let upstream_headers = build_upstream_headers(
            incoming_headers,
            &parsed,
            resolved.server(),
            inference.hop_token(),
        );
        let req_info = ForwardRequestInfo {
            id: parsed.id,
            method: parsed.method,
            is_client_response: parsed.is_client_response,
            era: parsed.era,
            protocol_version: parsed.protocol_version,
        };
        (telemetry_session, upstream_headers, req_info)
    };
    let execution_limits = inference.mcp_execution_limits();

    let upstream_response = match send_upstream_request(
        inference,
        upstream_url,
        upstream_headers,
        forward_body,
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

    if let Some(early_response) = handle_upstream_short_circuit(
        upstream_response.status(),
        upstream_response.headers(),
        resolved.server(),
        &req_info,
        &session_binding,
        correlation,
    ) {
        let (status, level, error_message, response) = early_response;
        telemetry_session.finish(Some(status), level, error_message, None);
        return response;
    }

    if is_sse_content_type(upstream_response.headers()) {
        let config = build_sse_relay_config(
            &upstream_response,
            resolved.server(),
            &req_info,
            &session_binding,
            execution_limits,
        );
        return relay_sse_response(upstream_response, reservation, telemetry_session, config).await;
    }

    handle_buffered_upstream_response(
        inference,
        upstream_response,
        resolved.server(),
        &req_info,
        &session_binding,
        reservation,
        telemetry_session,
        correlation,
        execution_limits,
    )
    .await
}

fn build_sse_relay_config(
    upstream_response: &reqwest::Response,
    server: &McpServerTarget,
    req_info: &ForwardRequestInfo,
    session_binding: &McpSessionBinding,
    execution_limits: crate::config::ExecutionLimits,
) -> SseRelayConfig {
    let is_success = upstream_response.status().is_success();
    let filter = (is_success && needs_response_filtering(&req_info.method, server)).then(|| {
        SseResponseFilter {
            method: req_info.method.clone(),
            expected_id: req_info.id.clone(),
            server: server.clone(),
        }
    });
    SseRelayConfig {
        protocol_version: is_success.then_some(req_info.protocol_version).flatten(),
        session_id: session_binding.wrap_from_headers(
            upstream_response.headers(),
            req_info.era,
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
    req_info: &ForwardRequestInfo,
    session_binding: &McpSessionBinding,
    correlation: &RequestCorrelation,
) -> Option<(u16, McpObservationLevel, Option<String>, Response)> {
    if status.is_redirection() {
        let message = "Configured MCP server URL returned a redirect; configure the final URL";
        return Some((
            status.as_u16(),
            McpObservationLevel::Error,
            Some(message.to_owned()),
            mcp_http_error(
                StatusCode::BAD_GATEWAY,
                "upstream_redirect",
                message,
                correlation,
            ),
        ));
    }
    if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        && server.auth_type() != McpAuthType::None
    {
        let (telemetry_reason, response) = if req_info.is_notification() {
            (
                upstream_rejected_reason(status),
                accepted_response(req_info.protocol_version, None),
            )
        } else {
            upstream_credential_error_response(
                &UpstreamCredentialContext {
                    server,
                    request_id: req_info.id.as_ref().unwrap_or(&Value::Null),
                    method: &req_info.method,
                    era: req_info.era,
                    protocol_version: req_info.protocol_version,
                    reason: CredentialErrorReason::UpstreamRejected(status),
                },
                correlation,
            )
        };
        return Some((
            status.as_u16(),
            McpObservationLevel::Error,
            Some(telemetry_reason.to_owned()),
            response,
        ));
    }
    if req_info.is_notification() && status == StatusCode::ACCEPTED {
        let session_id = session_binding.wrap_from_headers(upstream_headers, req_info.era, true);
        return Some((
            StatusCode::ACCEPTED.as_u16(),
            McpObservationLevel::Default,
            None,
            accepted_response(req_info.protocol_version, session_id),
        ));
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

async fn send_upstream_request(
    inference: &InferenceService,
    upstream_url: Url,
    upstream_headers: HeaderMap,
    forward_body: Bytes,
    timeout: Duration,
) -> Result<reqwest::Response, (StatusCode, &'static str, &'static str)> {
    let upstream_request = inference
        .mcp_client()
        .post(upstream_url)
        .with_extension(DisableOtelPropagation)
        .headers(upstream_headers)
        .body(forward_body);
    await_upstream_send(upstream_request, timeout).await
}

async fn send_upstream_delete(
    inference: &InferenceService,
    upstream_url: Url,
    upstream_headers: HeaderMap,
    timeout: Duration,
) -> Result<reqwest::Response, (StatusCode, &'static str, &'static str)> {
    let upstream_request = inference
        .mcp_client()
        .delete(upstream_url)
        .with_extension(DisableOtelPropagation)
        .headers(upstream_headers);
    await_upstream_send(upstream_request, timeout).await
}

async fn await_upstream_send(
    upstream_request: reqwest_middleware::RequestBuilder,
    timeout: Duration,
) -> Result<reqwest::Response, (StatusCode, &'static str, &'static str)> {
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

#[expect(
    clippy::too_many_arguments,
    reason = "finalizes non-SSE upstream MCP response with session wrapping, telemetry, and CPU offloading"
)]
async fn handle_buffered_upstream_response(
    inference: &InferenceService,
    upstream_response: reqwest::Response,
    server: &McpServerTarget,
    req_info: &ForwardRequestInfo,
    session_binding: &McpSessionBinding,
    mut reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    correlation: &RequestCorrelation,
    execution_limits: crate::config::ExecutionLimits,
) -> Response {
    let upstream_status = upstream_response.status();
    let is_success = upstream_status.is_success();
    let mut forwarded_headers = ForwardedResponseHeaders {
        content_type: upstream_response
            .headers()
            .get(header::CONTENT_TYPE)
            .cloned(),
        retry_after: upstream_response
            .headers()
            .get(header::RETRY_AFTER)
            .cloned(),
        allow: upstream_response.headers().get(header::ALLOW).cloned(),
        protocol_version: is_success.then_some(req_info.protocol_version).flatten(),
        session_id: session_binding.wrap_from_headers(
            upstream_response.headers(),
            req_info.era,
            is_success,
        ),
    };
    let remaining_budget = execution_limits
        .max_execution_time
        .saturating_sub(telemetry_session.started().elapsed());
    let body_bytes =
        match read_bounded_upstream_body(upstream_response, remaining_budget, &mut reservation)
            .await
        {
            Ok(bytes) => bytes,
            Err(error) => {
                let (status, code, message) = error.details();
                telemetry_session.finish(
                    Some(status.as_u16()),
                    McpObservationLevel::Error,
                    Some(message.to_owned()),
                    None,
                );
                return mcp_http_error(status, code, message, correlation);
            }
        };

    let needs_telemetry = telemetry_session.is_active();
    let include_content = telemetry_session.is_full_ingestion();
    let is_success_status = upstream_status.is_success();
    let body_len = body_bytes.len();
    let method_owned = req_info.method.clone();
    let server_owned = server.clone();
    let (processed, reservation) = match inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            body_len,
            move || {
                let processed = process_buffered_response(
                    body_bytes,
                    &method_owned,
                    &server_owned,
                    is_success_status,
                    needs_telemetry,
                    include_content,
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
    let remaining_after_parse = execution_limits
        .max_execution_time
        .saturating_sub(telemetry_session.started().elapsed());
    let delivery_deadline =
        tokio::time::Instant::now() + remaining_after_parse.max(execution_limits.stall_timeout);

    if req_info.method == "initialize" && !processed.is_valid_json_result() {
        forwarded_headers.session_id = None;
    }

    finalize_buffered_response(
        processed,
        upstream_status,
        forwarded_headers,
        telemetry_session,
        correlation,
        delivery_deadline,
        execution_limits.stall_timeout,
        reservation,
    )
}

#[expect(
    clippy::too_many_arguments,
    reason = "emits telemetry and wraps buffered MCP response body with reservation"
)]
fn finalize_buffered_response(
    processed: ProcessedUpstreamBody,
    upstream_status: StatusCode,
    mut forwarded_headers: ForwardedResponseHeaders,
    telemetry_session: McpTelemetrySession,
    correlation: &RequestCorrelation,
    delivery_deadline: tokio::time::Instant,
    stall_timeout: Duration,
    reservation: MemoryReservation,
) -> Response {
    let http_is_error = upstream_status.is_client_error() || upstream_status.is_server_error();
    match processed {
        ProcessedUpstreamBody::Json {
            bytes,
            rpc_is_error,
            rpc_error_message,
            output,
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
                delivery_deadline,
                stall_timeout,
                reservation,
            )
        }
        ProcessedUpstreamBody::UnparseableFiltered => {
            let message = "Upstream MCP response could not be parsed for capability filtering";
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
                delivery_deadline,
                stall_timeout,
                reservation,
            )
        }
    }
}

fn process_buffered_response(
    body_bytes: Vec<u8>,
    method: &str,
    server: &McpServerTarget,
    is_success_status: bool,
    needs_telemetry: bool,
    include_content: bool,
) -> ProcessedUpstreamBody {
    let filter_required = is_success_status && needs_response_filtering(method, server);
    if body_bytes.is_empty() {
        return if filter_required {
            ProcessedUpstreamBody::UnparseableFiltered
        } else {
            ProcessedUpstreamBody::Raw(body_bytes)
        };
    }
    // Avoid allocating a serde_json::Value DOM altogether when nothing inspects
    // or mutates the body (e.g. tools/list or IngestionMode::None).
    if !filter_required && !needs_telemetry {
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
    } else {
        body_bytes
    };
    let (rpc_is_error, rpc_error_message, output) = if needs_telemetry {
        let (is_error, error_message, output) =
            extract_response_outcome(&mut json_value, include_content);
        let bounded_output = (output_bytes.len() <= crate::capture::MAX_OUTPUT_CAPTURE_BYTES)
            .then_some(output)
            .flatten();
        (is_error, error_message, bounded_output)
    } else {
        (json_value.get("error").is_some(), None, None)
    };
    ProcessedUpstreamBody::Json {
        bytes: output_bytes,
        rpc_is_error,
        rpc_error_message,
        output,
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
        HeaderName::from_static(crate::http::GATEWAY_HOP_HEADER),
        crate::http::next_gateway_hop_header(incoming, own_hop_token),
    );
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    let accept = incoming
        .get(header::ACCEPT)
        .cloned()
        .unwrap_or_else(|| HeaderValue::from_static("application/json, text/event-stream"));
    headers.insert(header::ACCEPT, accept);
    if let Some(version) = parsed.protocol_version {
        headers.insert(
            HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
            HeaderValue::from_static(version),
        );
    }
    if parsed.era == McpProtocolEra::Modern {
        if let Ok(method_value) = HeaderValue::from_str(&parsed.method) {
            headers.insert(HeaderName::from_static(MCP_METHOD_HEADER), method_value);
        }
        if let Some(target_name) = &parsed.target_name
            && let Ok(name_value) = HeaderValue::from_str(target_name)
        {
            headers.insert(HeaderName::from_static(MCP_NAME_HEADER), name_value);
        }
    } else if let Some(session_id) = &parsed.session_id
        && let Ok(session_value) = HeaderValue::from_str(session_id)
    {
        headers.insert(
            HeaderName::from_static(MCP_SESSION_ID_HEADER),
            session_value,
        );
    }

    for (name, value) in incoming {
        let lower = name.as_str();
        let forward_param =
            parsed.era == McpProtocolEra::Modern && lower.starts_with(MCP_PARAM_HEADER_PREFIX);
        if forward_param || FORWARDED_TRACE_HEADERS.contains(&lower) {
            headers.append(name.clone(), value.clone());
        }
    }

    if let Some(auth_header) = server.auth_header()
        && let Some((name, value)) = auth_header.to_header_pair()
    {
        headers.insert(name, value);
    }

    headers
}

fn build_upstream_delete_headers(
    incoming: &HeaderMap,
    parsed: &ParsedDeleteRequest,
    server: &McpServerTarget,
    own_hop_token: &str,
) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        HeaderName::from_static(crate::http::GATEWAY_HOP_HEADER),
        crate::http::next_gateway_hop_header(incoming, own_hop_token),
    );
    if let Some(accept) = incoming.get(header::ACCEPT) {
        headers.insert(header::ACCEPT, accept.clone());
    }
    if let Some(version) = parsed.protocol_version {
        headers.insert(
            HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
            HeaderValue::from_static(version),
        );
    }
    if let Ok(session_value) = HeaderValue::from_str(&parsed.session_id) {
        headers.insert(
            HeaderName::from_static(MCP_SESSION_ID_HEADER),
            session_value,
        );
    }
    for (name, value) in incoming {
        if FORWARDED_TRACE_HEADERS.contains(&name.as_str()) {
            headers.append(name.clone(), value.clone());
        }
    }
    if let Some(auth_header) = server.auth_header()
        && let Some((name, value)) = auth_header.to_header_pair()
    {
        headers.insert(name, value);
    }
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

fn is_sse_content_type(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|raw| raw.split(';').next())
        .is_some_and(|media| media.trim().eq_ignore_ascii_case("text/event-stream"))
}
