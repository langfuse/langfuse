use std::{
    collections::HashSet,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::Response,
};
use futures_util::future::join_all;
use reqwest_tracing::DisableOtelPropagation;
use serde_json::{Map, Value, json};

use crate::{
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob},
    inference::{InferenceService, MemoryReservation},
    resolution::{
        McpAuthType, McpCapability, McpCredentialStatus, McpRemoteServerTarget, McpResolvedContext,
        McpVirtualServerTarget, McpVirtualSourceTarget,
    },
    telemetry::McpObservationLevel,
};

use super::{
    errors::{
        CredentialErrorReason, ToolRejection, UpstreamCredentialContext, accepted_response,
        build_discover_result, build_initialize_result, json_mcp_response, mcp_http_error,
        missing_credential_instruction_hint, resolution_error_response,
        upstream_credential_error_response,
    },
    legacy_session::McpSessionBinding,
    policy::McpToolPolicySet,
    protocol::{
        JSONRPC_METHOD_NOT_FOUND, MCP_LEGACY_PROTOCOL_VERSION, MCP_METHOD_HEADER, MCP_NAME_HEADER,
        MCP_PROTOCOL_VERSION, McpProtocolEra, ParsedMcpRequest, empty_list_result,
        extract_response_session_id, jsonrpc_error, jsonrpc_has_error, jsonrpc_result,
        rewrite_tools_call_name,
    },
    proxy::{
        apply_common_upstream_headers, finish_buffered_mcp_bytes, finish_upstream_mcp_response,
        is_sse_content_type, missing_credential_response, read_buffered_payload, remaining_budget,
        send_upstream, tool_rejection_response, validate_upstream_url,
    },
    telemetry::McpTelemetrySession,
};

const MAX_VIRTUAL_TOOLS_LIST_PAGES: usize = 10;
const LEGACY_SESSION_CLEANUP_TIMEOUT: Duration = Duration::from_secs(2);
const JSONRPC_SESSION_NOT_FOUND: i64 = -32000;
const JSONRPC_UNSUPPORTED_PROTOCOL_VERSION: i64 = -32022;

enum SourceToolsError {
    AuthRejected(StatusCode),
    NeedsLegacyFallback,
    Http(StatusCode, &'static str, &'static str),
}

struct LegacyUpstreamSession {
    session_id: Option<String>,
}

struct ParsedToolsPage {
    tools: Vec<Value>,
    next_cursor: Option<String>,
}

#[expect(
    clippy::too_many_arguments,
    reason = "dispatches a resolved virtual MCP request with its body reservation and correlation"
)]
pub(super) async fn handle_virtual_mcp_post(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    virtual_server: &McpVirtualServerTarget,
    parsed: ParsedMcpRequest,
    request_bytes: usize,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    if parsed.is_notification() {
        return accepted_response(parsed.protocol_version, None);
    }

    let request_id = parsed.id.clone().unwrap_or(Value::Null);
    let era = parsed.era;
    let protocol_version = parsed.protocol_version;

    match parsed.method.as_str() {
        "server/discover" | "initialize" => {
            let (instructions, has_missing_auth) =
                build_combined_virtual_instructions(virtual_server, resolved.tool_policy());
            let mut capabilities = Map::new();
            capabilities.insert("tools".into(), json!({}));
            let result = if parsed.method == "server/discover" {
                build_discover_result(
                    virtual_server.name(),
                    capabilities,
                    instructions.as_deref(),
                    has_missing_auth,
                )
            } else {
                build_initialize_result(
                    virtual_server.name(),
                    capabilities,
                    instructions.as_deref(),
                )
            };
            json_mcp_response(
                StatusCode::OK,
                jsonrpc_result(&request_id, &result),
                protocol_version,
            )
        }
        "ping" => json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(&request_id, &json!({})),
            protocol_version,
        ),
        "prompts/list" => json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(&request_id, &empty_list_result("prompts", era)),
            protocol_version,
        ),
        "resources/list" => json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(&request_id, &empty_list_result("resources", era)),
            protocol_version,
        ),
        "resources/templates/list" => json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(&request_id, &empty_list_result("resourceTemplates", era)),
            protocol_version,
        ),
        "prompts/get" => unsupported_capability_response(&request_id, "prompts", protocol_version),
        "resources/read" | "resources/subscribe" | "resources/unsubscribe" => {
            unsupported_capability_response(&request_id, "resources", protocol_version)
        }
        "tools/list" => {
            handle_virtual_tools_list(
                inference,
                incoming_headers,
                resolved,
                virtual_server,
                &request_id,
                era,
                protocol_version,
                correlation,
            )
            .await
        }
        "tools/call" => {
            handle_virtual_tools_call(
                inference,
                incoming_headers,
                resolved,
                virtual_server,
                parsed,
                request_bytes,
                reservation,
                correlation,
            )
            .await
        }
        method => json_mcp_response(
            StatusCode::OK,
            jsonrpc_error(
                &request_id,
                JSONRPC_METHOD_NOT_FOUND,
                &format!("Method not found: '{method}' is not supported on virtual MCP servers"),
                None,
            ),
            protocol_version,
        ),
    }
}

