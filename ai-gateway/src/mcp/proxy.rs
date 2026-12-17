use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

use axum::{
    body::Bytes,
    extract::Request,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use reqwest::Url;
use reqwest_tracing::DisableOtelPropagation;
use serde_json::{Value, json};

use crate::{
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob},
    http::{InferenceHttpError, read_request_body},
    inference::{InferenceService, MemoryReservation},
    observability::Wait,
    resolution::{
        McpAuthType, McpCredentialStatus, McpResolvedContext, McpServerTarget, ResolutionError,
    },
    telemetry::McpObservationLevel,
};

use super::{
    errors::{
        CredentialErrorReason, UpstreamCredentialContext, UpstreamReadError, accepted_response,
        buffered_mcp_response, http_error_response, json_mcp_response, mcp_http_error,
        resolution_error_response, upstream_credential_error_response, upstream_rejected_reason,
    },
    policy::{McpToolCacheKey, McpToolPolicySet, ToolCallVerdict},
    protocol::{
        CapabilityDecision, JSONRPC_INVALID_PARAMS, MCP_METHOD_HEADER, MCP_NAME_HEADER,
        MCP_PARAM_HEADER_PREFIX, MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER,
        ObservedToolsPage, ParsedMcpRequest, check_request_capabilities, extract_response_outcome,
        extract_tools_list_from_payload, filter_upstream_json_bytes, filter_upstream_sse_response,
        jsonrpc_error, needs_response_filtering, parse_mcp_request, validate_http_headers,
    },
    sse::relay_sse_response,
    telemetry::McpTelemetrySession,
};

const MAX_MCP_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const MAX_ANNOTATION_DISCOVERY_PAGES: usize = 10;
const MAX_ANNOTATION_DISCOVERY_TOOLS: usize = 2000;
const FORWARDED_TRACE_HEADERS: &[&str] = &["traceparent", "tracestate", "baggage"];

enum ProcessedUpstreamBody {
    Json {
        bytes: Vec<u8>,
        rpc_is_error: bool,
        rpc_error_message: Option<String>,
        output: Option<Value>,
        observed_tools: Option<ObservedToolsPage>,
    },
    FilteredSse {
        bytes: Vec<u8>,
        observed_tools: Option<ObservedToolsPage>,
    },
    UnparseableFiltered,
    Raw(Vec<u8>),
}

enum AnnotationDiscoveryError {
    UpstreamRejected(StatusCode),
    Gateway {
        status: StatusCode,
        code: &'static str,
        message: &'static str,
    },
}

struct ForwardRequestInfo {
    id: Option<Value>,
    method: String,
    has_cursor: bool,
}

impl ForwardRequestInfo {
    fn is_notification(&self) -> bool {
        self.id.is_none()
    }
}

struct BufferedResponseContext<'a> {
    server: &'a McpServerTarget,
    tool_policy: &'a McpToolPolicySet,
    req_info: &'a ForwardRequestInfo,
    cache_key: McpToolCacheKey,
    execution_limits: crate::config::ExecutionLimits,
    is_sse: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TelemetryCaptureMode {
    Disabled,
    UsageOnly,
    Full,
}

