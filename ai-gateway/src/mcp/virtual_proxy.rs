use std::{collections::HashSet, sync::Arc, time::Instant};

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
        IngestionMode, McpCapability, McpCredentialStatus, McpRemoteServerTarget,
        McpResolvedContext, McpVirtualServerTarget, McpVirtualSourceTarget,
    },
};

use super::{
    errors::{
        CredentialErrorReason, ForwardedResponseHeaders, ToolRejection, UpstreamCredentialContext,
        accepted_response, buffered_mcp_response, build_discover_result, build_initialize_result,
        json_mcp_response, mcp_http_error, missing_credential_instruction_hint,
        resolution_error_response, upstream_credential_error_response,
    },
    legacy_session::{
        EphemeralLegacyTarget, LegacyInitError, LegacySessionGuard, is_legacy_protocol_rejection,
    },
    protocol::{
        JSONRPC_METHOD_NOT_FOUND, MCP_LEGACY_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION,
        McpProtocolEra, ParsedMcpRequest, empty_list_result, jsonrpc_error, jsonrpc_result,
        rewrite_tools_call_name,
    },
    proxy::{
        ForwardMode, McpPostHeaders, UpstreamBody, build_mcp_post_headers, delivery_deadline,
        forward_mcp_request, is_sse_content_type, missing_credential_response,
        read_buffered_payload, send_upstream, tool_rejection_response, validate_upstream_url,
    },
};

const MAX_VIRTUAL_TOOLS_LIST_PAGES: usize = 10;

type HttpErr = (StatusCode, &'static str, &'static str);

enum SourceToolsError {
    AuthRejected(StatusCode),
    NeedsLegacyFallback,
    Http(HttpErr),
}

impl From<LegacyInitError> for SourceToolsError {
    fn from(err: LegacyInitError) -> Self {
        match err {
            LegacyInitError::AuthRejected(status) => Self::AuthRejected(status),
            LegacyInitError::Http(s, c, m) => Self::Http((s, c, m)),
        }
    }
}

struct VirtualCtx<'a> {
    inference: &'a InferenceService,
    incoming_headers: &'a HeaderMap,
    resolved: &'a McpResolvedContext,
    server: &'a McpVirtualServerTarget,
}

#[expect(
    clippy::too_many_arguments,
    reason = "entry point from proxy.rs carrying resolved virtual target, reservation, and correlation"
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
    VirtualCtx {
        inference,
        incoming_headers,
        resolved,
        server: virtual_server,
    }
    .handle_post(parsed, request_bytes, reservation, correlation)
    .await
}

impl<'a> VirtualCtx<'a> {
    fn eligible_sources(&self) -> Vec<(&'a McpVirtualSourceTarget, Arc<HashSet<String>>)> {
        let lower_virtual = self.server.name().to_lowercase();
        let policy = self.resolved.tool_policy();
        self.server
            .sources()
            .iter()
            .filter(|source| !source.server().is_disabled(McpCapability::Tools))
            .filter_map(|source| {
                let allowed: HashSet<String> = source
                    .tools()
                    .iter()
                    .filter(|tool| {
                        policy.allows_tool(
                            &lower_virtual,
                            &format!("{}__{tool}", source.server().name()),
                        )
                    })
                    .cloned()
                    .collect();
                (!allowed.is_empty()).then(|| (source, Arc::new(allowed)))
            })
            .collect()
    }

    fn synthetic_init_result(&self, is_discover: bool) -> Value {
        let hints: Vec<String> = self
            .eligible_sources()
            .into_iter()
            .filter(|(s, _)| s.server().credential_status() != McpCredentialStatus::Ready)
            .map(|(s, _)| missing_credential_instruction_hint(s.server()))
            .collect();
        let has_missing_auth = !hints.is_empty();
        let instructions = match (self.server.instructions(), has_missing_auth) {
            (Some(text), false) => Some(text.to_owned()),
            (None, false) => None,
            (Some(text), true) => Some(format!("{text}\n\n{}", hints.join("\n"))),
            (None, true) => Some(hints.join("\n")),
        };
        let mut capabilities = Map::new();
        capabilities.insert("tools".into(), json!({}));
        if is_discover {
            build_discover_result(
                self.server.name(),
                capabilities,
                instructions.as_deref(),
                has_missing_auth,
            )
        } else {
            build_initialize_result(self.server.name(), capabilities, instructions.as_deref())
        }
    }