fn unsupported_capability_response(
    request_id: &Value,
    capability: &str,
    protocol_version: Option<&'static str>,
) -> Response {
    json_mcp_response(
        StatusCode::OK,
        jsonrpc_error(
            request_id,
            JSONRPC_METHOD_NOT_FOUND,
            &format!(
                "Method not found: {capability} capability is not supported on virtual MCP servers"
            ),
            None,
        ),
        protocol_version,
    )
}

fn eligible_sources<'a>(
    virtual_server: &'a McpVirtualServerTarget,
    tool_policy: &McpToolPolicySet,
) -> (String, Vec<&'a McpVirtualSourceTarget>) {
    let lower_virtual_name = virtual_server.name().to_lowercase();
    let sources = virtual_server
        .sources()
        .iter()
        .filter(|source| {
            !source.tools().is_empty()
                && !source.server().is_disabled(McpCapability::Tools)
                && source.tools().iter().any(|tool| {
                    let prefixed = format!("{}__{tool}", source.server().name());
                    tool_policy.allows_tool(&lower_virtual_name, &prefixed)
                })
        })
        .collect();
    (lower_virtual_name, sources)
}

fn build_combined_virtual_instructions(
    server: &McpVirtualServerTarget,
    tool_policy: &McpToolPolicySet,
) -> (Option<String>, bool) {
    let (_, sources) = eligible_sources(server, tool_policy);
    let missing_auth_hints: Vec<String> = sources
        .into_iter()
        .filter(|source| source.server().credential_status() != McpCredentialStatus::Ready)
        .map(|source| missing_credential_instruction_hint(source.server()))
        .collect();

    let has_missing_auth = !missing_auth_hints.is_empty();
    let instructions = match (server.instructions(), has_missing_auth) {
        (Some(instructions), false) => Some(instructions.to_owned()),
        (None, false) => None,
        (Some(instructions), true) => Some(format!(
            "{instructions}\n\n{}",
            missing_auth_hints.join("\n")
        )),
        (None, true) => Some(missing_auth_hints.join("\n")),
    };
    (instructions, has_missing_auth)
}

#[expect(
    clippy::too_many_arguments,
    reason = "fans out virtual tools/list across eligible upstreams preserving protocol era and headers"
)]
async fn handle_virtual_tools_list(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    virtual_server: &McpVirtualServerTarget,
    request_id: &Value,
    era: McpProtocolEra,
    protocol_version: Option<&'static str>,
    correlation: &mut RequestCorrelation,
) -> Response {
    let (lower_virtual_name, sources) = eligible_sources(virtual_server, resolved.tool_policy());
    if sources.is_empty() {
        return json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(request_id, &empty_list_result("tools", era)),
            protocol_version,
        );
    }

    let (ready_sources, unauthenticated_sources): (Vec<_>, Vec<_>) = sources
        .into_iter()
        .partition(|source| source.server().credential_status() == McpCredentialStatus::Ready);

    if ready_sources.is_empty()
        && let Some(first_unauthenticated) = unauthenticated_sources.first()
    {
        let (_, response) = upstream_credential_error_response(
            &UpstreamCredentialContext {
                server: first_unauthenticated.server(),
                request_id,
                method: "tools/list",
                era,
                protocol_version,
                reason: CredentialErrorReason::Missing,
            },
            correlation,
        );
        return response;
    }

    let started = Instant::now();
    let max_execution_time = inference.mcp_execution_limits().max_execution_time;
    let fetches = ready_sources.iter().map(|source| {
        fetch_source_tools(
            inference,
            incoming_headers,
            source,
            &lower_virtual_name,
            resolved.tool_policy(),
            era,
            started,
            max_execution_time,
        )
    });
    let outcomes = join_all(fetches).await;
    finalize_virtual_tools_list(
        &ready_sources,
        outcomes,
        !unauthenticated_sources.is_empty(),
        request_id,
        era,
        protocol_version,
        correlation,
    )
}

