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
        CredentialErrorReason, ToolRejection, UpstreamCredentialContext, accepted_response,
        build_discover_result, build_initialize_result, json_mcp_response, mcp_http_error,
        missing_credential_instruction_hint, resolution_error_response,
        upstream_credential_error_response,
    },
    legacy_session::{EphemeralLegacyTarget, LegacyInitError},
    protocol::{
        JSONRPC_METHOD_NOT_FOUND, MCP_LEGACY_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION,
        McpProtocolEra, ParsedMcpRequest, empty_list_result, jsonrpc_error, jsonrpc_result,
        rewrite_tools_call_name,
    },
    proxy::{
        ForwardMode, McpPostHeaders, UpstreamBody, build_mcp_post_headers, forward_mcp_request,
        is_sse_content_type, missing_credential_response, read_buffered_payload, send_upstream,
        tool_rejection_response, validate_upstream_url,
    },
};

const MAX_VIRTUAL_TOOLS_LIST_PAGES: usize = 10;
const JSONRPC_SESSION_NOT_FOUND: i64 = -32000;
const JSONRPC_UNSUPPORTED_PROTOCOL_VERSION: i64 = -32022;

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
    fn eligible_sources(&self) -> Vec<(&'a McpVirtualSourceTarget, HashSet<String>)> {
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
                (!allowed.is_empty()).then_some((source, allowed))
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
                drop(reservation);
                self.handle_tools_list(&req_id, era, version, correlation)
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
        let max_execution_time = self.inference.mcp_execution_limits().max_execution_time;
        let outcomes = join_all(ready.iter().map(|(source, allowed)| {
            let allowed = Arc::new(allowed.clone());
            async move {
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
            }
        }))
        .await;

        let (mut merged_tools, mut succeeded) = (Vec::new(), 0usize);
        let mut first_auth: Option<(&McpRemoteServerTarget, StatusCode)> = None;
        let mut first_http: Option<HttpErr> = None;

        for ((source, _), outcome) in ready.iter().zip(outcomes) {
            match outcome {
                Ok(tools) => {
                    succeeded += 1;
                    merged_tools.extend(tools);
                }
                Err(SourceToolsError::AuthRejected(status)) => {
                    first_auth.get_or_insert_with(|| (source.server(), status));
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
            if let Some((status, code, msg)) = first_http {
                return mcp_http_error(status, code, msg, correlation);
            }
        }

        let mut result = Map::new();
        if era == McpProtocolEra::Modern {
            result.insert("resultType".into(), json!("complete"));
            if !unauthed.is_empty() || succeeded < ready.len() {
                result.insert("ttlMs".into(), json!(0));
                result.insert("cacheScope".into(), json!("private"));
            }
        }
        result.insert("tools".into(), Value::Array(merged_tools));
        ok_jsonrpc(req_id, &Value::Object(result), version)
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

async fn fetch_source_tools(
    target: &EphemeralLegacyTarget<'_>,
    allowed: Arc<HashSet<String>>,
    client_era: McpProtocolEra,
) -> Result<Vec<Value>, SourceToolsError> {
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

    let (mut era, mut legacy_sid, mut used_fallback) = (client_era, None, false);
    let (mut collected, mut seen_names, mut seen_cursors) =
        (Vec::new(), HashSet::new(), HashSet::new());
    let mut cursor: Option<String> = None;

    for page in 1..=MAX_VIRTUAL_TOOLS_LIST_PAGES {
        let allow_fallback = page == 1 && !used_fallback;
        let mut result = fetch_tools_page(
            target,
            page,
            cursor.as_deref(),
            Arc::clone(&allowed),
            era,
            legacy_sid.as_deref(),
            allow_fallback,
            &mut reservation,
        )
        .await;

        if matches!(result, Err(SourceToolsError::NeedsLegacyFallback)) && allow_fallback {
            used_fallback = true;
            legacy_sid = target.init_session(&mut reservation).await?;
            era = McpProtocolEra::Legacy;
            result = fetch_tools_page(
                target,
                page,
                cursor.as_deref(),
                Arc::clone(&allowed),
                McpProtocolEra::Legacy,
                legacy_sid.as_deref(),
                false,
                &mut reservation,
            )
            .await;
        }

        let (tools, next_cursor) = match result {
            Ok(data) => data,
            Err(err) => {
                target.close_session(legacy_sid.as_deref()).await;
                return Err(err);
            }
        };

        for tool in tools {
            if let Some(name) = tool.get("name").and_then(Value::as_str)
                && seen_names.insert(name.to_owned())
            {
                collected.push(tool);
            }
        }
        match next_cursor {
            Some(next) if !next.is_empty() && seen_cursors.insert(next.clone()) => {
                cursor = Some(next);
            }
            _ => break,
        }
    }

    target.close_session(legacy_sid.as_deref()).await;
    Ok(collected)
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
) -> Result<(Vec<Value>, Option<String>), SourceToolsError> {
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
        return Err(SourceToolsError::NeedsLegacyFallback);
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

fn parse_tools_page(
    bytes: &[u8],
    source_name: &str,
    allowed_tools: &HashSet<String>,
    allow_fallback: bool,
) -> Result<(Vec<Value>, Option<String>), SourceToolsError> {
    let invalid = || {
        SourceToolsError::Http((
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid tools/list response",
        ))
    };
    let mut payload: Value = serde_json::from_slice(bytes).map_err(|_| invalid())?;
    if allow_fallback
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

    let tools = raw_tools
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

    Ok((tools, next_cursor))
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