    async fn handle_post(
        &self,
        parsed: ParsedMcpRequest,
        request_bytes: usize,
        reservation: MemoryReservation,
        correlation: &mut RequestCorrelation,
    ) -> Response {
        if parsed.is_notification() {
            return accepted_response(parsed.protocol_version, None);
        }
        let req_id = parsed.id.clone().unwrap_or(Value::Null);
        let (era, version) = (parsed.era, parsed.protocol_version);

        match parsed.method.as_str() {
            "server/discover" | "initialize" => {
                let result = self.synthetic_init_result(parsed.method == "server/discover");
                ok_jsonrpc(&req_id, &result, version)
            }
            "ping" => ok_jsonrpc(&req_id, &json!({}), version),
            "prompts/list" => ok_jsonrpc(&req_id, &empty_list_result("prompts", era), version),
            "resources/list" => ok_jsonrpc(&req_id, &empty_list_result("resources", era), version),
            "resources/templates/list" => ok_jsonrpc(
                &req_id,
                &empty_list_result("resourceTemplates", era),
                version,
            ),
            "prompts/get" => method_not_found(
                &req_id,
                "Method not found: prompts capability is not supported on virtual MCP servers",
                version,
            ),
            "resources/read" | "resources/subscribe" | "resources/unsubscribe" => method_not_found(
                &req_id,
                "Method not found: resources capability is not supported on virtual MCP servers",
                version,
            ),
            "tools/list" => {
                self.handle_tools_list(&req_id, era, version, reservation, correlation)
                    .await
            }
            "tools/call" => {
                self.handle_tools_call(parsed, request_bytes, reservation, correlation)
                    .await
            }
            method => method_not_found(
                &req_id,
                &format!("Method not found: '{method}' is not supported on virtual MCP servers"),
                version,
            ),
        }
    }

    async fn handle_tools_list(
        &self,
        req_id: &Value,
        era: McpProtocolEra,
        version: Option<&'static str>,
        mut reservation: MemoryReservation,
        correlation: &mut RequestCorrelation,
    ) -> Response {
        let sources = self.eligible_sources();
        if sources.is_empty() {
            return ok_jsonrpc(req_id, &empty_list_result("tools", era), version);
        }

        let (ready, unauthed): (Vec<_>, Vec<_>) = sources
            .into_iter()
            .partition(|(s, _)| s.server().credential_status() == McpCredentialStatus::Ready);

        if ready.is_empty()
            && let Some((first, _)) = unauthed.first()
        {
            return upstream_credential_error_response(
                &UpstreamCredentialContext {
                    server: first.server(),
                    request_id: req_id,
                    method: "tools/list",
                    era,
                    protocol_version: version,
                    reason: CredentialErrorReason::Missing,
                },
                correlation,
            )
            .1;
        }

        let started = Instant::now();
        let execution_limits = self.inference.mcp_execution_limits();
        let ready_servers: Vec<&McpRemoteServerTarget> =
            ready.iter().map(|(source, _)| source.server()).collect();
        let outcomes = self
            .fetch_ready_sources(ready, era, started, execution_limits.max_execution_time)
            .await;

        let merged = match merge_source_tool_outcomes(&ready_servers, outcomes, &mut reservation) {
            Ok(merged) => merged,
            Err(MergeOutcomesError::Capacity) => {
                return mcp_http_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "capacity",
                    "Gateway is at capacity",
                    correlation,
                );
            }
            Err(MergeOutcomesError::AllAuthRejected(server, status)) => {
                return upstream_credential_error_response(
                    &UpstreamCredentialContext {
                        server,
                        request_id: req_id,
                        method: "tools/list",
                        era,
                        protocol_version: version,
                        reason: CredentialErrorReason::UpstreamRejected(status),
                    },
                    correlation,
                )
                .1;
            }
            Err(MergeOutcomesError::AllHttpFailed((status, code, msg))) => {
                return mcp_http_error(status, code, msg, correlation);
            }
        };