fn finalize_virtual_tools_list(
    ready_sources: &[&McpVirtualSourceTarget],
    outcomes: Vec<Result<Vec<Value>, SourceToolsError>>,
    has_unauthenticated_sources: bool,
    request_id: &Value,
    era: McpProtocolEra,
    protocol_version: Option<&'static str>,
    correlation: &mut RequestCorrelation,
) -> Response {
    let mut merged_tools = Vec::new();
    let mut succeeded = 0usize;
    let mut first_auth_failure: Option<(&McpRemoteServerTarget, StatusCode)> = None;
    let mut first_http_failure: Option<(StatusCode, &'static str, &'static str)> = None;

    for (source, outcome) in ready_sources.iter().zip(outcomes) {
        match outcome {
            Ok(tools) => {
                succeeded += 1;
                merged_tools.extend(tools);
            }
            Err(SourceToolsError::AuthRejected(status)) => {
                if first_auth_failure.is_none() {
                    first_auth_failure = Some((source.server(), status));
                }
            }
            Err(SourceToolsError::NeedsLegacyFallback) => {
                if first_http_failure.is_none() {
                    first_http_failure = Some((
                        StatusCode::BAD_GATEWAY,
                        "upstream_protocol_error",
                        "Upstream MCP server rejected protocol negotiation",
                    ));
                }
            }
            Err(SourceToolsError::Http(status, code, message)) => {
                if first_http_failure.is_none() {
                    first_http_failure = Some((status, code, message));
                }
            }
        }
    }

    if succeeded == 0 {
        if let Some((failed_server, status)) = first_auth_failure {
            let (_, response) = upstream_credential_error_response(
                &UpstreamCredentialContext {
                    server: failed_server,
                    request_id,
                    method: "tools/list",
                    era,
                    protocol_version,
                    reason: CredentialErrorReason::UpstreamRejected(status),
                },
                correlation,
            );
            return response;
        }
        if let Some((status, code, message)) = first_http_failure {
            return mcp_http_error(status, code, message, correlation);
        }
    }

    let mut result = Map::new();
    if era == McpProtocolEra::Modern {
        result.insert("resultType".into(), json!("complete"));
        if has_unauthenticated_sources || succeeded < ready_sources.len() {
            result.insert("ttlMs".into(), json!(0));
            result.insert("cacheScope".into(), json!("private"));
        }
    }
    result.insert("tools".into(), Value::Array(merged_tools));

    json_mcp_response(
        StatusCode::OK,
        jsonrpc_result(request_id, &Value::Object(result)),
        protocol_version,
    )
}

#[expect(
    clippy::too_many_arguments,
    reason = "lists and filters tools for one virtual source with dual-era 2026-07-28 / 2025-11-25 fallback"
)]
async fn fetch_source_tools(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    source: &McpVirtualSourceTarget,
    lower_virtual_name: &str,
    tool_policy: &McpToolPolicySet,
    client_era: McpProtocolEra,
    started: Instant,
    max_execution_time: Duration,
) -> Result<Vec<Value>, SourceToolsError> {
    let upstream_url =
        validate_upstream_url(inference, source.server().url()).map_err(|(code, message)| {
            SourceToolsError::Http(StatusCode::BAD_GATEWAY, code, message)
        })?;

    let mut reservation = inference
        .try_reserve_memory("mcp_virtual_tools_list")
        .map_err(|_| {
            SourceToolsError::Http(
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            )
        })?;

    let allowed_tools: Arc<HashSet<String>> = Arc::new(
        source
            .tools()
            .iter()
            .filter(|tool| {
                let prefixed = format!("{}__{tool}", source.server().name());
                tool_policy.allows_tool(lower_virtual_name, &prefixed)
            })
            .cloned()
            .collect(),
    );
    if allowed_tools.is_empty() {
        return Ok(Vec::new());
    }

    let mut upstream_era = client_era;
    let mut legacy_session: Option<LegacyUpstreamSession> = None;
    let mut collected = Vec::new();
    let mut seen_names = HashSet::new();
    let mut seen_cursors = HashSet::new();
    let mut cursor: Option<String> = None;

    for page in 1..=MAX_VIRTUAL_TOOLS_LIST_PAGES {
        let parsed_page = fetch_source_tools_page_with_fallback(
            inference,
            incoming_headers,
            source,
            &upstream_url,
            page,
            cursor.as_deref(),
            Arc::clone(&allowed_tools),
            &mut upstream_era,
            &mut legacy_session,
            started,
            max_execution_time,
            &mut reservation,
        )
        .await;

        let parsed_page = match parsed_page {
            Ok(page_data) => page_data,
            Err(error) => {
                close_optional_legacy_session(
                    inference,
                    incoming_headers,
                    source.server(),
                    &upstream_url,
                    legacy_session.as_ref(),
                )
                .await;
                return Err(error);
            }
        };

        for tool in parsed_page.tools {
            if let Some(name) = tool.get("name").and_then(Value::as_str)
                && seen_names.insert(name.to_owned())
            {
                collected.push(tool);
            }
        }

        match parsed_page.next_cursor {
            Some(next) if !next.is_empty() && seen_cursors.insert(next.clone()) => {
                cursor = Some(next);
            }
            _ => break,
        }
    }

    close_optional_legacy_session(
        inference,
        incoming_headers,
        source.server(),
        &upstream_url,
        legacy_session.as_ref(),
    )
    .await;
    Ok(collected)
}

