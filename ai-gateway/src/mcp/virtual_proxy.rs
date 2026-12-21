use std::{collections::HashSet, sync::Arc, time::Instant};

use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::Response,
};
use futures_util::future::join_all;
use serde_json::{Map, Value, json, value::RawValue};
use sha2::{Digest, Sha256};

use crate::{
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob},
    inference::{InferenceService, MemoryReservation},
    observability::Wait,
    resolution::{
        IngestionMode, McpCapability, McpCredentialStatus, McpRemoteServerTarget,
        McpResolvedContext, McpVirtualServerTarget, McpVirtualSourceTarget,
    },
};

use super::{
    errors::{
        CredentialErrorReason, ForwardedResponseHeaders, PENDING_AUTH_SESSION_ID, ToolRejection,
        UpstreamCredentialContext, accepted_response, buffered_mcp_response, build_discover_result,
        build_initialize_result, json_mcp_response, mcp_http_error,
        missing_credential_instruction_hint, resolution_error_response,
        upstream_credential_error_response,
    },
    legacy_session::{
        EphemeralLegacyTarget, LegacyInitError, LegacySessionGuard, invalid_session_response,
        is_legacy_protocol_rejection,
    },
    protocol::{
        JSONRPC_METHOD_NOT_FOUND, MCP_LEGACY_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION,
        MCP_SESSION_ID_HEADER, McpProtocolEra, ParsedMcpRequest, empty_list_result, jsonrpc_error,
        jsonrpc_result, rewrite_tools_call_name,
    },
    proxy::{
        ForwardMode, MAX_MCP_RESPONSE_BYTES, McpPostHeaders, UpstreamBody, build_mcp_post_headers,
        delivery_deadline, forward_mcp_request, is_sse_content_type, missing_credential_response,
        read_buffered_payload, send_upstream, tool_rejection_response, validate_upstream_url,
    },
};

