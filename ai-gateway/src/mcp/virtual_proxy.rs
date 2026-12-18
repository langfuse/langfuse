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
        apply_common_upstream_headers, finish_upstream_mcp_response, is_sse_content_type,
        missing_credential_response, read_buffered_payload, send_upstream, tool_rejection_response,
        validate_upstream_url,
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

struct ParsedToolsPage {
    tools: Vec<Value>,
    next_cursor: Option<String>,
}

struct UpstreamTarget<'a> {
    inference: &'a InferenceService,
    incoming_headers: &'a HeaderMap,
    server: &'a McpRemoteServerTarget,
    url: reqwest::Url,
    started: Instant,
    max_execution_time: Duration,
}

impl UpstreamTarget<'_> {
    fn remaining(&self) -> Duration {
        self.max_execution_time
            .saturating_sub(self.started.elapsed())
    }

    fn headers(
        &self,
        era: McpProtocolEra,
        method: Option<&str>,
        target_name: Option<&str>,
        session_id: Option<&str>,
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
                    && let Ok(value) = HeaderValue::from_str(method)
                {
                    headers.insert(HeaderName::from_static(MCP_METHOD_HEADER), value);
                }
                if let Some(target_name) = target_name
                    && let Ok(value) = HeaderValue::from_str(target_name)
                {
                    headers.insert(HeaderName::from_static(MCP_NAME_HEADER), value);
                }
                MCP_PROTOCOL_VERSION
            }
            McpProtocolEra::Legacy => MCP_LEGACY_PROTOCOL_VERSION,
        };
        apply_common_upstream_headers(
            &mut headers,
            self.incoming_headers,
            Some(protocol_version),
            session_id,
            era == McpProtocolEra::Modern,
            self.server,
            self.inference.hop_token(),
        );
        headers
    }

    async fn post(
        &self,
        era: McpProtocolEra,
        method: Option<&str>,
        target_name: Option<&str>,
        session_id: Option<&str>,
        body: Bytes,
    ) -> Result<reqwest::Response, (StatusCode, &'static str, &'static str)> {
        let remaining = self.remaining();
        if remaining.is_zero() {
            return Err((
                StatusCode::GATEWAY_TIMEOUT,
                "upstream_timeout",
                "Upstream MCP server timed out",
            ));
        }
        send_upstream(
            self.inference,
            reqwest::Method::POST,
            self.url.clone(),
            self.headers(era, method, target_name, session_id),
            Some(body),
            remaining,
        )
        .await
    }

    fn check_status(
        &self,
        status: StatusCode,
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
            && self.server.auth_type() != McpAuthType::None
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

    async fn init_legacy_session(
        &self,
        reservation: &mut MemoryReservation,
    ) -> Result<Option<String>, SourceToolsError> {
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
        let init_response = self
            .post(McpProtocolEra::Legacy, None, None, None, init_body)
            .await
            .map_err(|(status, code, msg)| SourceToolsError::Http(status, code, msg))?;

        self.check_status(
            init_response.status(),
            "Upstream MCP server failed to initialize legacy session",
        )?;

        let session_id =
            extract_response_session_id(init_response.headers(), McpProtocolEra::Legacy, true)
                .map(str::to_owned);
        let is_sse = is_sse_content_type(init_response.headers());
        let init_bytes = read_buffered_payload(
            self.inference,
            init_response,
            is_sse,
            Some(&init_id),
            self.remaining(),
            reservation,
        )
        .await
        .map_err(|(status, code, msg)| SourceToolsError::Http(status, code, msg));

        let init_valid = init_bytes.and_then(|bytes| {
            let value: Value = serde_json::from_slice(&bytes).map_err(|_| {
                SourceToolsError::Http(
                    StatusCode::BAD_GATEWAY,
                    "invalid_upstream_response",
                    "Upstream MCP server returned an invalid initialize response",
                )
            })?;
            if jsonrpc_has_error(&value) {
                return Err(SourceToolsError::Http(
                    StatusCode::BAD_GATEWAY,
                    "upstream_error",
                    "Upstream MCP server rejected initialize handshake",
                ));
            }
            Ok(())
        });

        if let Err(error) = init_valid {
            self.close_legacy_session(session_id.as_deref()).await;
            return Err(error);
        }

        if !self.remaining().is_zero() {
            let notify_body =
                Bytes::from(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);
            let _ = send_upstream(
                self.inference,
                reqwest::Method::POST,
                self.url.clone(),
                self.headers(McpProtocolEra::Legacy, None, None, session_id.as_deref()),
                Some(notify_body),
                self.remaining().min(LEGACY_SESSION_CLEANUP_TIMEOUT),
            )
            .await;
        }

        Ok(session_id)
    }

    async fn close_legacy_session(&self, session_id: Option<&str>) {
        let Some(session_id) = session_id else {
            return;
        };
        let _ = send_upstream(
            self.inference,
            reqwest::Method::DELETE,
            self.url.clone(),
            self.headers(McpProtocolEra::Legacy, None, None, Some(session_id)),
            None,
            LEGACY_SESSION_CLEANUP_TIMEOUT,
        )
        .await;
    }

    fn spawned_cleanup(&self, session_id: Option<&str>) -> Option<Box<dyn FnOnce() + Send>> {
        let session_id = session_id?;
        let client = self.inference.mcp_client().clone();
        let url = self.url.clone();
        let headers = self.headers(McpProtocolEra::Legacy, None, None, Some(session_id));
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
        "prompts/get" => method_not_found(
            &request_id,
            "Method not found: prompts capability is not supported on virtual MCP servers",
            protocol_version,
        ),
        "resources/read" | "resources/subscribe" | "resources/unsubscribe" => method_not_found(
            &request_id,
            "Method not found: resources capability is not supported on virtual MCP servers",
            protocol_version,
        ),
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
        method => method_not_found(
            &request_id,
            &format!("Method not found: '{method}' is not supported on virtual MCP servers"),
            protocol_version,
        ),
    }
}