        let is_partial = !unauthed.is_empty() || merged.succeeded < ready_servers.len();
        self.serialize_tools_list_response(
            req_id,
            era,
            version,
            merged.tools,
            merged.bytes,
            is_partial,
            started,
            execution_limits,
            reservation,
            correlation,
        )
        .await
    }

    async fn fetch_ready_sources(
        &self,
        ready: Vec<(&'a McpVirtualSourceTarget, Arc<HashSet<String>>)>,
        era: McpProtocolEra,
        started: Instant,
        max_execution_time: std::time::Duration,
    ) -> Vec<Result<(Vec<Value>, usize), SourceToolsError>> {
        join_all(ready.into_iter().map(|(source, allowed)| async move {
            let url = validate_upstream_url(self.inference, source.server().url()).map_err(
                |(code, msg)| SourceToolsError::Http((StatusCode::BAD_GATEWAY, code, msg)),
            )?;
            let target = EphemeralLegacyTarget {
                inference: self.inference,
                incoming_headers: self.incoming_headers,
                server: source.server(),
                url: &url,
                started,
                max_execution_time,
            };
            fetch_source_tools(&target, allowed, era).await
        }))
        .await
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "serializes and streams the merged tools/list payload under its memory reservation"
    )]
    async fn serialize_tools_list_response(
        &self,
        req_id: &Value,
        era: McpProtocolEra,
        version: Option<&'static str>,
        merged_tools: Vec<Value>,
        merged_bytes: usize,
        is_partial: bool,
        started: Instant,
        execution_limits: crate::config::ExecutionLimits,
        reservation: MemoryReservation,
        correlation: &RequestCorrelation,
    ) -> Response {
        let req_id_owned = req_id.clone();
        let (serialized, reservation) = match self
            .inference
            .run_cpu(
                CpuJob::ParseRequest,
                CpuClass::Standard,
                merged_bytes,
                move || {
                    let mut result = Map::new();
                    if era == McpProtocolEra::Modern {
                        result.insert("resultType".into(), json!("complete"));
                        if is_partial {
                            result.insert("ttlMs".into(), json!(0));
                            result.insert("cacheScope".into(), json!("private"));
                        }
                    }
                    result.insert("tools".into(), Value::Array(merged_tools));
                    let payload = jsonrpc_result(&req_id_owned, &Value::Object(result));
                    (serde_json::to_vec(&payload), reservation)
                },
            )
            .await
        {
            Ok((Ok(bytes), reservation)) => (bytes, reservation),
            Ok((Err(_), _)) => {
                return mcp_http_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "serialization_error",
                    "Could not serialize virtual MCP tools/list response",
                    correlation,
                );
            }
            Err(error) => return resolution_error_response(error, correlation),
        };

        let deadline = delivery_deadline(started, execution_limits);
        buffered_mcp_response(
            StatusCode::OK,
            serialized,
            ForwardedResponseHeaders {
                content_type: Some(axum::http::HeaderValue::from_static("application/json")),
                retry_after: None,
                allow: None,
                protocol_version: version,
                session_id: None,
            },
            deadline,
            execution_limits.stall_timeout,
            reservation,
        )
    }

    async fn handle_tools_call(
        &self,
        mut parsed: ParsedMcpRequest,
        request_bytes: usize,
        reservation: MemoryReservation,
        correlation: &mut RequestCorrelation,
    ) -> Response {
        if !self
            .resolved
            .tool_policy()
            .allows_call(self.server.name(), parsed.target_name.as_deref())
        {
            return tool_rejection_response(
                self.inference,
                self.resolved,
                &mut parsed,
                ToolRejection::NotAllowed,
                correlation,
            );
        }

        let Some((source, tool_name)) = parsed
            .target_name
            .as_deref()
            .and_then(|name| self.server.find_source_for_tool(name))
        else {
            return tool_rejection_response(
                self.inference,
                self.resolved,
                &mut parsed,
                ToolRejection::NotFound,
                correlation,
            );
        };
        let tool_name = tool_name.to_owned();

        if source.server().credential_status() != McpCredentialStatus::Ready {
            return missing_credential_response(
                self.inference,
                self.resolved,
                source.server(),
                &mut parsed,
                correlation,
            );
        }

        if self.resolved.ingestion_mode() != IngestionMode::Full {
            parsed.drop_params_raw();
        }
        let raw_body = parsed.take_raw_body();
        let rewrite_name = tool_name.clone();
        let (rewritten_body, reservation) = match self
            .inference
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
            Ok((Some(chunks), reservation)) => (UpstreamBody::Spliced(chunks), reservation),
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
            self.inference,
            self.incoming_headers,
            self.resolved,
            source.server(),
            parsed,
            rewritten_body,
            ForwardMode::VirtualToolCall {
                upstream_tool_name: &tool_name,
            },
            reservation,
            correlation,
        )
        .await
    }
}