#[expect(
    clippy::too_many_arguments,
    reason = "fetches one page and falls back to 2025-11-25 initialize on page 1 when upstream rejects stateless requests"
)]
async fn fetch_source_tools_page_with_fallback(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    source: &McpVirtualSourceTarget,
    upstream_url: &reqwest::Url,
    page: usize,
    cursor: Option<&str>,
    allowed_tools: Arc<HashSet<String>>,
    upstream_era: &mut McpProtocolEra,
    legacy_session: &mut Option<LegacyUpstreamSession>,
    started: Instant,
    max_execution_time: Duration,
    reservation: &mut MemoryReservation,
) -> Result<ParsedToolsPage, SourceToolsError> {
    let first_attempt = fetch_source_tools_page(
        inference,
        incoming_headers,
        source,
        upstream_url,
        page,
        cursor,
        Arc::clone(&allowed_tools),
        *upstream_era,
        legacy_session
            .as_ref()
            .and_then(|s| s.session_id.as_deref()),
        started,
        max_execution_time,
        reservation,
    )
    .await;

    match first_attempt {
        Err(SourceToolsError::NeedsLegacyFallback) if page == 1 && legacy_session.is_none() => {
            let session = initialize_legacy_upstream_session(
                inference,
                incoming_headers,
                source.server(),
                upstream_url,
                started,
                max_execution_time,
                reservation,
            )
            .await?;
            *upstream_era = McpProtocolEra::Legacy;
            let session_id = session.session_id.clone();
            *legacy_session = Some(session);
            fetch_source_tools_page(
                inference,
                incoming_headers,
                source,
                upstream_url,
                page,
                cursor,
                allowed_tools,
                McpProtocolEra::Legacy,
                session_id.as_deref(),
                started,
                max_execution_time,
                reservation,
            )
            .await
        }
        other => other,
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "fetches and filters one upstream tools/list page within the shared execution budget"
)]
async fn fetch_source_tools_page(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    source: &McpVirtualSourceTarget,
    upstream_url: &reqwest::Url,
    page: usize,
    cursor: Option<&str>,
    allowed_tools: Arc<HashSet<String>>,
    era: McpProtocolEra,
    session_id: Option<&str>,
    started: Instant,
    max_execution_time: Duration,
    reservation: &mut MemoryReservation,
) -> Result<ParsedToolsPage, SourceToolsError> {
    let remaining = max_execution_time.saturating_sub(started.elapsed());
    if remaining.is_zero() {
        return Err(SourceToolsError::Http(
            StatusCode::GATEWAY_TIMEOUT,
            "upstream_timeout",
            "Upstream MCP server timed out",
        ));
    }

    let body = build_tools_list_request_body(page, cursor, era);
    let headers = build_virtual_upstream_headers(
        incoming_headers,
        source.server(),
        era,
        Some("tools/list"),
        None,
        session_id,
        inference.hop_token(),
    );
    let response = send_upstream(
        inference,
        reqwest::Method::POST,
        upstream_url.clone(),
        headers,
        Some(body),
        remaining,
    )
    .await
    .map_err(|(status, code, message)| SourceToolsError::Http(status, code, message))?;

    let status = response.status();
    if status.is_redirection() {
        return Err(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "upstream_redirect",
            "Configured MCP server URL returned a redirect; configure the final URL",
        ));
    }
    if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        && source.server().auth_type() != McpAuthType::None
    {
        return Err(SourceToolsError::AuthRejected(status));
    }
    if session_id.is_none() && matches!(status, StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND) {
        return Err(SourceToolsError::NeedsLegacyFallback);
    }
    if !status.is_success() {
        return Err(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "upstream_error",
            "Upstream MCP server returned an error while listing tools",
        ));
    }

    let is_sse = is_sse_content_type(response.headers());
    let expected_id = Value::from(page);
    let read_budget = max_execution_time.saturating_sub(started.elapsed());
    let bytes = read_buffered_payload(
        inference,
        response,
        is_sse,
        Some(&expected_id),
        read_budget,
        reservation,
    )
    .await
    .map_err(|(status, code, message)| SourceToolsError::Http(status, code, message))?;

    let page_len = bytes.len();
    let source_name = source.server().name().to_owned();
    let allow_legacy_fallback = session_id.is_none();
    inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            page_len,
            move || {
                parse_and_filter_tools_page(
                    &bytes,
                    &source_name,
                    &allowed_tools,
                    allow_legacy_fallback,
                )
            },
        )
        .await
        .map_err(|_| {
            SourceToolsError::Http(
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            )
        })?
}

fn check_virtual_upstream_status(
    status: StatusCode,
    server: &McpRemoteServerTarget,
    error_message: &'static str,
) -> Result<(), SourceToolsError> {
    if status.is_redirection() {
        return Err(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "upstream_redirect",
            "Configured MCP server URL returned a redirect; configure the final URL",
        ));
    }
    if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        && server.auth_type() != McpAuthType::None
    {
        return Err(SourceToolsError::AuthRejected(status));
    }
    if !status.is_success() {
        return Err(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "upstream_error",
            error_message,
        ));
    }
    Ok(())
}

