use std::{
    collections::HashSet,
    time::{Duration, Instant},
};

use axum::{
    body::Bytes,
    http::{HeaderMap, StatusCode},
    response::Response,
};
use futures_util::future::join_all;
use serde_json::{Map, Value, json};

use crate::{
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob},
    inference::{InferenceService, MemoryReservation},
    resolution::{
        McpAuthType, McpCapability, McpCredentialStatus, McpRemoteServerTarget, McpResolvedContext,
        McpServerTarget, McpVirtualServerTarget, McpVirtualSourceTarget,
    },
    telemetry::McpObservationLevel,
};

use super::{
    errors::{
        CredentialErrorReason, UpstreamCredentialContext, accepted_response, json_mcp_response,
        mcp_http_error, missing_credential_instruction_hint, resolution_error_response,
        tool_not_found_error_response, upstream_credential_error_response,
    },
    policy::McpToolPolicySet,
    protocol::{
        JSONRPC_METHOD_NOT_FOUND, MCP_PROTOCOL_VERSION, ParsedMcpRequest, jsonrpc_error,
        jsonrpc_result, rewrite_tools_call_name,
    },
    proxy::{
        build_upstream_headers, forward_mcp_request, is_sse_content_type,
        missing_credential_response, read_buffered_payload, send_upstream_request,
        tool_not_allowed_response, validate_upstream_url,
    },
    telemetry::McpTelemetrySession,
};

const MAX_VIRTUAL_TOOLS_LIST_PAGES: usize = 10;

enum SourceToolsError {
    AuthRejected(StatusCode),
    Http(StatusCode, &'static str, &'static str),
}

struct ParsedToolsPage {
    tools: Vec<Value>,
    next_cursor: Option<String>,
}

pub(super) async fn handle_virtual_mcp_post(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: McpResolvedContext,
    parsed: ParsedMcpRequest,
    request_bytes: usize,
    reservation: MemoryReservation,
    correlation: &mut RequestCorrelation,
) -> Response {
    let McpServerTarget::Virtual(virtual_server) = resolved.server().clone() else {
        return mcp_http_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "invalid_virtual_server",
            "Expected virtual MCP server target",
            correlation,
        );
    };

    if parsed.is_notification() {
        return accepted_response();
    }

    let request_id = parsed.id.clone().unwrap_or(Value::Null);

    match parsed.method.as_str() {
        "server/discover" => json_mcp_response(
            StatusCode::OK,
            build_virtual_discover_response(&virtual_server, &request_id),
        ),
        "ping" => json_mcp_response(StatusCode::OK, jsonrpc_result(&request_id, &json!({}))),
        "prompts/list" => json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(&request_id, &json!({ "prompts": [] })),
        ),
        "resources/list" => json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(&request_id, &json!({ "resources": [] })),
        ),
        "resources/templates/list" => json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(&request_id, &json!({ "resourceTemplates": [] })),
        ),
        "prompts/get" => unsupported_capability_response(&request_id, "prompts"),
        "resources/read" | "resources/subscribe" | "resources/unsubscribe" => {
            unsupported_capability_response(&request_id, "resources")
        }
        "tools/list" => {
            handle_virtual_tools_list(
                inference,
                incoming_headers,
                &resolved,
                &virtual_server,
                &request_id,
                correlation,
            )
            .await
        }
        "tools/call" => {
            handle_virtual_tools_call(
                inference,
                incoming_headers,
                &resolved,
                &virtual_server,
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
        ),
    }
}

fn unsupported_capability_response(request_id: &Value, capability: &str) -> Response {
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
    )
}

fn build_virtual_discover_response(server: &McpVirtualServerTarget, request_id: &Value) -> Value {
    let missing_auth_hints: Vec<String> = server
        .sources()
        .iter()
        .filter(|source| {
            !source.tools().is_empty()
                && !source.server().is_disabled(McpCapability::Tools)
                && source.server().credential_status() != McpCredentialStatus::Ready
        })
        .map(|source| missing_credential_instruction_hint(source.server()))
        .collect();

    let combined_instructions = match (server.instructions(), missing_auth_hints.is_empty()) {
        (Some(instructions), true) => Some(instructions.to_owned()),
        (None, true) => None,
        (Some(instructions), false) => Some(format!(
            "{instructions}\n\n{}",
            missing_auth_hints.join("\n")
        )),
        (None, false) => Some(missing_auth_hints.join("\n")),
    };

    let mut result = Map::new();
    result.insert("resultType".into(), json!("complete"));
    result.insert("supportedVersions".into(), json!([MCP_PROTOCOL_VERSION]));
    result.insert("capabilities".into(), json!({ "tools": {} }));
    result.insert(
        "_meta".into(),
        json!({
            "io.modelcontextprotocol/serverInfo": {
                "name": server.name(),
                "version": "1.0.0",
            },
        }),
    );
    if let Some(instructions) = combined_instructions {
        result.insert("instructions".into(), Value::String(instructions));
    }
    if !missing_auth_hints.is_empty() {
        result.insert("ttlMs".into(), json!(0));
        result.insert("cacheScope".into(), json!("private"));
    }

    jsonrpc_result(request_id, &Value::Object(result))
}

