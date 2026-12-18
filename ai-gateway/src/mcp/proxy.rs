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
        CredentialErrorReason, UpstreamCredentialContext, UpstreamReadError, accepted_response,
        buffered_mcp_response, http_error_response, json_mcp_response, mcp_http_error,
        resolution_error_response, tool_not_allowed_error_response,
        upstream_credential_error_response, upstream_rejected_reason,
    },
    policy::{McpToolPolicySet, filter_tools_list_in_place},
    protocol::{
        CapabilityDecision, MCP_METHOD_HEADER, MCP_NAME_HEADER, MCP_PARAM_HEADER_PREFIX,
        MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER, ParsedMcpRequest,
        check_request_capabilities, extract_response_outcome, filter_server_discover_in_place,
        is_json_rpc_response_payload, parse_mcp_request, validate_http_headers,
    },
    sse::relay_sse_response,
    telemetry::McpTelemetrySession,
};

const MAX_MCP_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const FORWARDED_TRACE_HEADERS: &[&str] = &["traceparent", "tracestate", "baggage"];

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

struct ForwardRequestInfo {
    id: Option<Value>,
    method: String,
}

impl ForwardRequestInfo {
    fn is_notification(&self) -> bool {
        self.id.is_none()
    }
}

struct BufferedResponseContext<'a> {
    server: &'a McpRemoteServerTarget,
    tool_policy: &'a McpToolPolicySet,
    method: &'a str,
    execution_limits: crate::config::ExecutionLimits,
    is_sse: bool,
    filter_response: bool,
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
        return json_mcp_response(rejection.status, rejection.body);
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

    match resolved.server() {
        McpServerTarget::Remote(remote) => {
            let remote = remote.clone();
            handle_remote_mcp_post(
                inference,
                &parts.headers,
                resolved,
                remote,
                parsed,
                request_bytes,
                reservation,
                correlation,
            )
            .await
        }
        McpServerTarget::Virtual(_) => {
            super::virtual_proxy::handle_virtual_mcp_post(
                inference,
                &parts.headers,
                resolved,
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
    resolved: McpResolvedContext,
    remote: McpRemoteServerTarget,
    parsed: ParsedMcpRequest,
    request_bytes: usize,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    let (mut parsed, decision, reservation) =
        match evaluate_capabilities_on_cpu(inference, parsed, &remote, request_bytes, reservation)
            .await
        {
            Ok(result) => result,
            Err(error) => return resolution_error_response(error, correlation),
        };

    let forward_body = match decision {
        CapabilityDecision::Forward(body) => body,
        CapabilityDecision::Synthetic(body) => return json_mcp_response(StatusCode::OK, body),
        CapabilityDecision::DropNotification => return accepted_response(),
    };

    if parsed.method == "tools/call"
        && !resolved
            .tool_policy()
            .allows_call(remote.name(), parsed.target_name.as_deref())
    {
        return tool_not_allowed_response(inference, &resolved, &mut parsed, correlation);
    }

    if remote.credential_status() != McpCredentialStatus::Ready {
        return missing_credential_response(
            inference,
            &resolved,
            &remote,
            &mut parsed,
            correlation,
        );
    }

    forward_mcp_request(
        inference,
        incoming_headers,
        &resolved,
        &remote,
        parsed,
        forward_body,
        None,
        true,
        reservation,
        correlation,
    )
    .await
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
        .map_err(|rejection| Box::new(json_mcp_response(rejection.status, rejection.body)))?;
    Ok((parsed, reservation))
}

pub(super) fn tool_not_allowed_response(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    parsed: &mut ParsedMcpRequest,
    correlation: &mut RequestCorrelation,
) -> Response {
    if parsed.is_notification() {
        return accepted_response();
    }
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, parsed, correlation);
    let (message, response) = tool_not_allowed_error_response(
        resolved.server().name(),
        parsed.id.as_ref().unwrap_or(&Value::Null),
        parsed.target_name.as_deref().unwrap_or(""),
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
        return accepted_response();
    }
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, parsed, correlation);
    let (telemetry_reason, response) = upstream_credential_error_response(
        &UpstreamCredentialContext {
            server: upstream_server,
            request_id: parsed.id.as_ref().unwrap_or(&Value::Null),
            method: &parsed.method,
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
    (method == "server/discover" && server.has_disabled_capabilities())
        || (method == "tools/list" && !tool_policy.is_unrestricted(server.name()))
}

#[expect(
    clippy::too_many_arguments,
    reason = "forwards a validated MCP request to an upstream target with telemetry and reservation"
)]
pub(super) async fn forward_mcp_request(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    upstream_server: &McpRemoteServerTarget,
    mut parsed: ParsedMcpRequest,
    forward_body: Bytes,
    mcp_name_override: Option<&str>,
    filter_response: bool,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    let upstream_url = match validate_upstream_url(inference, upstream_server.url()) {
        Ok(url) => url,
        Err((code, message)) => {
            return mcp_http_error(StatusCode::BAD_GATEWAY, code, message, correlation);
        }
    };

    let (telemetry_session, upstream_headers, req_info) = {
        let telemetry_session =
            McpTelemetrySession::start(inference.telemetry(), resolved, &mut parsed, correlation);
        let upstream_headers = build_upstream_headers(
            incoming_headers,
            &parsed.method,
            mcp_name_override.or(parsed.target_name.as_deref()),
            upstream_server,
            inference.hop_token(),
        );
        let req_info = ForwardRequestInfo {
            id: parsed.id,
            method: parsed.method,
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
        upstream_server,
        &req_info,
        correlation,
    ) {
        let (status, level, error_message, response) = early_response;
        telemetry_session.finish(Some(status), level, error_message, None);
        return response;
    }

    let is_sse = is_sse_content_type(upstream_response.headers());
    if is_sse
        && (!upstream_response.status().is_success()
            || !filter_response
            || !needs_response_filtering(&req_info.method, upstream_server, resolved.tool_policy()))
    {
        return relay_sse_response(
            upstream_response,
            reservation,
            telemetry_session,
            execution_limits.max_execution_time,
            execution_limits.stall_timeout,
        );
    }

    let response_ctx = BufferedResponseContext {
        server: upstream_server,
        tool_policy: resolved.tool_policy(),
        method: &req_info.method,
        execution_limits,
        is_sse,
        filter_response,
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

fn handle_upstream_short_circuit(
    status: StatusCode,
    server: &McpRemoteServerTarget,
    req_info: &ForwardRequestInfo,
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
            (upstream_rejected_reason(status), accepted_response())
        } else {
            upstream_credential_error_response(
                &UpstreamCredentialContext {
                    server,
                    request_id: req_info.id.as_ref().unwrap_or(&Value::Null),
                    method: &req_info.method,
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
        return Some((
            StatusCode::ACCEPTED.as_u16(),
            McpObservationLevel::Default,
            None,
            accepted_response(),
        ));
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

pub(super) async fn send_upstream_request(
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
    let content_type = upstream_response
        .headers()
        .get(header::CONTENT_TYPE)
        .cloned();
    let retry_after = upstream_response
        .headers()
        .get(header::RETRY_AFTER)
        .cloned();
    let remaining_budget = ctx
        .execution_limits
        .max_execution_time
        .saturating_sub(telemetry_session.started().elapsed());
    let body_bytes = match read_buffered_payload(
        inference,
        upstream_response,
        ctx.is_sse,
        remaining_budget,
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
        is_success_status: upstream_status.is_success(),
        needs_telemetry: telemetry_session.is_active(),
        include_content: telemetry_session.is_full_ingestion(),
    };
    let body_len = body_bytes.len();
    let method_owned = ctx.method.to_owned();
    let server_owned = ctx.server.clone();
    let policy_owned = ctx.tool_policy.clone();
    let filter_response = ctx.filter_response;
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
                    &policy_owned,
                    filter_response,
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

    let remaining_after_parse = ctx
        .execution_limits
        .max_execution_time
        .saturating_sub(telemetry_session.started().elapsed());
    let delivery_deadline =
        tokio::time::Instant::now() + remaining_after_parse.max(ctx.execution_limits.stall_timeout);

    finalize_buffered_response(
        processed,
        upstream_status,
        content_type,
        retry_after,
        telemetry_session,
        correlation,
        delivery_deadline,
        ctx.execution_limits.stall_timeout,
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
    content_type: Option<HeaderValue>,
    retry_after: Option<HeaderValue>,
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
            buffered_mcp_response(
                upstream_status,
                bytes,
                Some(HeaderValue::from_static("application/json")),
                retry_after,
                delivery_deadline,
                stall_timeout,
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
                content_type,
                retry_after,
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
    server: &McpRemoteServerTarget,
    tool_policy: &McpToolPolicySet,
    filter_response: bool,
    options: BufferedResponseOptions,
) -> ProcessedUpstreamBody {
    if body_bytes.is_empty() {
        return ProcessedUpstreamBody::Raw(body_bytes);
    }
    let filter_required = options.is_success_status
        && filter_response
        && needs_response_filtering(method, server, tool_policy);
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
    let modified = filter_required
        && match method {
            "tools/list" => filter_tools_list_in_place(&mut json_value, server.name(), tool_policy),
            "server/discover" => filter_server_discover_in_place(&mut json_value, server),
            _ => false,
        };
    let output_bytes = if modified {
        let Ok(bytes) = serde_json::to_vec(&json_value) else {
            return ProcessedUpstreamBody::UnparseableFiltered;
        };
        bytes
    } else {
        body_bytes
    };
    let (rpc_is_error, rpc_error_message, output) = if options.needs_telemetry {
        let (is_error, error_message, output) =
            extract_response_outcome(&mut json_value, options.include_content);
        let bounded_output = (output_bytes.len() <= crate::capture::MAX_OUTPUT_CAPTURE_BYTES)
            .then_some(output)
            .flatten();
        (is_error, error_message, bounded_output)
    } else {
        (false, None, None)
    };
    ProcessedUpstreamBody::Json {
        bytes: output_bytes,
        rpc_is_error,
        rpc_error_message,
        output,
    }
}

pub(super) fn build_upstream_headers(
    incoming: &HeaderMap,
    method: &str,
    target_name: Option<&str>,
    server: &McpRemoteServerTarget,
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
    headers.insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    if let Ok(method_value) = HeaderValue::from_str(method) {
        headers.insert(HeaderName::from_static(MCP_METHOD_HEADER), method_value);
    }
    if let Some(target_name) = target_name
        && let Ok(name_value) = HeaderValue::from_str(target_name)
    {
        headers.insert(HeaderName::from_static(MCP_NAME_HEADER), name_value);
    }
    for (name, value) in incoming {
        let lower = name.as_str();
        if lower.starts_with(MCP_PARAM_HEADER_PREFIX) || FORWARDED_TRACE_HEADERS.contains(&lower) {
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

pub(super) async fn read_buffered_payload(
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

pub(super) fn is_sse_content_type(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|raw| raw.split(';').next())
        .is_some_and(|media| media.trim().eq_ignore_ascii_case("text/event-stream"))
}