async fn initialize_legacy_upstream_session(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    server: &McpRemoteServerTarget,
    upstream_url: &reqwest::Url,
    started: Instant,
    max_execution_time: Duration,
    reservation: &mut MemoryReservation,
) -> Result<LegacyUpstreamSession, SourceToolsError> {
    let remaining = max_execution_time.saturating_sub(started.elapsed());
    if remaining.is_zero() {
        return Err(SourceToolsError::Http(
            StatusCode::GATEWAY_TIMEOUT,
            "upstream_timeout",
            "Upstream MCP server timed out",
        ));
    }

    let init_id = Value::from("lf-init");
    let init_body = Bytes::from(
        json!({
            "jsonrpc": "2.0",
            "id": init_id,
            "method": "initialize",
            "params": {
                "protocolVersion": MCP_LEGACY_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "langfuse-ai-gateway", "version": "1.0.0" },
            },
        })
        .to_string(),
    );
    let init_headers = build_virtual_upstream_headers(
        incoming_headers,
        server,
        McpProtocolEra::Legacy,
        None,
        None,
        None,
        inference.hop_token(),
    );
    let init_response = send_upstream(
        inference,
        reqwest::Method::POST,
        upstream_url.clone(),
        init_headers,
        Some(init_body),
        remaining,
    )
    .await
    .map_err(|(status, code, message)| SourceToolsError::Http(status, code, message))?;

    check_virtual_upstream_status(
        init_response.status(),
        server,
        "Upstream MCP server failed to initialize legacy session",
    )?;

    let session_id =
        extract_response_session_id(init_response.headers(), McpProtocolEra::Legacy, true)
            .map(str::to_owned);
    let session = LegacyUpstreamSession { session_id };
    let is_sse = is_sse_content_type(init_response.headers());
    let init_check = validate_legacy_init_body(
        inference,
        init_response,
        is_sse,
        &init_id,
        max_execution_time.saturating_sub(started.elapsed()),
        reservation,
    )
    .await;
    if let Err(error) = init_check {
        close_optional_legacy_session(
            inference,
            incoming_headers,
            server,
            upstream_url,
            Some(&session),
        )
        .await;
        return Err(error);
    }

    send_legacy_initialized_notification(
        inference,
        incoming_headers,
        server,
        upstream_url,
        session.session_id.as_deref(),
        max_execution_time.saturating_sub(started.elapsed()),
    )
    .await;

    Ok(session)
}

async fn validate_legacy_init_body(
    inference: &InferenceService,
    init_response: reqwest::Response,
    is_sse: bool,
    init_id: &Value,
    read_budget: Duration,
    reservation: &mut MemoryReservation,
) -> Result<(), SourceToolsError> {
    let init_bytes = read_buffered_payload(
        inference,
        init_response,
        is_sse,
        Some(init_id),
        read_budget,
        reservation,
    )
    .await
    .map_err(|(status, code, message)| SourceToolsError::Http(status, code, message))?;

    let init_value: Value = serde_json::from_slice(&init_bytes).map_err(|_| {
        SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid initialize response",
        )
    })?;
    if jsonrpc_has_error(&init_value) {
        return Err(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "upstream_error",
            "Upstream MCP server rejected initialize handshake",
        ));
    }
    Ok(())
}

async fn send_legacy_initialized_notification(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    server: &McpRemoteServerTarget,
    upstream_url: &reqwest::Url,
    session_id: Option<&str>,
    remaining: Duration,
) {
    if remaining.is_zero() {
        return;
    }
    let notify_body = Bytes::from(
        json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized",
        })
        .to_string(),
    );
    let notify_headers = build_virtual_upstream_headers(
        incoming_headers,
        server,
        McpProtocolEra::Legacy,
        None,
        None,
        session_id,
        inference.hop_token(),
    );
    let _ = send_upstream(
        inference,
        reqwest::Method::POST,
        upstream_url.clone(),
        notify_headers,
        Some(notify_body),
        remaining.min(LEGACY_SESSION_CLEANUP_TIMEOUT),
    )
    .await;
}

async fn close_optional_legacy_session(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    server: &McpRemoteServerTarget,
    upstream_url: &reqwest::Url,
    session: Option<&LegacyUpstreamSession>,
) {
    let Some(session_id) = session.and_then(|entry| entry.session_id.as_deref()) else {
        return;
    };
    let headers = build_virtual_upstream_headers(
        incoming_headers,
        server,
        McpProtocolEra::Legacy,
        None,
        None,
        Some(session_id),
        inference.hop_token(),
    );
    let _ = send_upstream(
        inference,
        reqwest::Method::DELETE,
        upstream_url.clone(),
        headers,
        None,
        LEGACY_SESSION_CLEANUP_TIMEOUT,
    )
    .await;
}