struct MergedTools {
    tools: Vec<Value>,
    bytes: usize,
    succeeded: usize,
}

enum MergeOutcomesError<'a> {
    Capacity,
    AllAuthRejected(&'a McpRemoteServerTarget, StatusCode),
    AllHttpFailed(HttpErr),
}

fn merge_source_tool_outcomes<'a>(
    ready_servers: &[&'a McpRemoteServerTarget],
    outcomes: Vec<Result<(Vec<Value>, usize), SourceToolsError>>,
    reservation: &mut MemoryReservation,
) -> Result<MergedTools, MergeOutcomesError<'a>> {
    let (mut tools, mut bytes, mut succeeded) = (Vec::new(), 0usize, 0usize);
    let mut seen_names = HashSet::new();
    let mut first_auth: Option<(&'a McpRemoteServerTarget, StatusCode)> = None;
    let mut first_http: Option<HttpErr> = None;

    for (server, outcome) in ready_servers.iter().zip(outcomes) {
        match outcome {
            Ok((source_tools, estimated_bytes)) => {
                reservation
                    .try_reserve_additional(estimated_bytes, "mcp_virtual_tools_list")
                    .map_err(|_| MergeOutcomesError::Capacity)?;
                succeeded += 1;
                bytes = bytes.saturating_add(estimated_bytes);
                for tool in source_tools {
                    if let Some(name) = tool.get("name").and_then(Value::as_str)
                        && seen_names.insert(name.to_owned())
                    {
                        tools.push(tool);
                    }
                }
            }
            Err(SourceToolsError::AuthRejected(status)) => {
                first_auth.get_or_insert((*server, status));
            }
            Err(SourceToolsError::NeedsLegacyFallback) => {
                first_http.get_or_insert((
                    StatusCode::BAD_GATEWAY,
                    "upstream_protocol_error",
                    "Upstream MCP server rejected protocol negotiation",
                ));
            }
            Err(SourceToolsError::Http(err)) => {
                first_http.get_or_insert(err);
            }
        }
    }

    if succeeded == 0 {
        if let Some((server, status)) = first_auth {
            return Err(MergeOutcomesError::AllAuthRejected(server, status));
        }
        if let Some(err) = first_http {
            return Err(MergeOutcomesError::AllHttpFailed(err));
        }
    }

    Ok(MergedTools {
        tools,
        bytes,
        succeeded,
    })
}