#[derive(Clone, Copy)]
struct BufferedResponseOptions {
    request_has_cursor: bool,
    is_success_status: bool,
    is_sse: bool,
    telemetry_mode: TelemetryCaptureMode,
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
        CapabilityDecision::Synthetic(body) => return json_mcp_response(StatusCode::OK, body),
        CapabilityDecision::DropNotification => return accepted_response(),
    };

    if let Some(rejection) = check_tool_policy_and_credentials(
        inference,
        &parts.headers,
        &resolved,
        &mut parsed,
        correlation,
    )
    .await
    {
        return rejection;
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

async fn check_tool_policy_and_credentials(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    parsed: &mut ParsedMcpRequest,
    correlation: &mut RequestCorrelation,
) -> Option<Response> {
    let verdict = evaluate_tool_call_policy(parsed, resolved);
    if verdict == ToolCallVerdict::Denied {
        return Some(tool_not_allowed_response(
            inference,
            resolved,
            parsed,
            correlation,
            false,
        ));
    }
    if resolved.server().credential_status() != McpCredentialStatus::Ready {
        return Some(missing_credential_response(
            inference,
            resolved,
            parsed,
            correlation,
        ));
    }
    if verdict != ToolCallVerdict::RequiresReadOnly {
        return None;
    }
    let Some(tool_name) = parsed.target_name.as_deref() else {
        return Some(tool_not_allowed_response(
            inference,
            resolved,
            parsed,
            correlation,
            true,
        ));
    };
    match verify_tool_is_read_only(inference, incoming_headers, resolved, tool_name).await {
        Ok(true) => None,
        Ok(false) => Some(tool_not_allowed_response(
            inference,
            resolved,
            parsed,
            correlation,
            true,
        )),
        Err(AnnotationDiscoveryError::UpstreamRejected(status)) => Some(
            upstream_rejected_discovery_response(inference, resolved, parsed, status, correlation),
        ),
        Err(AnnotationDiscoveryError::Gateway {
            status,
            code,
            message,
        }) => Some(mcp_http_error(status, code, message, correlation)),
    }
}

fn evaluate_tool_call_policy(
    parsed: &ParsedMcpRequest,
    resolved: &McpResolvedContext,
) -> ToolCallVerdict {
    if parsed.method != "tools/call"
        || resolved
            .tool_policy()
            .is_unrestricted(resolved.server().name())
    {
        return ToolCallVerdict::Allowed;
    }
    match parsed.target_name.as_deref() {
        Some(tool_name) => resolved
            .tool_policy()
            .evaluate_call(resolved.server().name(), tool_name),
        None => ToolCallVerdict::Denied,
    }
}

fn tool_annotation_cache_key(resolved: &McpResolvedContext) -> McpToolCacheKey {
    let user_scope = match resolved.server().auth_type() {
        McpAuthType::ApiKeyUser | McpAuthType::OauthUser => resolved.attribution().user_id(),
        McpAuthType::None | McpAuthType::ApiKeyShared | McpAuthType::OauthClientCredentials => None,
    };
    McpToolCacheKey::new(resolved.server().id(), user_scope)
}

fn tool_not_allowed_response(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    parsed: &mut ParsedMcpRequest,
    correlation: &mut RequestCorrelation,
    read_only_only: bool,
) -> Response {
    if parsed.is_notification() {
        return accepted_response();
    }
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, parsed, correlation);
    let tool_name = parsed.target_name.as_deref().unwrap_or("");
    let message = if read_only_only {
        format!(
            "Tool '{tool_name}' is not allowed: only read-only tools are permitted by your MCP access policy"
        )
    } else if tool_name.is_empty() {
        "Tool call is not allowed by your MCP access policy".to_owned()
    } else {
        format!("Tool '{tool_name}' is not allowed by your MCP access policy")
    };
    correlation.observation().record_error(
        crate::observability::ErrorOrigin::Client,
        "mcp_tool_not_allowed",
    );
    let body = jsonrpc_error(
        parsed.id.as_ref().unwrap_or(&Value::Null),
        JSONRPC_INVALID_PARAMS,
        &message,
        Some(json!({
            "code": "mcp_tool_not_allowed",
            "server": resolved.server().name(),
            "tool": tool_name,
        })),
    );
    telemetry_session.finish(
        Some(StatusCode::OK.as_u16()),
        McpObservationLevel::Error,
        Some(message),
        None,
    );
    json_mcp_response(StatusCode::OK, body)
}

fn upstream_rejected_discovery_response(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    parsed: &mut ParsedMcpRequest,
    status: StatusCode,
    correlation: &mut RequestCorrelation,
) -> Response {
    if parsed.is_notification() {
        return accepted_response();
    }
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, parsed, correlation);
    let (telemetry_reason, response) = upstream_credential_error_response(
        &UpstreamCredentialContext {
            server: resolved.server(),
            request_id: parsed.id.as_ref().unwrap_or(&Value::Null),
            method: &parsed.method,
            reason: CredentialErrorReason::UpstreamRejected(status),
        },
        correlation,
    );
    telemetry_session.finish(
        Some(status.as_u16()),
        McpObservationLevel::Error,
        Some(telemetry_reason.to_owned()),
        None,
    );
    response
}