fn build_virtual_upstream_headers(
    incoming: &HeaderMap,
    server: &McpRemoteServerTarget,
    era: McpProtocolEra,
    method: Option<&str>,
    target_name: Option<&str>,
    session_id: Option<&str>,
    own_hop_token: &str,
) -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    headers.insert(
        header::ACCEPT,
        HeaderValue::from_static("application/json, text/event-stream"),
    );
    let protocol_version = match era {
        McpProtocolEra::Modern => {
            if let Some(method) = method
                && let Ok(method_value) = HeaderValue::from_str(method)
            {
                headers.insert(HeaderName::from_static(MCP_METHOD_HEADER), method_value);
            }
            if let Some(target_name) = target_name
                && let Ok(name_value) = HeaderValue::from_str(target_name)
            {
                headers.insert(HeaderName::from_static(MCP_NAME_HEADER), name_value);
            }
            MCP_PROTOCOL_VERSION
        }
        McpProtocolEra::Legacy => MCP_LEGACY_PROTOCOL_VERSION,
    };
    apply_common_upstream_headers(
        &mut headers,
        incoming,
        Some(protocol_version),
        session_id,
        era == McpProtocolEra::Modern,
        server,
        own_hop_token,
    );
    headers
}

fn build_tools_list_request_body(
    request_id: usize,
    cursor: Option<&str>,
    era: McpProtocolEra,
) -> Bytes {
    let mut params = Map::new();
    if let Some(cursor) = cursor {
        params.insert("cursor".into(), Value::String(cursor.to_owned()));
    }
    if era == McpProtocolEra::Modern {
        params.insert(
            "_meta".into(),
            json!({
                "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
            }),
        );
    }
    let body = json!({
        "jsonrpc": "2.0",
        "id": request_id,
        "method": "tools/list",
        "params": Value::Object(params),
    });
    Bytes::from(body.to_string())
}

fn parse_and_filter_tools_page(
    bytes: &[u8],
    source_name: &str,
    allowed_tools: &HashSet<String>,
    allow_legacy_fallback: bool,
) -> Result<ParsedToolsPage, SourceToolsError> {
    let mut payload: Value = serde_json::from_slice(bytes).map_err(|_| {
        SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid tools/list response",
        )
    })?;
    if allow_legacy_fallback
        && let Some(code) = payload
            .get("error")
            .and_then(|err| err.get("code"))
            .and_then(Value::as_i64)
        && matches!(
            code,
            JSONRPC_UNSUPPORTED_PROTOCOL_VERSION | JSONRPC_SESSION_NOT_FOUND
        )
    {
        return Err(SourceToolsError::NeedsLegacyFallback);
    }
    let Some(result) = payload.get_mut("result").and_then(Value::as_object_mut) else {
        return Err(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid tools/list response",
        ));
    };
    let next_cursor = result
        .get("nextCursor")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let Some(raw_tools) = result.get_mut("tools").and_then(Value::as_array_mut) else {
        return Err(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid tools/list response",
        ));
    };

    let mut filtered = Vec::new();
    for mut tool in raw_tools.drain(..) {
        let Some(object) = tool.as_object_mut() else {
            continue;
        };
        let Some(original_name) = object.get("name").and_then(Value::as_str) else {
            continue;
        };
        if !allowed_tools.contains(original_name) {
            continue;
        }
        let prefixed_name = format!("{source_name}__{original_name}");
        object.insert("name".into(), Value::String(prefixed_name));
        filtered.push(tool);
    }

    Ok(ParsedToolsPage {
        tools: filtered,
        next_cursor,
    })
}

#[expect(
    clippy::too_many_arguments,
    reason = "routes and forwards a virtual MCP tools/call with dual-era fallback, telemetry, and reservation"
)]
async fn handle_virtual_tools_call(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    virtual_server: &McpVirtualServerTarget,
    mut parsed: ParsedMcpRequest,
    request_bytes: usize,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    let (source, upstream_tool_name, upstream_url) = match resolve_virtual_call_target(
        inference,
        resolved,
        virtual_server,
        &mut parsed,
        correlation,
    ) {
        Ok(target) => target,
        Err(response) => return *response,
    };

    let (rewritten_body, mut reservation) = match rewrite_virtual_call_body(
        inference,
        parsed.take_raw_body(),
        &upstream_tool_name,
        request_bytes,
        reservation,
        correlation,
    )
    .await
    {
        Ok(result) => result,
        Err(response) => return *response,
    };

    parsed.session_id = None;
    let session_binding = McpSessionBinding::new(inference.mcp_session_key(), resolved);
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, &mut parsed, correlation);
    parsed.trace_headers.clear();
    let execution_limits = inference.mcp_execution_limits();

    let call_outcome = match send_virtual_tools_call_with_fallback(
        inference,
        incoming_headers,
        source.server(),
        &upstream_url,
        &upstream_tool_name,
        parsed.era,
        rewritten_body,
        telemetry_session.started(),
        execution_limits,
        &mut reservation,
    )
    .await
    {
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

    finish_virtual_call_outcome(
        inference,
        incoming_headers,
        call_outcome,
        resolved,
        source.server(),
        &upstream_url,
        &parsed,
        &session_binding,
        execution_limits,
        reservation,
        telemetry_session,
        correlation,
    )
    .await
}