async fn fetch_source_tools(
    target: &EphemeralLegacyTarget<'_>,
    allowed: Arc<HashSet<String>>,
    client_era: McpProtocolEra,
) -> Result<(Vec<Value>, usize), SourceToolsError> {
    let mut reservation = target
        .inference
        .try_reserve_memory("mcp_virtual_tools_list")
        .map_err(|_| {
            SourceToolsError::Http((
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            ))
        })?;

    let (mut era, mut legacy_guard, mut used_fallback) = (client_era, None, false);
    let (mut collected, mut collected_bytes, mut seen_names, mut seen_cursors) =
        (Vec::new(), 0usize, HashSet::new(), HashSet::new());
    let mut cursor: Option<String> = None;

    for page in 1..=MAX_VIRTUAL_TOOLS_LIST_PAGES {
        let allow_fallback = page == 1 && !used_fallback;
        let mut result = fetch_tools_page(
            target,
            page,
            cursor.as_deref(),
            Arc::clone(&allowed),
            era,
            legacy_guard.as_ref().map(LegacySessionGuard::session_id),
            allow_fallback,
            &mut reservation,
        )
        .await;

        if matches!(result, Err(SourceToolsError::NeedsLegacyFallback)) && allow_fallback {
            used_fallback = true;
            legacy_guard = target.init_session(&mut reservation).await?;
            era = McpProtocolEra::Legacy;
            result = fetch_tools_page(
                target,
                page,
                cursor.as_deref(),
                Arc::clone(&allowed),
                McpProtocolEra::Legacy,
                legacy_guard.as_ref().map(LegacySessionGuard::session_id),
                false,
                &mut reservation,
            )
            .await;
        }

        let (tools, page_bytes, next_cursor) = match result {
            Ok(data) => data,
            Err(err) => {
                if let Some(guard) = legacy_guard {
                    guard.close().await;
                }
                return Err(err);
            }
        };

        let mut kept_on_page = 0usize;
        for tool in tools {
            if let Some(name) = tool.get("name").and_then(Value::as_str)
                && seen_names.insert(name.to_owned())
            {
                kept_on_page += 1;
                collected.push(tool);
            }
        }
        if kept_on_page > 0 {
            collected_bytes = collected_bytes.saturating_add(page_bytes);
        }
        match next_cursor {
            Some(next) if !next.is_empty() && seen_cursors.insert(next.clone()) => {
                cursor = Some(next);
            }
            _ => break,
        }
    }

    if let Some(guard) = legacy_guard {
        guard.close().await;
    }
    Ok((collected, collected_bytes))
}

#[expect(
    clippy::too_many_arguments,
    reason = "fetches one tools/list page with cursor, era, session, and shared memory reservation"
)]
async fn fetch_tools_page(
    target: &EphemeralLegacyTarget<'_>,
    page: usize,
    cursor: Option<&str>,
    allowed: Arc<HashSet<String>>,
    era: McpProtocolEra,
    session_id: Option<&str>,
    allow_fallback: bool,
    reservation: &mut MemoryReservation,
) -> Result<(Vec<Value>, usize, Option<String>), SourceToolsError> {
    let remaining = target
        .max_execution_time
        .saturating_sub(target.started.elapsed());
    if remaining.is_zero() {
        return Err(SourceToolsError::Http((
            StatusCode::GATEWAY_TIMEOUT,
            "upstream_timeout",
            "Upstream MCP server timed out",
        )));
    }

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
        json!({ "jsonrpc": "2.0", "id": page, "method": "tools/list", "params": params })
            .to_string(),
    );
    let protocol_version = match era {
        McpProtocolEra::Modern => MCP_PROTOCOL_VERSION,
        McpProtocolEra::Legacy => MCP_LEGACY_PROTOCOL_VERSION,
    };
    let headers = build_mcp_post_headers(
        target.incoming_headers,
        &McpPostHeaders {
            era,
            protocol_version: Some(protocol_version),
            method: Some("tools/list"),
            target_name: None,
            session_id,
            forward_mcp_params: false,
            inherit_accept: false,
        },
        target.server,
        target.inference.hop_token(),
    );
    let resp = send_upstream(
        target.inference,
        reqwest::Method::POST,
        target.url.clone(),
        headers,
        Some(body.into()),
        remaining,
    )
    .await
    .map_err(SourceToolsError::Http)?;

    let status = resp.status();
    if allow_fallback && matches!(status, StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND) {
        return Err(classify_tools_list_fallback_error(target, status, resp, reservation).await);
    }
    target.check_status(
        status,
        "Upstream MCP server returned an error while listing tools",
    )?;

    let is_sse = is_sse_content_type(resp.headers());
    let expected_id = Value::from(page);
    let read_budget = target
        .max_execution_time
        .saturating_sub(target.started.elapsed());
    let bytes = read_buffered_payload(
        target.inference,
        resp,
        is_sse,
        Some(&expected_id),
        read_budget,
        reservation,
    )
    .await
    .map_err(SourceToolsError::Http)?;

    let source_name = target.server.name().to_owned();
    let page_len = bytes.len();
    target
        .inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            page_len,
            move || parse_tools_page(&bytes, &source_name, &allowed, allow_fallback),
        )
        .await
        .map_err(|_| {
            SourceToolsError::Http((
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            ))
        })?
}