async fn verify_tool_is_read_only(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    tool_name: &str,
) -> Result<bool, AnnotationDiscoveryError> {
    let cache_key = tool_annotation_cache_key(resolved);
    if let Some(is_read_only) = inference
        .mcp_tool_annotations()
        .lookup(&cache_key, tool_name)
    {
        return Ok(is_read_only);
    }

    let upstream_url =
        validate_upstream_url(inference, resolved.server().url()).map_err(|(code, message)| {
            AnnotationDiscoveryError::Gateway {
                status: StatusCode::BAD_GATEWAY,
                code,
                message,
            }
        })?;
    let timeout = inference.mcp_execution_limits().max_execution_time;
    let (discovered, complete) = fetch_upstream_tool_annotations(
        inference,
        incoming_headers,
        resolved.server(),
        upstream_url,
        timeout,
    )
    .await?;
    let is_read_only = discovered.get(tool_name).copied().unwrap_or(false);
    inference
        .mcp_tool_annotations()
        .record_tools(cache_key, discovered, complete);
    Ok(is_read_only)
}

async fn fetch_upstream_tool_annotations(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    server: &McpServerTarget,
    upstream_url: Url,
    timeout: Duration,
) -> Result<(HashMap<String, bool>, bool), AnnotationDiscoveryError> {
    let mut tools = HashMap::new();
    let mut seen_cursors = HashSet::new();
    let mut cursor: Option<String> = None;
    let mut complete = false;
    let started = Instant::now();

    for page in 1..=MAX_ANNOTATION_DISCOVERY_PAGES {
        let remaining = timeout.saturating_sub(started.elapsed());
        if remaining.is_zero() {
            return Err(AnnotationDiscoveryError::Gateway {
                status: StatusCode::GATEWAY_TIMEOUT,
                code: "upstream_timeout",
                message: "Upstream MCP server timed out",
            });
        }
        let params = match &cursor {
            Some(cursor_value) => json!({ "cursor": cursor_value }),
            None => json!({}),
        };
        let body_bytes = serde_json::to_vec(&json!({
            "jsonrpc": "2.0",
            "id": page,
            "method": "tools/list",
            "params": params,
        }))
        .map_err(|_| AnnotationDiscoveryError::Gateway {
            status: StatusCode::BAD_GATEWAY,
            code: "invalid_upstream_response",
            message: "Failed to build upstream tools/list request",
        })?;
        let headers = build_base_upstream_headers(
            incoming_headers,
            "tools/list",
            server,
            inference.hop_token(),
        );
        let response = send_upstream_request(
            inference,
            upstream_url.clone(),
            headers,
            Bytes::from(body_bytes),
            remaining,
        )
        .await
        .map_err(
            |(status, code, message)| AnnotationDiscoveryError::Gateway {
                status,
                code,
                message,
            },
        )?;
        let status = response.status();
        if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
            && server.auth_type() != McpAuthType::None
        {
            return Err(AnnotationDiscoveryError::UpstreamRejected(status));
        }
        if !status.is_success() {
            return Err(AnnotationDiscoveryError::Gateway {
                status: StatusCode::BAD_GATEWAY,
                code: "invalid_upstream_response",
                message: "Upstream MCP server failed to list tools for read-only verification",
            });
        }
        let discovered = read_and_parse_discovery_page(
            inference,
            response,
            timeout.saturating_sub(started.elapsed()),
        )
        .await?;
        for (name, is_read_only) in discovered.tools {
            if tools.len() >= MAX_ANNOTATION_DISCOVERY_TOOLS {
                return Ok((tools, false));
            }
            tools.entry(name).or_insert(is_read_only);
        }
        let Some(next) = discovered.next_cursor else {
            complete = true;
            break;
        };
        if !seen_cursors.insert(next.clone()) {
            break;
        }
        cursor = Some(next);
    }

    Ok((tools, complete))
}