#[expect(
    clippy::too_many_arguments,
    reason = "relays or finalizes a virtual tools/call outcome and schedules legacy session cleanup"
)]
async fn finish_virtual_call_outcome(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    call_outcome: VirtualCallOutcome,
    resolved: &McpResolvedContext,
    upstream_server: &McpRemoteServerTarget,
    upstream_url: &reqwest::Url,
    parsed: &ParsedMcpRequest,
    session_binding: &McpSessionBinding<'_>,
    execution_limits: crate::config::ExecutionLimits,
    reservation: MemoryReservation,
    telemetry_session: McpTelemetrySession,
    correlation: &mut RequestCorrelation,
) -> Response {
    match call_outcome {
        VirtualCallOutcome::Buffered {
            status,
            headers,
            bytes,
        } => {
            finish_buffered_mcp_bytes(
                inference,
                status,
                &headers,
                bytes,
                resolved,
                upstream_server,
                parsed,
                session_binding,
                execution_limits,
                false,
                reservation,
                telemetry_session,
                correlation,
            )
            .await
        }
        VirtualCallOutcome::Response {
            response: upstream_response,
            legacy_session,
        } => {
            let is_sse = is_sse_content_type(upstream_response.headers());
            let sse_cleanup = if is_sse {
                build_spawned_legacy_session_cleanup(
                    inference,
                    incoming_headers,
                    upstream_server,
                    upstream_url,
                    legacy_session.as_ref(),
                )
            } else {
                None
            };
            let response = finish_upstream_mcp_response(
                inference,
                upstream_response,
                resolved,
                upstream_server,
                parsed,
                session_binding,
                execution_limits,
                false,
                sse_cleanup,
                reservation,
                telemetry_session,
                correlation,
            )
            .await;

            if !is_sse {
                close_optional_legacy_session(
                    inference,
                    incoming_headers,
                    upstream_server,
                    upstream_url,
                    legacy_session.as_ref(),
                )
                .await;
            }

            response
        }
    }
}

enum VirtualCallOutcome {
    Response {
        response: reqwest::Response,
        legacy_session: Option<LegacyUpstreamSession>,
    },
    Buffered {
        status: StatusCode,
        headers: HeaderMap,
        bytes: Vec<u8>,
    },
}

fn build_spawned_legacy_session_cleanup(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    server: &McpRemoteServerTarget,
    upstream_url: &reqwest::Url,
    session: Option<&LegacyUpstreamSession>,
) -> Option<Box<dyn FnOnce() + Send>> {
    let session_id = session?.session_id.as_deref()?;
    let client = inference.mcp_client().clone();
    let url = upstream_url.clone();
    let headers = build_virtual_upstream_headers(
        incoming_headers,
        server,
        McpProtocolEra::Legacy,
        None,
        None,
        Some(session_id),
        inference.hop_token(),
    );
    Some(Box::new(move || {
        tokio::spawn(async move {
            let _ = tokio::time::timeout(
                LEGACY_SESSION_CLEANUP_TIMEOUT,
                client
                    .delete(url)
                    .with_extension(DisableOtelPropagation)
                    .headers(headers)
                    .send(),
            )
            .await;
        });
    }))
}

fn is_legacy_fallback_jsonrpc_error(bytes: &[u8]) -> bool {
    serde_json::from_slice::<Value>(bytes)
        .ok()
        .and_then(|value| value.get("error")?.get("code")?.as_i64())
        .is_some_and(|code| {
            matches!(
                code,
                JSONRPC_UNSUPPORTED_PROTOCOL_VERSION | JSONRPC_SESSION_NOT_FOUND
            )
        })
}

fn resolve_virtual_call_target<'a>(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    virtual_server: &'a McpVirtualServerTarget,
    parsed: &mut ParsedMcpRequest,
    correlation: &mut RequestCorrelation,
) -> Result<(&'a McpVirtualSourceTarget, String, reqwest::Url), Box<Response>> {
    if !resolved
        .tool_policy()
        .allows_call(virtual_server.name(), parsed.target_name.as_deref())
    {
        return Err(Box::new(tool_rejection_response(
            inference,
            resolved,
            parsed,
            ToolRejection::NotAllowed,
            correlation,
        )));
    }

    let Some((source, upstream_tool_name)) = parsed
        .target_name
        .as_deref()
        .and_then(|name| virtual_server.find_source_for_tool(name))
    else {
        return Err(Box::new(tool_rejection_response(
            inference,
            resolved,
            parsed,
            ToolRejection::NotFound,
            correlation,
        )));
    };

    if source.server().credential_status() != McpCredentialStatus::Ready {
        return Err(Box::new(missing_credential_response(
            inference,
            resolved,
            source.server(),
            parsed,
            correlation,
        )));
    }

    let upstream_url =
        validate_upstream_url(inference, source.server().url()).map_err(|(code, message)| {
            Box::new(mcp_http_error(
                StatusCode::BAD_GATEWAY,
                code,
                message,
                correlation,
            ))
        })?;

    Ok((source, upstream_tool_name.to_owned(), upstream_url))
}