fn method_not_found(
    request_id: &Value,
    message: &str,
    protocol_version: Option<&'static str>,
) -> Response {
    json_mcp_response(
        StatusCode::OK,
        jsonrpc_error(request_id, JSONRPC_METHOD_NOT_FOUND, message, None),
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
    let hints: Vec<String> = sources
        .into_iter()
        .filter(|source| source.server().credential_status() != McpCredentialStatus::Ready)
        .map(|source| missing_credential_instruction_hint(source.server()))
        .collect();
    let has_missing_auth = !hints.is_empty();
    let instructions = match (server.instructions(), has_missing_auth) {
        (Some(text), false) => Some(text.to_owned()),
        (None, false) => None,
        (Some(text), true) => Some(format!("{text}\n\n{}", hints.join("\n"))),
        (None, true) => Some(hints.join("\n")),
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
        return upstream_credential_error_response(
            &UpstreamCredentialContext {
                server: first_unauthenticated.server(),
                request_id,
                method: "tools/list",
                era,
                protocol_version,
                reason: CredentialErrorReason::Missing,
            },
            correlation,
        )
        .1;
    }

    let started = Instant::now();
    let max_execution_time = inference.mcp_execution_limits().max_execution_time;
    let outcomes = join_all(ready_sources.iter().map(|source| {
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
    }))
    .await;

    finalize_tools_list(
        &ready_sources,
        outcomes,
        !unauthenticated_sources.is_empty(),
        request_id,
        era,
        protocol_version,
        correlation,
    )
}

fn finalize_tools_list(
    ready_sources: &[&McpVirtualSourceTarget],
    outcomes: Vec<Result<Vec<Value>, SourceToolsError>>,
    has_unauthenticated: bool,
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
                first_auth_failure.get_or_insert_with(|| (source.server(), status));
            }
            Err(SourceToolsError::NeedsLegacyFallback) => {
                first_http_failure.get_or_insert((
                    StatusCode::BAD_GATEWAY,
                    "upstream_protocol_error",
                    "Upstream MCP server rejected protocol negotiation",
                ));
            }
            Err(SourceToolsError::Http(status, code, message)) => {
                first_http_failure.get_or_insert((status, code, message));
            }
        }
    }

    if succeeded == 0 {
        if let Some((failed_server, status)) = first_auth_failure {
            return upstream_credential_error_response(
                &UpstreamCredentialContext {
                    server: failed_server,
                    request_id,
                    method: "tools/list",
                    era,
                    protocol_version,
                    reason: CredentialErrorReason::UpstreamRejected(status),
                },
                correlation,
            )
            .1;
        }
        if let Some((status, code, message)) = first_http_failure {
            return mcp_http_error(status, code, message, correlation);
        }
    }

    let mut result = Map::new();
    if era == McpProtocolEra::Modern {
        result.insert("resultType".into(), json!("complete"));
        if has_unauthenticated || succeeded < ready_sources.len() {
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
    let url = validate_upstream_url(inference, source.server().url())
        .map_err(|(code, msg)| SourceToolsError::Http(StatusCode::BAD_GATEWAY, code, msg))?;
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

    let target = UpstreamTarget {
        inference,
        incoming_headers,
        server: source.server(),
        url,
        started,
        max_execution_time,
    };

    let mut upstream_era = client_era;
    let mut legacy_session_id: Option<String> = None;
    let mut used_legacy_fallback = false;
    let mut collected = Vec::new();
    let mut seen_names = HashSet::new();
    let mut seen_cursors = HashSet::new();
    let mut cursor: Option<String> = None;

    for page in 1..=MAX_VIRTUAL_TOOLS_LIST_PAGES {
        let mut page_result = fetch_source_tools_page(
            &target,
            page,
            cursor.as_deref(),
            Arc::clone(&allowed_tools),
            upstream_era,
            legacy_session_id.as_deref(),
            !used_legacy_fallback && page == 1,
            &mut reservation,
        )
        .await;

        if matches!(page_result, Err(SourceToolsError::NeedsLegacyFallback))
            && page == 1
            && !used_legacy_fallback
        {
            used_legacy_fallback = true;
            legacy_session_id = target.init_legacy_session(&mut reservation).await?;
            upstream_era = McpProtocolEra::Legacy;
            page_result = fetch_source_tools_page(
                &target,
                page,
                cursor.as_deref(),
                Arc::clone(&allowed_tools),
                McpProtocolEra::Legacy,
                legacy_session_id.as_deref(),
                false,
                &mut reservation,
            )
            .await;
        }

        let parsed_page = match page_result {
            Ok(data) => data,
            Err(error) => {
                target
                    .close_legacy_session(legacy_session_id.as_deref())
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

    target
        .close_legacy_session(legacy_session_id.as_deref())
        .await;
    Ok(collected)
}

#[expect(
    clippy::too_many_arguments,
    reason = "fetches and filters one upstream tools/list page within the shared execution budget"
)]
async fn fetch_source_tools_page(
    target: &UpstreamTarget<'_>,
    page: usize,
    cursor: Option<&str>,
    allowed_tools: Arc<HashSet<String>>,
    era: McpProtocolEra,
    session_id: Option<&str>,
    allow_legacy_fallback: bool,
    reservation: &mut MemoryReservation,
) -> Result<ParsedToolsPage, SourceToolsError> {
    let mut params = Map::new();
    if let Some(cursor) = cursor {
        params.insert("cursor".into(), Value::String(cursor.to_owned()));
    }
    if era == McpProtocolEra::Modern {
        params.insert(
            "_meta".into(),
            json!({ "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION }),
        );
    }
    let body = Bytes::from(
        json!({
            "jsonrpc": "2.0",
            "id": page,
            "method": "tools/list",
            "params": Value::Object(params),
        })
        .to_string(),
    );

    let response = target
        .post(era, Some("tools/list"), None, session_id, body)
        .await
        .map_err(|(status, code, msg)| SourceToolsError::Http(status, code, msg))?;

    let status = response.status();
    if allow_legacy_fallback && matches!(status, StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND) {
        return Err(SourceToolsError::NeedsLegacyFallback);
    }
    target.check_status(
        status,
        "Upstream MCP server returned an error while listing tools",
    )?;

    let is_sse = is_sse_content_type(response.headers());
    let expected_id = Value::from(page);
    let bytes = read_buffered_payload(
        target.inference,
        response,
        is_sse,
        Some(&expected_id),
        target.remaining(),
        reservation,
    )
    .await
    .map_err(|(status, code, msg)| SourceToolsError::Http(status, code, msg))?;

    let page_len = bytes.len();
    let source_name = target.server.name().to_owned();
    target
        .inference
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

    let tools = raw_tools
        .drain(..)
        .filter_map(|mut tool| {
            let object = tool.as_object_mut()?;
            let original_name = object.get("name")?.as_str()?;
            if !allowed_tools.contains(original_name) {
                return None;
            }
            object.insert(
                "name".into(),
                Value::String(format!("{source_name}__{original_name}")),
            );
            Some(tool)
        })
        .collect();

    Ok(ParsedToolsPage { tools, next_cursor })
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
    let (source, upstream_tool_name, url) = match resolve_call_target(
        inference,
        resolved,
        virtual_server,
        &mut parsed,
        correlation,
    ) {
        Ok(target) => target,
        Err(response) => return *response,
    };

    let raw_body = parsed.take_raw_body();
    let rewrite_name = upstream_tool_name.clone();
    let (rewritten_body, mut reservation) = match inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            request_bytes,
            move || {
                (
                    rewrite_tools_call_name(&raw_body, &rewrite_name),
                    reservation,
                )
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

    parsed.session_id = None;
    let session_binding = McpSessionBinding::new(inference.mcp_session_key(), resolved);
    let telemetry_session =
        McpTelemetrySession::start(inference.telemetry(), resolved, &mut parsed, correlation);
    parsed.trace_headers.clear();
    let execution_limits = inference.mcp_execution_limits();

    let target = UpstreamTarget {
        inference,
        incoming_headers,
        server: source.server(),
        url,
        started: telemetry_session.started(),
        max_execution_time: execution_limits.max_execution_time,
    };

    let (upstream_response, legacy_session_id) = match send_tools_call_with_legacy_fallback(
        &target,
        parsed.era,
        &upstream_tool_name,
        rewritten_body,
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

    let is_sse = is_sse_content_type(upstream_response.headers());
    let sse_cleanup = is_sse
        .then(|| target.spawned_cleanup(legacy_session_id.as_deref()))
        .flatten();

    let response = finish_upstream_mcp_response(
        inference,
        upstream_response,
        resolved,
        source.server(),
        &parsed,
        &session_binding,
        execution_limits,
        false,
        sse_cleanup,
        reservation,
        telemetry_session,
        correlation,
    )
    .await;

    if !is_sse {
        target
            .close_legacy_session(legacy_session_id.as_deref())
            .await;
    }

    response
}

fn resolve_call_target<'a>(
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

    let url = validate_upstream_url(inference, source.server().url()).map_err(|(code, msg)| {
        Box::new(mcp_http_error(
            StatusCode::BAD_GATEWAY,
            code,
            msg,
            correlation,
        ))
    })?;
    Ok((source, upstream_tool_name.to_owned(), url))
}

async fn send_tools_call_with_legacy_fallback(
    target: &UpstreamTarget<'_>,
    client_era: McpProtocolEra,
    upstream_tool_name: &str,
    rewritten_body: Bytes,
    reservation: &mut MemoryReservation,
) -> Result<(reqwest::Response, Option<String>), (StatusCode, &'static str, &'static str)> {
    let response = target
        .post(
            client_era,
            Some("tools/call"),
            Some(upstream_tool_name),
            None,
            rewritten_body.clone(),
        )
        .await?;

    if !matches!(
        response.status(),
        StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND
    ) {
        return Ok((response, None));
    }

    let Ok(session_id) = target.init_legacy_session(reservation).await else {
        return Ok((response, None));
    };

    match target
        .post(
            McpProtocolEra::Legacy,
            Some("tools/call"),
            Some(upstream_tool_name),
            session_id.as_deref(),
            rewritten_body,
        )
        .await
    {
        Ok(retry_response) => Ok((retry_response, session_id)),
        Err(error) => {
            target.close_legacy_session(session_id.as_deref()).await;
            Err(error)
        }
    }
}