async fn read_and_parse_discovery_page(
    inference: &InferenceService,
    response: reqwest::Response,
    remaining: Duration,
) -> Result<super::protocol::DiscoveredToolsPage, AnnotationDiscoveryError> {
    let is_sse = is_sse_content_type(response.headers());
    // Scope the memory reservation to this single page so permits are released as soon as the page buffer drops.
    let mut page_reservation =
        inference
            .try_reserve_memory("mcp_tool_discovery")
            .map_err(|_| AnnotationDiscoveryError::Gateway {
                status: StatusCode::SERVICE_UNAVAILABLE,
                code: "capacity",
                message: "Gateway is at capacity",
            })?;
    let payload_bytes = read_bounded_upstream_body(response, remaining, &mut page_reservation)
        .await
        .map_err(|error| {
            let (status, code, message) = error.details();
            AnnotationDiscoveryError::Gateway {
                status,
                code,
                message,
            }
        })?;
    let payload_len = payload_bytes.len();
    let parsed = inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            payload_len,
            move || {
                let page = extract_tools_list_from_payload(&payload_bytes, is_sse);
                drop(payload_bytes);
                drop(page_reservation);
                page
            },
        )
        .await
        .map_err(|_| AnnotationDiscoveryError::Gateway {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "capacity",
            message: "Gateway is at capacity",
        })?;
    parsed.ok_or(AnnotationDiscoveryError::Gateway {
        status: StatusCode::BAD_GATEWAY,
        code: "invalid_upstream_response",
        message: "Upstream MCP tools/list response could not be parsed",
    })
}