async fn rewrite_virtual_call_body(
    inference: &InferenceService,
    raw_body: Bytes,
    upstream_tool_name: &str,
    request_bytes: usize,
    reservation: MemoryReservation,
    correlation: &RequestCorrelation,
) -> Result<(Bytes, MemoryReservation), Box<Response>> {
    let rewrite_name = upstream_tool_name.to_owned();
    match inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            request_bytes,
            move || {
                let rewritten = rewrite_tools_call_name(&raw_body, &rewrite_name);
                (rewritten, reservation)
            },
        )
        .await
    {
        Ok((Some(body), returned_reservation)) => Ok((body, returned_reservation)),
        Ok((None, _)) => Err(Box::new(mcp_http_error(
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Could not rewrite tool name for virtual MCP server call",
            correlation,
        ))),
        Err(error) => Err(Box::new(resolution_error_response(error, correlation))),
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "sends virtual tools/call and falls back to 2025-11-25 initialize when upstream requires a session"
)]
async fn send_virtual_tools_call_with_fallback(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    upstream_server: &McpRemoteServerTarget,
    upstream_url: &reqwest::Url,
    upstream_tool_name: &str,
    client_era: McpProtocolEra,
    rewritten_body: Bytes,
    started: Instant,
    execution_limits: crate::config::ExecutionLimits,
    reservation: &mut MemoryReservation,
) -> Result<VirtualCallOutcome, (StatusCode, &'static str, &'static str)> {
    let headers = build_virtual_upstream_headers(
        incoming_headers,
        upstream_server,
        client_era,
        Some("tools/call"),
        Some(upstream_tool_name),
        None,
        inference.hop_token(),
    );
    let response = send_upstream(
        inference,
        reqwest::Method::POST,
        upstream_url.clone(),
        headers,
        Some(rewritten_body.clone()),
        remaining_budget(started, execution_limits),
    )
    .await?;

    let status = response.status();
    let is_sse = is_sse_content_type(response.headers());
    let fallback_on_status = matches!(status, StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND);

    let fallback_response_if_init_fails = if fallback_on_status {
        VirtualCallOutcome::Response {
            response,
            legacy_session: None,
        }
    } else if status == StatusCode::OK && !is_sse {
        let headers = response.headers().clone();
        let bytes = read_buffered_payload(
            inference,
            response,
            false,
            None,
            remaining_budget(started, execution_limits),
            reservation,
        )
        .await?;
        if !is_legacy_fallback_jsonrpc_error(&bytes) {
            return Ok(VirtualCallOutcome::Buffered {
                status,
                headers,
                bytes,
            });
        }
        VirtualCallOutcome::Buffered {
            status,
            headers,
            bytes,
        }
    } else {
        return Ok(VirtualCallOutcome::Response {
            response,
            legacy_session: None,
        });
    };

    retry_virtual_call_with_legacy_session(
        inference,
        incoming_headers,
        upstream_server,
        upstream_url,
        upstream_tool_name,
        rewritten_body,
        fallback_response_if_init_fails,
        started,
        execution_limits,
        reservation,
    )
    .await
}

#[expect(
    clippy::too_many_arguments,
    reason = "initializes a 2025-11-25 session and retries a virtual tools/call request"
)]
async fn retry_virtual_call_with_legacy_session(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    upstream_server: &McpRemoteServerTarget,
    upstream_url: &reqwest::Url,
    upstream_tool_name: &str,
    rewritten_body: Bytes,
    fallback_response_if_init_fails: VirtualCallOutcome,
    started: Instant,
    execution_limits: crate::config::ExecutionLimits,
    reservation: &mut MemoryReservation,
) -> Result<VirtualCallOutcome, (StatusCode, &'static str, &'static str)> {
    let Ok(session) = initialize_legacy_upstream_session(
        inference,
        incoming_headers,
        upstream_server,
        upstream_url,
        started,
        execution_limits.max_execution_time,
        reservation,
    )
    .await
    else {
        return Ok(fallback_response_if_init_fails);
    };

    let legacy_headers = build_virtual_upstream_headers(
        incoming_headers,
        upstream_server,
        McpProtocolEra::Legacy,
        Some("tools/call"),
        Some(upstream_tool_name),
        session.session_id.as_deref(),
        inference.hop_token(),
    );
    let retry_budget = remaining_budget(started, execution_limits);
    match send_upstream(
        inference,
        reqwest::Method::POST,
        upstream_url.clone(),
        legacy_headers,
        Some(rewritten_body),
        retry_budget,
    )
    .await
    {
        Ok(retry_response) => Ok(VirtualCallOutcome::Response {
            response: retry_response,
            legacy_session: Some(session),
        }),
        Err(error) => {
            close_optional_legacy_session(
                inference,
                incoming_headers,
                upstream_server,
                upstream_url,
                Some(&session),
            )
            .await;
            Err(error)
        }
    }
}