async fn handle_virtual_tools_list(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    resolved: &McpResolvedContext,
    virtual_server: &McpVirtualServerTarget,
    request_id: &Value,
    correlation: &mut RequestCorrelation,
) -> Response {
    let lower_virtual_name = virtual_server.name().to_lowercase();
    let eligible_sources: Vec<&McpVirtualSourceTarget> = virtual_server
        .sources()
        .iter()
        .filter(|source| {
            !source.tools().is_empty()
                && !source.server().is_disabled(McpCapability::Tools)
                && source.tools().iter().any(|tool| {
                    let prefixed = format!("{}__{tool}", source.server().name());
                    resolved
                        .tool_policy()
                        .allows_tool(&lower_virtual_name, &prefixed)
                })
        })
        .collect();

    if eligible_sources.is_empty() {
        return json_mcp_response(
            StatusCode::OK,
            jsonrpc_result(request_id, &json!({ "tools": [] })),
        );
    }

    let (ready_sources, unauthenticated_sources): (Vec<_>, Vec<_>) = eligible_sources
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
            started,
            max_execution_time,
        )
    });
    let outcomes = join_all(fetches).await;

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

    json_mcp_response(
        StatusCode::OK,
        jsonrpc_result(request_id, &json!({ "tools": merged_tools })),
    )
}

async fn fetch_source_tools(
    inference: &InferenceService,
    incoming_headers: &HeaderMap,
    source: &McpVirtualSourceTarget,
    lower_virtual_name: &str,
    tool_policy: &McpToolPolicySet,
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

    let allowed_set: HashSet<&str> = source
        .tools()
        .iter()
        .filter(|tool| {
            let prefixed = format!("{}__{tool}", source.server().name());
            tool_policy.allows_tool(lower_virtual_name, &prefixed)
        })
        .map(String::as_str)
        .collect();
    if allowed_set.is_empty() {
        return Ok(Vec::new());
    }

    let mut collected = Vec::new();
    let mut seen_names = HashSet::new();
    let mut seen_cursors = HashSet::new();
    let mut cursor: Option<String> = None;

    for page in 1..=MAX_VIRTUAL_TOOLS_LIST_PAGES {
        let parsed_page = fetch_source_tools_page(
            inference,
            incoming_headers,
            source,
            &upstream_url,
            page,
            cursor.as_deref(),
            &allowed_set,
            started,
            max_execution_time,
            &mut reservation,
        )
        .await?;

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

    Ok(collected)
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
    allowed_set: &HashSet<&str>,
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

    let body = build_tools_list_request_body(page, cursor);
    let headers = build_upstream_headers(
        incoming_headers,
        "tools/list",
        None,
        source.server(),
        inference.hop_token(),
    );
    let response = send_upstream_request(inference, upstream_url.clone(), headers, body, remaining)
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
    if !status.is_success() {
        return Err(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "upstream_error",
            "Upstream MCP server returned an error while listing tools",
        ));
    }

    let is_sse = is_sse_content_type(response.headers());
    let read_budget = max_execution_time.saturating_sub(started.elapsed());
    let bytes = read_buffered_payload(inference, response, is_sse, read_budget, reservation)
        .await
        .map_err(|(status, code, message)| SourceToolsError::Http(status, code, message))?;

    let page_len = bytes.len();
    let source_name = source.server().name().to_owned();
    let allowed_owned: HashSet<String> = allowed_set.iter().map(|s| (*s).to_owned()).collect();
    inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            page_len,
            move || parse_and_filter_tools_page(&bytes, &source_name, &allowed_owned),
        )
        .await
        .map_err(|_| {
            SourceToolsError::Http(
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            )
        })?
        .ok_or(SourceToolsError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid tools/list response",
        ))
}

fn build_tools_list_request_body(request_id: usize, cursor: Option<&str>) -> Bytes {
    let mut params = Map::new();
    if let Some(cursor) = cursor {
        params.insert("cursor".into(), Value::String(cursor.to_owned()));
    }
    params.insert(
        "_meta".into(),
        json!({
            "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
        }),
    );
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
) -> Option<ParsedToolsPage> {
    let mut payload: Value = serde_json::from_slice(bytes).ok()?;
    let result = payload.get_mut("result")?.as_object_mut()?;
    let next_cursor = result
        .get("nextCursor")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let raw_tools = result.get_mut("tools")?.as_array_mut()?;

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

    Some(ParsedToolsPage {
        tools: filtered,
        next_cursor,
    })
}

#[expect(
    clippy::too_many_arguments,
    reason = "routes and forwards a virtual MCP tools/call request with telemetry and body reservation"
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
    if !resolved
        .tool_policy()
        .allows_call(virtual_server.name(), parsed.target_name.as_deref())
    {
        return tool_not_allowed_response(inference, resolved, &mut parsed, correlation);
    }

    let Some((source, upstream_tool_name)) = parsed
        .target_name
        .as_deref()
        .and_then(|name| virtual_server.find_source_for_tool(name))
    else {
        return tool_not_found_response(inference, resolved, &mut parsed, correlation);
    };
    let upstream_tool_name = upstream_tool_name.to_owned();

    if source.server().credential_status() != McpCredentialStatus::Ready {
        return missing_credential_response(
            inference,
            resolved,
            source.server(),
            &mut parsed,
            correlation,
        );
    }

    let raw_body = parsed.take_raw_body();
    let rewrite_name = upstream_tool_name.clone();
    let (rewritten_body, reservation) = match inference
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
        Ok((Some(body), reservation)) => (body, reservation),
        Ok((None, _)) => {
            return mcp_http_error(
                StatusCode::BAD_REQUEST,
                "invalid_request",
                "Could not rewrite tool name for virtual MCP server call",
                correlation,
            );
        }
        Err(error) => return resolution_error_response(error, correlation),
    };

    forward_mcp_request(
        inference,
        incoming_headers,
        resolved,
        source.server(),
        parsed,
        rewritten_body,
        Some(&upstream_tool_name),
        false,
        reservation,
        correlation,
    )
    .await
}

fn tool_not_found_response(
    inference: &InferenceService,
    resolved: &McpResolvedContext,
    parsed: &mut ParsedMcpRequest,
    correlation: &mut RequestCorrelation,
) -> Response {
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, parsed, correlation);
    let (message, response) = tool_not_found_error_response(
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