fn missing_credential_response(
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
    let (telemetry_reason, response) = upstream_credential_error_response(
        &UpstreamCredentialContext {
            server: resolved.server(),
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
            has_cursor: parsed.has_cursor,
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
        resolved.server(),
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
            || !needs_response_filtering(
                &req_info.method,
                resolved.server(),
                resolved.tool_policy(),
            ))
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
        server: resolved.server(),
        tool_policy: resolved.tool_policy(),
        req_info: &req_info,
        cache_key: tool_annotation_cache_key(&resolved),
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

fn handle_upstream_short_circuit(
    status: StatusCode,
    server: &McpServerTarget,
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

    let options = BufferedResponseOptions {
        request_has_cursor: ctx.req_info.has_cursor,
        is_success_status: upstream_status.is_success(),
        is_sse: ctx.is_sse,
        telemetry_mode: telemetry_capture_mode(&telemetry_session),
    };
    let body_len = body_bytes.len();
    let method_owned = ctx.req_info.method.clone();
    let server_owned = ctx.server.clone();
    let policy_owned = ctx.tool_policy.clone();
    let (mut processed, reservation) = match inference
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

    if let Some(page) = take_observed_tools(&mut processed) {
        inference.mcp_tool_annotations().record_tools(
            ctx.cache_key,
            page.tools,
            page.is_complete_single_page,
        );
    }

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

fn telemetry_capture_mode(telemetry_session: &McpTelemetrySession) -> TelemetryCaptureMode {
    if !telemetry_session.is_active() {
        TelemetryCaptureMode::Disabled
    } else if telemetry_session.is_full_ingestion() {
        TelemetryCaptureMode::Full
    } else {
        TelemetryCaptureMode::UsageOnly
    }
}

fn take_observed_tools(processed: &mut ProcessedUpstreamBody) -> Option<ObservedToolsPage> {
    match processed {
        ProcessedUpstreamBody::Json { observed_tools, .. }
        | ProcessedUpstreamBody::FilteredSse { observed_tools, .. } => observed_tools.take(),
        ProcessedUpstreamBody::UnparseableFiltered | ProcessedUpstreamBody::Raw(_) => None,
    }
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
        ProcessedUpstreamBody::FilteredSse { bytes, .. } => {
            telemetry_session.finish(
                Some(upstream_status.as_u16()),
                McpObservationLevel::Default,
                None,
                None,
            );
            let mut response = buffered_mcp_response(
                upstream_status,
                bytes,
                Some(HeaderValue::from_static("text/event-stream")),
                retry_after,
                delivery_deadline,
                stall_timeout,
                reservation,
            );
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            response.headers_mut().insert(
                HeaderName::from_static("x-accel-buffering"),
                HeaderValue::from_static("no"),
            );
            response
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
    server: &McpServerTarget,
    tool_policy: &McpToolPolicySet,
    options: BufferedResponseOptions,
) -> ProcessedUpstreamBody {
    if body_bytes.is_empty() {
        return ProcessedUpstreamBody::Raw(body_bytes);
    }
    if options.is_sse {
        return match filter_upstream_sse_response(
            &body_bytes,
            method,
            server,
            tool_policy,
            options.request_has_cursor,
        ) {
            Ok(outcome) => ProcessedUpstreamBody::FilteredSse {
                bytes: outcome.rewritten_bytes.unwrap_or(body_bytes),
                observed_tools: outcome.observed_tools,
            },
            Err(()) => ProcessedUpstreamBody::UnparseableFiltered,
        };
    }
    let needs_telemetry = options.telemetry_mode != TelemetryCaptureMode::Disabled;
    let include_content = options.telemetry_mode == TelemetryCaptureMode::Full;
    let filter_required =
        options.is_success_status && needs_response_filtering(method, server, tool_policy);
    // Avoid allocating a serde_json::Value DOM altogether when nothing inspects
    // or mutates the body (e.g. unrestricted tools/list or IngestionMode::None).
    if !filter_required && !needs_telemetry {
        return ProcessedUpstreamBody::Raw(body_bytes);
    }
    // Filtered responses (`tools/list`, `server/discover`) never record telemetry,
    // so run the borrowed `&RawValue` filter without building a `Value` DOM.
    if filter_required && !needs_telemetry {
        return match filter_upstream_json_bytes(
            &body_bytes,
            method,
            server,
            tool_policy,
            options.request_has_cursor,
        ) {
            Ok(outcome) => ProcessedUpstreamBody::Json {
                bytes: outcome.rewritten_bytes.unwrap_or(body_bytes),
                rpc_is_error: false,
                rpc_error_message: None,
                output: None,
                observed_tools: outcome.observed_tools,
            },
            Err(()) => ProcessedUpstreamBody::UnparseableFiltered,
        };
    }
    let (output_bytes, observed_tools) = if filter_required {
        let Ok(outcome) = filter_upstream_json_bytes(
            &body_bytes,
            method,
            server,
            tool_policy,
            options.request_has_cursor,
        ) else {
            return ProcessedUpstreamBody::UnparseableFiltered;
        };
        (
            outcome.rewritten_bytes.unwrap_or(body_bytes),
            outcome.observed_tools,
        )
    } else {
        (body_bytes, None)
    };
    let Ok(mut json_value) = serde_json::from_slice::<Value>(&output_bytes) else {
        return ProcessedUpstreamBody::Raw(output_bytes);
    };
    let (rpc_is_error, rpc_error_message, output) =
        extract_response_outcome(&mut json_value, include_content);
    let bounded_output = (output_bytes.len() <= crate::capture::MAX_OUTPUT_CAPTURE_BYTES)
        .then_some(output)
        .flatten();
    ProcessedUpstreamBody::Json {
        bytes: output_bytes,
        rpc_is_error,
        rpc_error_message,
        output: bounded_output,
        observed_tools,
    }
}

fn build_base_upstream_headers(
    incoming: &HeaderMap,
    method: &str,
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
    headers.insert(
        header::ACCEPT,
        HeaderValue::from_static("application/json, text/event-stream"),
    );
    headers.insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    if let Ok(method_value) = HeaderValue::from_str(method) {
        headers.insert(HeaderName::from_static(MCP_METHOD_HEADER), method_value);
    }
    if let Some(auth_header) = server.auth_header()
        && let Some((name, value)) = auth_header.to_header_pair()
    {
        headers.insert(name, value);
    }
    headers
}

fn build_upstream_headers(
    incoming: &HeaderMap,
    parsed: &ParsedMcpRequest,
    server: &McpServerTarget,
    own_hop_token: &str,
) -> HeaderMap {
    let mut headers = build_base_upstream_headers(incoming, &parsed.method, server, own_hop_token);
    if let Some(accept) = incoming.get(header::ACCEPT).cloned() {
        headers.insert(header::ACCEPT, accept);
    }
    if let Some(target_name) = &parsed.target_name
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