// Matches `MAX_PAGES` in web's `gatewayMcpToolCatalogService.ts`, so every
// allowlisted tool picked in the UI falls within the same pagination bound.
const MAX_VIRTUAL_TOOLS_LIST_PAGES: usize = 10;
const MAX_VIRTUAL_CURSOR_BYTES: usize = 64 * 1024;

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
                        let qualified = format!("{}__{tool}", source.server().name());
                        policy.allows_tool(&lower_virtual, &qualified)
                            && self.server.find_source_for_tool(&qualified).is_some_and(
                                |(owner, _)| owner.server().id() == source.server().id(),
                            )
                    })
                    .cloned()
                    .collect();
                (!allowed.is_empty()).then(|| (source, Arc::new(allowed)))
            })
            .collect()
    }

    fn has_missing_eligible_auth(&self) -> bool {
        self.eligible_sources()
            .into_iter()
            .any(|(s, _)| s.server().credential_status() != McpCredentialStatus::Ready)
    }

    fn synthetic_init_result(&self, is_discover: bool) -> (Value, bool) {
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
        let result = if is_discover {
            build_discover_result(self.server.name(), capabilities, instructions.as_deref())
        } else {
            build_initialize_result(self.server.name(), capabilities, instructions.as_deref())
        };
        (result, has_missing_auth)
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

        if era == McpProtocolEra::Legacy
            && parsed.method != "initialize"
            && parsed.session_id.as_deref() == Some(PENDING_AUTH_SESSION_ID)
            && !self.has_missing_eligible_auth()
        {
            return invalid_session_response(parsed.id.as_ref(), version);
        }

        match parsed.method.as_str() {
            "server/discover" | "initialize" => {
                let (result, has_missing_auth) =
                    self.synthetic_init_result(parsed.method == "server/discover");
                let mut response = ok_jsonrpc(&req_id, &result, version);
                if parsed.method == "initialize"
                    && era == McpProtocolEra::Legacy
                    && has_missing_auth
                {
                    response.headers_mut().insert(
                        HeaderName::from_static(MCP_SESSION_ID_HEADER),
                        HeaderValue::from_static(PENDING_AUTH_SESSION_ID),
                    );
                }
                response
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
                self.handle_tools_list(
                    &req_id,
                    era,
                    version,
                    parsed.client_capabilities_json.as_deref(),
                    reservation,
                    correlation,
                )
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
        client_capabilities: Option<&RawValue>,
        mut reservation: MemoryReservation,
        correlation: &mut RequestCorrelation,
    ) -> Response {
        let sources = self.eligible_sources();
        if sources.is_empty() {
            let envelope = jsonrpc_result(req_id, &empty_list_result("tools", era));
            let estimated_bytes = serialized_json_len(&envelope);
            return self
                .deliver_tools_list(
                    envelope,
                    version,
                    estimated_bytes,
                    Instant::now(),
                    self.inference.mcp_execution_limits(),
                    reservation,
                    correlation,
                )
                .await;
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
            .fetch_ready_sources(
                ready,
                era,
                client_capabilities,
                started,
                execution_limits.max_execution_time,
            )
            .await;
        let obs = correlation.observation();
        obs.record_wait(Wait::ProviderHeaders, started.elapsed());

        let mut envelope = jsonrpc_result(req_id, &empty_list_result("tools", era));
        let envelope_bytes = serialized_json_len(&envelope);
        let (tools, total_bytes) = match merge_source_tool_outcomes(
            &ready_servers,
            outcomes,
            envelope_bytes,
            &mut reservation,
        ) {
            Ok(merged) => merged,
            Err(MergeOutcomesError::PayloadTooLarge) => {
                return mcp_http_error(
                    StatusCode::BAD_GATEWAY,
                    "upstream_response_too_large",
                    "Virtual MCP server tools/list response exceeded size limit",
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

        if let Some(result_obj) = envelope.get_mut("result").and_then(Value::as_object_mut) {
            result_obj.insert("tools".into(), Value::Array(tools));
        }
        self.deliver_tools_list(
            envelope,
            version,
            total_bytes,
            started,
            execution_limits,
            reservation,
            correlation,
        )
        .await
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "serializes and delivers merged virtual tools/list response with reservation"
    )]
    async fn deliver_tools_list(
        &self,
        envelope: Value,
        version: Option<&'static str>,
        estimated_bytes: usize,
        started: Instant,
        execution_limits: crate::config::ExecutionLimits,
        reservation: MemoryReservation,
        correlation: &RequestCorrelation,
    ) -> Response {
        let (serialized, reservation) = match self
            .inference
            .run_cpu(
                CpuJob::ParseRequest,
                CpuClass::Standard,
                estimated_bytes,
                move || (serde_json::to_vec(&envelope).ok(), reservation),
            )
            .await
        {
            Ok((Some(bytes), reservation)) if bytes.len() <= MAX_MCP_RESPONSE_BYTES => {
                (bytes, reservation)
            }
            Ok((Some(_), _)) => {
                return mcp_http_error(
                    StatusCode::BAD_GATEWAY,
                    "upstream_response_too_large",
                    "Virtual MCP server tools/list response exceeded size limit",
                    correlation,
                );
            }
            Ok((None, _)) => {
                return mcp_http_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "serialization_error",
                    "Failed to serialize virtual MCP server tools/list response",
                    correlation,
                );
            }
            Err(error) => return resolution_error_response(error, correlation),
        };
        let forwarded_headers = ForwardedResponseHeaders {
            content_type: Some(HeaderValue::from_static("application/json")),
            retry_after: None,
            allow: None,
            protocol_version: version,
            session_id: None,
        };
        buffered_mcp_response(
            StatusCode::OK,
            serialized,
            forwarded_headers,
            delivery_deadline(started, execution_limits),
            execution_limits.stall_timeout,
            reservation,
        )
    }

    async fn fetch_ready_sources(
        &self,
        ready: Vec<(&'a McpVirtualSourceTarget, Arc<HashSet<String>>)>,
        era: McpProtocolEra,
        client_capabilities: Option<&RawValue>,
        started: Instant,
        max_execution_time: std::time::Duration,
    ) -> Vec<Result<SourceToolsBatch, SourceToolsError>> {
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
            fetch_source_tools(&target, allowed, era, client_capabilities).await
        }))
        .await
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

struct SourceToolsBatch {
    tools: Vec<(Value, usize)>,
    reservation: MemoryReservation,
}

enum MergeOutcomesError<'a> {
    PayloadTooLarge,
    AllAuthRejected(&'a McpRemoteServerTarget, StatusCode),
    AllHttpFailed(HttpErr),
}

fn merge_source_tool_outcomes<'a>(
    ready_servers: &[&'a McpRemoteServerTarget],
    outcomes: Vec<Result<SourceToolsBatch, SourceToolsError>>,
    envelope_bytes: usize,
    reservation: &mut MemoryReservation,
) -> Result<(Vec<Value>, usize), MergeOutcomesError<'a>> {
    let (mut tools, mut total_bytes, mut succeeded) = (Vec::new(), envelope_bytes, 0usize);
    let mut seen_names = HashSet::new();
    let mut first_auth: Option<(&'a McpRemoteServerTarget, StatusCode)> = None;
    let mut first_http: Option<HttpErr> = None;

    for (server, outcome) in ready_servers.iter().zip(outcomes) {
        match outcome {
            Ok(batch) => {
                reservation.absorb(batch.reservation);
                succeeded += 1;
                for (tool, tool_bytes) in batch.tools {
                    if let Some(name) = tool.get("name").and_then(Value::as_str)
                        && seen_names.insert(name.to_owned())
                    {
                        let comma_byte = usize::from(!tools.is_empty());
                        total_bytes = total_bytes
                            .saturating_add(tool_bytes)
                            .saturating_add(comma_byte);
                        if total_bytes > MAX_MCP_RESPONSE_BYTES {
                            return Err(MergeOutcomesError::PayloadTooLarge);
                        }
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

    Ok((tools, total_bytes))
}

async fn fetch_source_tools(
    target: &EphemeralLegacyTarget<'_>,
    allowed: Arc<HashSet<String>>,
    client_era: McpProtocolEra,
    client_capabilities: Option<&RawValue>,
) -> Result<SourceToolsBatch, SourceToolsError> {
    let capacity_err = |_| {
        SourceToolsError::Http((
            StatusCode::SERVICE_UNAVAILABLE,
            "capacity",
            "Gateway is at capacity",
        ))
    };
    // Start retained permits at zero overhead; each per-page reservation holds
    // the request overhead while fetching and releases immediately after parse.
    let mut retained_reservation = MemoryReservation::from_budget(
        &target.inference.memory_budget(),
        0,
        "mcp_virtual_tools_list",
    )
    .map_err(capacity_err)?;

    let (mut era, mut legacy_guard, mut used_fallback) = (client_era, None, false);
    let (mut collected, mut seen_names) = (Vec::new(), HashSet::new());
    let mut seen_cursors: HashSet<[u8; 32]> = HashSet::new();
    let mut retained_bytes = 0usize;
    let mut cursor: Option<String> = None;

    for page in 1..=MAX_VIRTUAL_TOOLS_LIST_PAGES {
        let mut page_reservation = target
            .inference
            .try_reserve_memory("mcp_virtual_tools_page")
            .map_err(capacity_err)?;
        let allow_fallback = page == 1 && !used_fallback;
        let mut result = fetch_tools_page(
            target,
            page,
            cursor.as_deref(),
            Arc::clone(&allowed),
            era,
            client_capabilities,
            legacy_guard.as_ref().map(LegacySessionGuard::session_id),
            allow_fallback,
            &mut page_reservation,
        )
        .await;

        if matches!(result, Err(SourceToolsError::NeedsLegacyFallback)) && allow_fallback {
            used_fallback = true;
            legacy_guard = target.init_session(&mut page_reservation).await?;
            era = McpProtocolEra::Legacy;
            result = fetch_tools_page(
                target,
                page,
                cursor.as_deref(),
                Arc::clone(&allowed),
                McpProtocolEra::Legacy,
                None,
                legacy_guard.as_ref().map(LegacySessionGuard::session_id),
                false,
                &mut page_reservation,
            )
            .await;
        }
        drop(page_reservation);

        let page_data = match result {
            Ok(data) => data,
            Err(err) => {
                if let Some(guard) = legacy_guard {
                    guard.close().await;
                }
                return Err(err);
            }
        };

        if let Err(err) = append_retained_tools(
            page_data.tools,
            &mut seen_names,
            &mut collected,
            &mut retained_bytes,
            &mut retained_reservation,
        ) {
            if let Some(guard) = legacy_guard {
                guard.close().await;
            }
            return Err(err);
        }
        if collected.len() >= allowed.len() {
            break;
        }
        match next_pagination_cursor(page_data.next_cursor, &mut seen_cursors) {
            Ok(Some(next)) => cursor = Some(next),
            Ok(None) => break,
            Err(err) => {
                if let Some(guard) = legacy_guard {
                    guard.close().await;
                }
                return Err(err);
            }
        }
    }

    if let Some(guard) = legacy_guard {
        guard.close().await;
    }
    Ok(SourceToolsBatch {
        tools: collected,
        reservation: retained_reservation,
    })
}

fn next_pagination_cursor(
    next_cursor: Option<String>,
    seen_cursors: &mut HashSet<[u8; 32]>,
) -> Result<Option<String>, SourceToolsError> {
    let Some(next) = next_cursor.filter(|c| !c.is_empty()) else {
        return Ok(None);
    };
    if next.len() > MAX_VIRTUAL_CURSOR_BYTES {
        return Err(SourceToolsError::Http((
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an oversized pagination cursor",
        )));
    }
    Ok(seen_cursors
        .insert(Sha256::digest(next.as_bytes()).into())
        .then_some(next))
}

fn append_retained_tools(
    page_tools: Vec<(Value, usize)>,
    seen_names: &mut HashSet<String>,
    collected: &mut Vec<(Value, usize)>,
    retained_bytes: &mut usize,
    retained_reservation: &mut MemoryReservation,
) -> Result<(), SourceToolsError> {
    for (tool, tool_bytes) in page_tools {
        if let Some(name) = tool.get("name").and_then(Value::as_str)
            && seen_names.insert(name.to_owned())
        {
            *retained_bytes = retained_bytes.saturating_add(tool_bytes);
            if *retained_bytes > MAX_MCP_RESPONSE_BYTES {
                return Err(SourceToolsError::Http((
                    StatusCode::BAD_GATEWAY,
                    "upstream_response_too_large",
                    "Virtual MCP server tools/list response exceeded size limit",
                )));
            }
            retained_reservation
                .try_reserve_body(*retained_bytes, "mcp_virtual_tools_list")
                .map_err(|_| {
                    SourceToolsError::Http((
                        StatusCode::SERVICE_UNAVAILABLE,
                        "capacity",
                        "Gateway is at capacity",
                    ))
                })?;
            collected.push((tool, tool_bytes));
        }
    }
    Ok(())
}

struct ToolsPage {
    tools: Vec<(Value, usize)>,
    next_cursor: Option<String>,
}

fn build_tools_list_request_body(
    page: usize,
    cursor: Option<&str>,
    era: McpProtocolEra,
    caps_raw: &str,
) -> Bytes {
    let mut out = String::with_capacity(
        128 + cursor.map_or(0, str::len)
            + if era == McpProtocolEra::Modern {
                caps_raw.len()
            } else {
                0
            },
    );
    out.push_str("{\"jsonrpc\":\"2.0\",\"id\":");
    out.push_str(&page.to_string());
    out.push_str(",\"method\":\"tools/list\",\"params\":{");
    let mut has_field = false;
    if let Some(cursor) = cursor
        && let Ok(encoded) = serde_json::to_string(cursor)
    {
        out.push_str("\"cursor\":");
        out.push_str(&encoded);
        has_field = true;
    }
    if era == McpProtocolEra::Modern {
        if has_field {
            out.push(',');
        }
        out.push_str("\"_meta\":{\"io.modelcontextprotocol/protocolVersion\":\"");
        out.push_str(MCP_PROTOCOL_VERSION);
        out.push_str("\",\"io.modelcontextprotocol/clientCapabilities\":");
        out.push_str(caps_raw);
        out.push('}');
    }
    out.push_str("}}");
    Bytes::from(out)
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
    client_capabilities: Option<&RawValue>,
    session_id: Option<&str>,
    allow_fallback: bool,
    reservation: &mut MemoryReservation,
) -> Result<ToolsPage, SourceToolsError> {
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

    let caps_raw = client_capabilities.map_or("{}", RawValue::get);
    let estimated_body_len = 160
        + cursor.map_or(0, |c| c.len().saturating_mul(2))
        + if era == McpProtocolEra::Modern {
            caps_raw.len()
        } else {
            0
        };
    reservation
        .try_reserve_body(estimated_body_len, "mcp_virtual_tools_page")
        .map_err(|_| {
            SourceToolsError::Http((
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            ))
        })?;

    let body = build_tools_list_request_body(page, cursor, era, caps_raw);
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
    parse_tools_page_on_cpu(
        target.inference,
        bytes,
        expected_id,
        source_name,
        allowed,
        allow_fallback,
        reservation,
    )
    .await
}

async fn parse_tools_page_on_cpu(
    inference: &InferenceService,
    bytes: Vec<u8>,
    expected_id: Value,
    source_name: String,
    allowed: Arc<HashSet<String>>,
    allow_fallback: bool,
    reservation: &mut MemoryReservation,
) -> Result<ToolsPage, SourceToolsError> {
    let page_len = bytes.len();
    let page_guard = reservation.split_off(page_len);
    let (parsed, page_guard) = inference
        .run_cpu(
            CpuJob::ParseRequest,
            CpuClass::Standard,
            page_len,
            move || {
                let parsed =
                    parse_tools_page(&bytes, &expected_id, &source_name, &allowed, allow_fallback);
                (parsed, page_guard)
            },
        )
        .await
        .map_err(|_| {
            SourceToolsError::Http((
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            ))
        })?;
    if let Some(page_guard) = page_guard {
        reservation.absorb(page_guard);
    }
    parsed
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

struct JsonByteCounter(usize);

impl std::io::Write for JsonByteCounter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0 = self.0.saturating_add(buf.len());
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn serialized_json_len(value: &Value) -> usize {
    let mut counter = JsonByteCounter(0);
    let _ = serde_json::to_writer(&mut counter, value);
    counter.0
}

fn parse_tools_page(
    bytes: &[u8],
    expected_id: &Value,
    source_name: &str,
    allowed_tools: &HashSet<String>,
    allow_fallback: bool,
) -> Result<ToolsPage, SourceToolsError> {
    let invalid = || {
        SourceToolsError::Http((
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid tools/list response",
        ))
    };
    let mut payload: Value = serde_json::from_slice(bytes).map_err(|_| invalid())?;
    let id_matches_or_null =
        payload.get("id") == Some(expected_id) || payload.get("id") == Some(&Value::Null);
    if allow_fallback && id_matches_or_null && is_legacy_protocol_rejection(StatusCode::OK, bytes) {
        return Err(SourceToolsError::NeedsLegacyFallback);
    }
    if payload.get("id") != Some(expected_id) {
        return Err(invalid());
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

    let tools: Vec<(Value, usize)> = raw_tools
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
            let tool_bytes = serialized_json_len(&tool);
            Some((tool, tool_bytes))
        })
        .collect();

    Ok(ToolsPage { tools, next_cursor })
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