async fn classify_tools_list_fallback_error(
    target: &EphemeralLegacyTarget<'_>,
    status: StatusCode,
    resp: reqwest::Response,
    reservation: &mut MemoryReservation,
) -> SourceToolsError {
    let is_sse = is_sse_content_type(resp.headers());
    let read_budget = target
        .max_execution_time
        .saturating_sub(target.started.elapsed());
    let err_bytes = read_buffered_payload(
        target.inference,
        resp,
        is_sse,
        None,
        read_budget,
        reservation,
    )
    .await
    .unwrap_or_default();
    if is_legacy_protocol_rejection(status, &err_bytes) {
        return SourceToolsError::NeedsLegacyFallback;
    }
    SourceToolsError::Http((
        StatusCode::BAD_GATEWAY,
        "upstream_error",
        "Upstream MCP server returned an error while listing tools",
    ))
}

fn parse_tools_page(
    bytes: &[u8],
    source_name: &str,
    allowed_tools: &HashSet<String>,
    allow_fallback: bool,
) -> Result<(Vec<Value>, usize, Option<String>), SourceToolsError> {
    let invalid = || {
        SourceToolsError::Http((
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid tools/list response",
        ))
    };
    let mut payload: Value = serde_json::from_slice(bytes).map_err(|_| invalid())?;
    if allow_fallback && is_legacy_protocol_rejection(StatusCode::OK, bytes) {
        return Err(SourceToolsError::NeedsLegacyFallback);
    }
    let result = payload
        .get_mut("result")
        .and_then(Value::as_object_mut)
        .ok_or_else(invalid)?;
    let next_cursor = result
        .get("nextCursor")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    let raw_tools = result
        .get_mut("tools")
        .and_then(Value::as_array_mut)
        .ok_or_else(invalid)?;

    let tools: Vec<Value> = raw_tools
        .drain(..)
        .filter_map(|mut tool| {
            let obj = tool.as_object_mut()?;
            let name = obj.get("name")?.as_str()?;
            if !allowed_tools.contains(name) {
                return None;
            }
            obj.insert(
                "name".into(),
                Value::String(format!("{source_name}__{name}")),
            );
            Some(tool)
        })
        .collect();
    let kept_bytes = if tools.is_empty() { 0 } else { bytes.len() };

    Ok((tools, kept_bytes, next_cursor))
}

fn ok_jsonrpc(req_id: &Value, result: &Value, version: Option<&'static str>) -> Response {
    json_mcp_response(StatusCode::OK, jsonrpc_result(req_id, result), version)
}

fn method_not_found(req_id: &Value, message: &str, version: Option<&'static str>) -> Response {
    json_mcp_response(
        StatusCode::OK,
        jsonrpc_error(req_id, JSONRPC_METHOD_NOT_FOUND, message, None),
        version,
    )
}
