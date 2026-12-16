use std::borrow::Cow;

use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
};
use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, Visitor},
};
use serde_json::{Map, Value, json, value::RawValue};

use crate::{
    capture::sse::SseDecoder,
    mcp::policy::McpToolPolicySet,
    resolution::{McpCapability, McpServerTarget},
    telemetry::McpObservationKind,
};

pub(crate) const MCP_PROTOCOL_VERSION: &str = "2026-07-28";
pub(crate) const MCP_PROTOCOL_VERSION_HEADER: &str = "mcp-protocol-version";
pub(crate) const MCP_METHOD_HEADER: &str = "mcp-method";
pub(crate) const MCP_NAME_HEADER: &str = "mcp-name";
pub(crate) const MCP_PARAM_HEADER_PREFIX: &str = "mcp-param-";

const META_PROTOCOL_VERSION_KEY: &str = "io.modelcontextprotocol/protocolVersion";

const JSONRPC_INVALID_REQUEST: i64 = -32600;
const JSONRPC_METHOD_NOT_FOUND: i64 = -32601;
pub(crate) const JSONRPC_INVALID_PARAMS: i64 = -32602;
const JSONRPC_INVALID_HEADER_METADATA: i64 = -32020;
const JSONRPC_UNSUPPORTED_PROTOCOL_VERSION: i64 = -32022;

const MAX_TRACE_HEADER_BYTES: usize = 8 * 1024;

#[derive(Debug)]
pub(crate) struct ProtocolRejection {
    pub(crate) status: StatusCode,
    pub(crate) body: Value,
}

impl ProtocolRejection {
    fn jsonrpc(
        status: StatusCode,
        id: &Value,
        code: i64,
        message: &str,
        data: Option<Value>,
    ) -> Self {
        Self {
            status,
            body: jsonrpc_error(id, code, message, data),
        }
    }

    fn unsupported_version(id: &Value, message: &str) -> Self {
        Self::jsonrpc(
            StatusCode::BAD_REQUEST,
            id,
            JSONRPC_UNSUPPORTED_PROTOCOL_VERSION,
            message,
            Some(json!({ "supported": [MCP_PROTOCOL_VERSION] })),
        )
    }
}

#[derive(Deserialize)]
struct JsonRpcEnvelope {
    jsonrpc: Option<Value>,
    id: Option<Value>,
    method: Option<Value>,
    params: Option<Box<RawValue>>,
}

#[derive(Default, Deserialize)]
struct McpParamsHead {
    name: Option<Value>,
    uri: Option<Value>,
    cursor: Option<Value>,
    #[serde(rename = "_meta")]
    meta: Option<Map<String, Value>>,
}

pub(crate) struct ParsedMcpRequest {
    pub(crate) id: Option<Value>,
    pub(crate) method: String,
    pub(crate) target_name: Option<String>,
    pub(crate) has_cursor: bool,
    raw_body: Option<Bytes>,
    params_raw: Option<Box<RawValue>>,
    pub(crate) trace_headers: HeaderMap,
}

impl ParsedMcpRequest {
    pub(crate) fn is_notification(&self) -> bool {
        self.id.is_none()
    }

    pub(crate) fn observation_kind(&self) -> Option<McpObservationKind> {
        match self.method.as_str() {
            "tools/call" => Some(McpObservationKind::Tool),
            "prompts/get" | "resources/read" => Some(McpObservationKind::Span),
            _ => None,
        }
    }

    pub(crate) fn take_params_for_telemetry(&mut self) -> Option<Box<RawValue>> {
        let raw = self.params_raw.take()?;
        (raw.get().len() <= crate::capture::MAX_INPUT_CAPTURE_BYTES).then_some(raw)
    }

    pub(crate) fn drop_params_raw(&mut self) {
        self.params_raw = None;
    }
}

pub(crate) enum CapabilityDecision {
    Forward(Bytes),
    Synthetic(Value),
    DropNotification,
}

pub(crate) fn validate_http_headers(headers: &HeaderMap) -> Result<(), ProtocolRejection> {
    if !is_json_content_type(headers) {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            "Content-Type must be application/json",
            None,
        ));
    }

    if let Some(accept) = headers.get(header::ACCEPT)
        && !accept.to_str().is_ok_and(accept_allows_json)
    {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::NOT_ACCEPTABLE,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            "Accept header must allow application/json",
            None,
        ));
    }

    if let Some(version_header) = single_optional_header(headers, MCP_PROTOCOL_VERSION_HEADER)?
        && version_header != MCP_PROTOCOL_VERSION
    {
        return Err(ProtocolRejection::unsupported_version(
            &Value::Null,
            "Only MCP protocol version 2026-07-28 is supported",
        ));
    }

    Ok(())
}

pub(crate) fn parse_mcp_request(
    headers: &HeaderMap,
    raw_body: Bytes,
) -> Result<ParsedMcpRequest, ProtocolRejection> {
    let trimmed_start = raw_body.iter().find(|byte| !byte.is_ascii_whitespace());
    if trimmed_start == Some(&b'[') {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            "JSON-RPC batch requests are not supported in MCP 2026-07-28",
            None,
        ));
    }
    if trimmed_start != Some(&b'{') {
        let message = if serde_json::from_slice::<Value>(&raw_body).is_ok() {
            "JSON-RPC request must be a JSON object"
        } else {
            "Request body must be valid JSON"
        };
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            message,
            None,
        ));
    }

    let envelope: JsonRpcEnvelope = serde_json::from_slice(&raw_body).map_err(|_| {
        ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            "Request body must be valid JSON",
            None,
        )
    })?;

    let error_id = envelope.id.as_ref().unwrap_or(&Value::Null);
    if envelope.jsonrpc.as_ref().and_then(Value::as_str) != Some("2.0") {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_REQUEST,
            "JSON-RPC request must specify \"jsonrpc\": \"2.0\"",
            None,
        ));
    }

    let Some(method) = envelope
        .method
        .as_ref()
        .and_then(Value::as_str)
        .filter(|method| !method.trim().is_empty())
        .map(str::to_owned)
    else {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_REQUEST,
            "JSON-RPC request must specify a non-empty string \"method\"",
            None,
        ));
    };

    let params_head = match envelope.params.as_deref() {
        Some(raw) => serde_json::from_str::<McpParamsHead>(raw.get()).map_err(|_| {
            ProtocolRejection::jsonrpc(
                StatusCode::BAD_REQUEST,
                error_id,
                JSONRPC_INVALID_PARAMS,
                "Invalid params: must be a JSON object without duplicate metadata fields",
                None,
            )
        })?,
        None => McpParamsHead::default(),
    };
    let target_name = extract_target_name(&method, &params_head);
    let has_cursor = params_head
        .cursor
        .as_ref()
        .and_then(Value::as_str)
        .is_some_and(|cursor| !cursor.is_empty());
    let params_meta = params_head.meta.as_ref();

    validate_protocol_and_metadata_headers(
        headers,
        params_meta,
        &method,
        target_name.as_deref(),
        error_id,
    )?;

    let trace_headers = effective_trace_headers(headers, params_meta);

    Ok(ParsedMcpRequest {
        id: envelope.id,
        method,
        target_name,
        has_cursor,
        raw_body: Some(raw_body),
        params_raw: envelope.params,
        trace_headers,
    })
}

fn validate_protocol_and_metadata_headers(
    headers: &HeaderMap,
    params_meta: Option<&Map<String, Value>>,
    method: &str,
    target_name: Option<&str>,
    error_id: &Value,
) -> Result<(), ProtocolRejection> {
    if method == "initialize" || method == "notifications/initialized" {
        return Err(ProtocolRejection::unsupported_version(
            error_id,
            "Legacy initialize handshake is not supported; use MCP 2026-07-28 with server/discover",
        ));
    }

    let header_version = single_optional_header(headers, MCP_PROTOCOL_VERSION_HEADER)?;
    let meta_version = params_meta
        .and_then(|meta| meta.get(META_PROTOCOL_VERSION_KEY))
        .and_then(Value::as_str);

    if let Some(version) = meta_version
        && version != MCP_PROTOCOL_VERSION
    {
        return Err(ProtocolRejection::unsupported_version(
            error_id,
            "Only MCP protocol version 2026-07-28 is supported",
        ));
    }

    if header_version.is_none() && meta_version.is_none() {
        return Err(ProtocolRejection::unsupported_version(
            error_id,
            "Missing MCP-Protocol-Version: 2026-07-28 header",
        ));
    }

    if let Some(header_method) = single_optional_header(headers, MCP_METHOD_HEADER)?
        && header_method != method
    {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_HEADER_METADATA,
            "Mcp-Method header does not match JSON-RPC method",
            None,
        ));
    }

    if let Some(header_name) = single_optional_header(headers, MCP_NAME_HEADER)?
        && target_name != Some(header_name)
    {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_HEADER_METADATA,
            "Mcp-Name header does not match JSON-RPC target name",
            None,
        ));
    }

    Ok(())
}

enum DisabledAction {
    EmptyList(&'static str),
    MethodNotFound,
    DropNotification,
}

fn method_capability_gate(method: &str) -> Option<(McpCapability, DisabledAction)> {
    use DisabledAction::{DropNotification, EmptyList, MethodNotFound};
    use McpCapability::{Prompts, Resources, Tools};

    match method {
        "tools/list" => Some((Tools, EmptyList("tools"))),
        "tools/call" => Some((Tools, MethodNotFound)),
        "notifications/tools/list_changed" => Some((Tools, DropNotification)),
        "prompts/list" => Some((Prompts, EmptyList("prompts"))),
        "prompts/get" => Some((Prompts, MethodNotFound)),
        "notifications/prompts/list_changed" => Some((Prompts, DropNotification)),
        "resources/list" => Some((Resources, EmptyList("resources"))),
        "resources/templates/list" => Some((Resources, EmptyList("resourceTemplates"))),
        "resources/read" | "resources/subscribe" | "resources/unsubscribe" => {
            Some((Resources, MethodNotFound))
        }
        "notifications/resources/list_changed" | "notifications/resources/updated" => {
            Some((Resources, DropNotification))
        }
        _ => None,
    }
}

pub(crate) fn check_request_capabilities(
    request: &mut ParsedMcpRequest,
    server: &McpServerTarget,
) -> CapabilityDecision {
    if let Some((capability, action)) = method_capability_gate(request.method.as_str())
        && server.is_disabled(capability)
    {
        let response_id = request.id.as_ref().unwrap_or(&Value::Null);
        return match action {
            DisabledAction::EmptyList(field) => {
                CapabilityDecision::Synthetic(jsonrpc_result(response_id, &json!({ field: [] })))
            }
            DisabledAction::MethodNotFound => CapabilityDecision::Synthetic(jsonrpc_error(
                response_id,
                JSONRPC_METHOD_NOT_FOUND,
                &format!(
                    "Method not found: {} capability is disabled for this MCP server",
                    capability.as_str()
                ),
                None,
            )),
            DisabledAction::DropNotification => CapabilityDecision::DropNotification,
        };
    }

    CapabilityDecision::Forward(request.raw_body.take().unwrap_or_default())
}

pub(crate) struct ObservedToolsPage {
    pub(crate) tools: Vec<(String, bool)>,
    pub(crate) is_complete_single_page: bool,
}

pub(crate) struct FilteredBytesOutcome {
    /// `Some(bytes)` only when the payload changed; `None` lets the caller forward original bytes verbatim.
    pub(crate) rewritten_bytes: Option<Vec<u8>>,
    pub(crate) observed_tools: Option<ObservedToolsPage>,
}

pub(crate) fn needs_response_filtering(
    method: &str,
    server: &McpServerTarget,
    tool_policy: &McpToolPolicySet,
) -> bool {
    (method == "server/discover" && server.has_disabled_capabilities())
        || (method == "tools/list" && !tool_policy.is_unrestricted(server.name()))
}

/// Filters upstream JSON-RPC response bytes without building a full `Value` DOM
/// for `tools/list`: borrows each tool element as `&RawValue`, inspects only
/// `name` + `annotations.readOnlyHint`, and copies kept slices verbatim.
pub(crate) fn filter_upstream_json_bytes(
    raw_bytes: &[u8],
    method: &str,
    server: &McpServerTarget,
    tool_policy: &McpToolPolicySet,
    request_has_cursor: bool,
) -> Result<FilteredBytesOutcome, ()> {
    if method == "tools/list" {
        return filter_tools_list_raw(raw_bytes, server, tool_policy, request_has_cursor);
    }

    if method == "server/discover" {
        let mut value: Value = serde_json::from_slice(raw_bytes).map_err(|_| ())?;
        if let Some(capabilities) = value
            .get_mut("result")
            .and_then(Value::as_object_mut)
            .and_then(|result| result.get_mut("capabilities"))
            .and_then(Value::as_object_mut)
        {
            let mut modified = false;
            for cap in McpCapability::ALL {
                if server.is_disabled(cap) && capabilities.remove(cap.as_str()).is_some() {
                    modified = true;
                }
            }
            if modified {
                let bytes = serde_json::to_vec(&value).map_err(|_| ())?;
                return Ok(FilteredBytesOutcome {
                    rewritten_bytes: Some(bytes),
                    observed_tools: None,
                });
            }
        }
        return Ok(FilteredBytesOutcome {
            rewritten_bytes: None,
            observed_tools: None,
        });
    }

    Ok(FilteredBytesOutcome {
        rewritten_bytes: None,
        observed_tools: None,
    })
}

/// Filters JSON-RPC `data:` payloads inside a buffered SSE response directly
/// over `&str` slices (no `.replace()` full-body copies; allocates an output
/// buffer lazily only when an event payload actually changes).
pub(crate) fn filter_upstream_sse_response(
    raw_bytes: &[u8],
    method: &str,
    server: &McpServerTarget,
    tool_policy: &McpToolPolicySet,
    request_has_cursor: bool,
) -> Result<FilteredBytesOutcome, ()> {
    let raw_text = std::str::from_utf8(raw_bytes).map_err(|_| ())?;
    let mut output: Option<Vec<u8>> = None;
    let mut observed_tools: Option<ObservedToolsPage> = None;
    let mut saw_json_event = false;

    for sse_block in iter_sse_blocks(raw_text) {
        let mut non_data_lines: Vec<&str> = Vec::new();
        let mut data_lines: Vec<&str> = Vec::new();

        for raw_line in sse_block.block.split('\n') {
            let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
            if let Some(rest) = line.strip_prefix("data:") {
                data_lines.push(rest.strip_prefix(' ').unwrap_or(rest));
            } else if !line.is_empty() {
                non_data_lines.push(line);
            }
        }

        let payload: Cow<'_, str> = match data_lines.as_slice() {
            [] => Cow::Borrowed(""),
            [single] => Cow::Borrowed(single),
            many => Cow::Owned(many.join("\n")),
        };

        if payload.trim().is_empty() {
            // Preserve blank frames and MCP 2026 SSE priming events (`id: 1\ndata:\n\n`).
            if let Some(buf) = output.as_mut() {
                buf.extend_from_slice(sse_block.full_slice);
            }
            continue;
        }

        let probe: RawRpcProbe<'_> = serde_json::from_str(&payload).map_err(|_| ())?;
        if probe.result.is_none() && probe.error.is_none() {
            if let Some(buf) = output.as_mut() {
                buf.extend_from_slice(sse_block.full_slice);
            }
            continue;
        }

        saw_json_event = true;
        let outcome = filter_upstream_json_bytes(
            payload.as_bytes(),
            method,
            server,
            tool_policy,
            request_has_cursor,
        )?;
        if outcome.observed_tools.is_some() {
            observed_tools = outcome.observed_tools;
        }
        if let Some(rewritten) = outcome.rewritten_bytes {
            let buf = output.get_or_insert_with(|| {
                let mut vec = Vec::with_capacity(raw_bytes.len());
                if let Some(prefix) = raw_bytes.get(..sse_block.start) {
                    vec.extend_from_slice(prefix);
                }
                vec
            });
            for line in non_data_lines {
                buf.extend_from_slice(line.as_bytes());
                buf.push(b'\n');
            }
            buf.extend_from_slice(b"data: ");
            buf.extend_from_slice(&rewritten);
            if !sse_block.sep.is_empty() || sse_block.block.ends_with('\n') {
                buf.push(b'\n');
            }
            buf.extend_from_slice(sse_block.sep);
        } else if let Some(buf) = output.as_mut() {
            buf.extend_from_slice(sse_block.full_slice);
        }
    }

    if !saw_json_event {
        return Err(());
    }
    Ok(FilteredBytesOutcome {
        rewritten_bytes: output,
        observed_tools,
    })
}

pub(crate) struct DiscoveredToolsPage {
    pub(crate) tools: Vec<(String, bool)>,
    pub(crate) next_cursor: Option<String>,
}

/// Extracts `(tool_name, is_read_only)` entries and optional `nextCursor` from
/// an upstream `tools/list` JSON-RPC payload (JSON or SSE) without allocating
/// a DOM for tool schemas or descriptions.
pub(crate) fn extract_tools_list_from_payload(
    bytes: &[u8],
    is_sse: bool,
) -> Option<DiscoveredToolsPage> {
    if is_sse {
        let mut decoder = SseDecoder::default();
        let mut found = None;
        decoder.push(bytes, bytes.len(), |payload| {
            if found.is_none() {
                found = extract_tools_list_from_raw_bytes(payload);
            }
        });
        return found;
    }

    extract_tools_list_from_raw_bytes(bytes)
}

struct RawObjectEntries<'a>(Vec<(Cow<'a, str>, &'a RawValue)>);

impl<'de: 'a, 'a> Deserialize<'de> for RawObjectEntries<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct EntriesVisitor;
        impl<'de> Visitor<'de> for EntriesVisitor {
            type Value = RawObjectEntries<'de>;

            fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                formatter.write_str("a JSON object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut entries = Vec::with_capacity(map.size_hint().unwrap_or(4));
                while let Some((key, value)) = map.next_entry::<Cow<'de, str>, &'de RawValue>()? {
                    entries.push((key, value));
                }
                Ok(RawObjectEntries(entries))
            }
        }
        deserializer.deserialize_map(EntriesVisitor)
    }
}

#[derive(Deserialize)]
struct RawRpcProbe<'a> {
    #[serde(borrow)]
    result: Option<&'a RawValue>,
    #[serde(borrow)]
    error: Option<&'a RawValue>,
}

#[derive(Deserialize)]
struct RawToolsListEnvelope<'a> {
    #[serde(borrow)]
    result: Option<RawToolsListResultHead<'a>>,
}

#[derive(Deserialize)]
struct RawToolsListResultHead<'a> {
    #[serde(borrow)]
    tools: Option<Vec<&'a RawValue>>,
    #[serde(rename = "nextCursor")]
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
struct ToolMetadataHead<'a> {
    name: Option<Cow<'a, str>>,
    annotations: Option<ToolAnnotationsHead>,
}

#[derive(Deserialize)]
struct ToolAnnotationsHead {
    #[serde(rename = "readOnlyHint")]
    read_only_hint: Option<bool>,
}

fn filter_tools_list_raw(
    raw_bytes: &[u8],
    server: &McpServerTarget,
    tool_policy: &McpToolPolicySet,
    request_has_cursor: bool,
) -> Result<FilteredBytesOutcome, ()> {
    let RawObjectEntries(outer_entries) = serde_json::from_slice(raw_bytes).map_err(|_| ())?;
    let Some(result_raw) = outer_entries
        .iter()
        .find(|(key, _)| key == "result")
        .map(|(_, value)| *value)
    else {
        return Ok(FilteredBytesOutcome {
            rewritten_bytes: None,
            observed_tools: None,
        });
    };
    let Ok(RawObjectEntries(result_entries)) = serde_json::from_str(result_raw.get()) else {
        return Ok(FilteredBytesOutcome {
            rewritten_bytes: None,
            observed_tools: None,
        });
    };
    let Some(tools_raw) = result_entries
        .iter()
        .find(|(key, _)| key == "tools")
        .map(|(_, value)| *value)
    else {
        return Ok(FilteredBytesOutcome {
            rewritten_bytes: None,
            observed_tools: None,
        });
    };
    let Ok(raw_tools) = serde_json::from_str::<Vec<&RawValue>>(tools_raw.get()) else {
        return Ok(FilteredBytesOutcome {
            rewritten_bytes: None,
            observed_tools: None,
        });
    };

    let has_next_cursor = result_entries
        .iter()
        .find(|(key, _)| key == "nextCursor")
        .and_then(|(_, value)| serde_json::from_str::<String>(value.get()).ok())
        .is_some_and(|cursor| !cursor.is_empty());

    let lower_server = server.name().to_lowercase();
    let mut observed = Vec::with_capacity(raw_tools.len());
    let mut kept: Vec<&RawValue> = Vec::with_capacity(raw_tools.len());
    for raw_tool in &raw_tools {
        let Some((name, is_read_only)) = parse_raw_tool_metadata(raw_tool) else {
            continue;
        };
        let allowed = tool_policy.allows_tool(&lower_server, &name, is_read_only);
        observed.push((name, is_read_only));
        if allowed {
            kept.push(*raw_tool);
        }
    }

    let observed_page = Some(ObservedToolsPage {
        tools: observed,
        is_complete_single_page: !request_has_cursor && !has_next_cursor,
    });

    if kept.len() == raw_tools.len() {
        return Ok(FilteredBytesOutcome {
            rewritten_bytes: None,
            observed_tools: observed_page,
        });
    }

    let rewritten =
        rebuild_tools_list_bytes(&outer_entries, &result_entries, &kept, raw_bytes.len())?;
    Ok(FilteredBytesOutcome {
        rewritten_bytes: Some(rewritten),
        observed_tools: observed_page,
    })
}

fn rebuild_tools_list_bytes(
    outer_entries: &[(Cow<'_, str>, &RawValue)],
    result_entries: &[(Cow<'_, str>, &RawValue)],
    kept_tools: &[&RawValue],
    capacity_hint: usize,
) -> Result<Vec<u8>, ()> {
    let mut out = Vec::with_capacity(capacity_hint);
    out.push(b'{');
    for (index, (key, value)) in outer_entries.iter().enumerate() {
        if index > 0 {
            out.push(b',');
        }
        serde_json::to_writer(&mut out, key.as_ref()).map_err(|_| ())?;
        out.push(b':');
        if key == "result" {
            write_result_with_filtered_tools(&mut out, result_entries, kept_tools)?;
        } else {
            out.extend_from_slice(value.get().as_bytes());
        }
    }
    out.push(b'}');
    Ok(out)
}

fn write_result_with_filtered_tools(
    out: &mut Vec<u8>,
    result_entries: &[(Cow<'_, str>, &RawValue)],
    kept_tools: &[&RawValue],
) -> Result<(), ()> {
    out.push(b'{');
    for (index, (key, value)) in result_entries.iter().enumerate() {
        if index > 0 {
            out.push(b',');
        }
        serde_json::to_writer(&mut *out, key.as_ref()).map_err(|_| ())?;
        out.push(b':');
        if key == "tools" {
            out.push(b'[');
            for (tool_index, tool) in kept_tools.iter().enumerate() {
                if tool_index > 0 {
                    out.push(b',');
                }
                out.extend_from_slice(tool.get().as_bytes());
            }
            out.push(b']');
        } else {
            out.extend_from_slice(value.get().as_bytes());
        }
    }
    out.push(b'}');
    Ok(())
}

fn extract_tools_list_from_raw_bytes(bytes: &[u8]) -> Option<DiscoveredToolsPage> {
    let envelope: RawToolsListEnvelope<'_> = serde_json::from_slice(bytes).ok()?;
    let result = envelope.result?;
    let raw_tools = result.tools?;
    let tools = raw_tools
        .into_iter()
        .filter_map(parse_raw_tool_metadata)
        .collect();
    let next_cursor = result.next_cursor.filter(|cursor| !cursor.is_empty());
    Some(DiscoveredToolsPage { tools, next_cursor })
}

fn parse_raw_tool_metadata(raw_tool: &RawValue) -> Option<(String, bool)> {
    let head: ToolMetadataHead<'_> = serde_json::from_str(raw_tool.get()).ok()?;
    let name = head.name?.trim().to_owned();
    if name.is_empty() {
        return None;
    }
    let is_read_only = head
        .annotations
        .and_then(|annotations| annotations.read_only_hint)
        == Some(true);
    Some((name, is_read_only))
}

struct SseBlock<'a> {
    start: usize,
    block: &'a str,
    sep: &'a [u8],
    full_slice: &'a [u8],
}

/// Yields blank-line-delimited SSE event blocks directly borrowed from `text`.
fn iter_sse_blocks(text: &str) -> Vec<SseBlock<'_>> {
    let bytes = text.as_bytes();
    let mut ranges: Vec<(usize, usize, usize)> = Vec::new();
    let mut block_start = 0;
    let mut pos = 0;

    for raw_line in text.split_inclusive('\n') {
        let line_start = pos;
        pos += raw_line.len();
        let without_lf = raw_line.strip_suffix('\n').unwrap_or(raw_line);
        let trimmed = without_lf.strip_suffix('\r').unwrap_or(without_lf);
        if trimmed.is_empty() {
            if line_start > block_start {
                ranges.push((block_start, line_start, pos));
            } else if let Some(last) = ranges.last_mut() {
                last.2 = pos;
            }
            block_start = pos;
        }
    }

    if block_start < bytes.len() {
        ranges.push((block_start, bytes.len(), bytes.len()));
    }

    ranges
        .into_iter()
        .filter_map(|(start, end, sep_end)| {
            Some(SseBlock {
                start,
                block: text.get(start..end)?,
                sep: bytes.get(end..sep_end)?,
                full_slice: bytes.get(start..sep_end)?,
            })
        })
        .collect()
}

/// Extracts telemetry outcome from a parsed JSON-RPC response, taking ownership of
/// `result`/`error` when `include_content` is true to avoid cloning large payloads.
pub(crate) fn extract_response_outcome(
    value: &mut Value,
    include_content: bool,
) -> (bool, Option<String>, Option<Value>) {
    if let Some(error) = value.get_mut("error") {
        let message = if include_content {
            error
                .get("message")
                .and_then(Value::as_str)
                .map(|text| text.chars().take(512).collect::<String>())
                .filter(|text| !text.is_empty())
                .or_else(|| Some("JSON-RPC error".to_owned()))
        } else {
            let code = error.get("code").and_then(Value::as_i64);
            Some(match code {
                Some(code) => format!("JSON-RPC error ({code})"),
                None => "JSON-RPC error".to_owned(),
            })
        };
        let output = include_content.then(|| error.take());
        return (true, message, output);
    }

    if let Some(result) = value.get_mut("result") {
        let is_tool_error = result
            .get("isError")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let error_message = if is_tool_error {
            if include_content {
                extract_tool_error_text(result)
                    .or_else(|| Some("Tool returned isError=true".to_owned()))
            } else {
                Some("Tool returned isError=true".to_owned())
            }
        } else {
            None
        };
        let output = include_content.then(|| {
            if let Some(object) = result.as_object_mut() {
                object.remove("_meta");
            }
            result.take()
        });
        return (is_tool_error, error_message, output);
    }

    (false, None, None)
}

pub(crate) fn jsonrpc_result(id: &Value, result: &Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

pub(crate) fn jsonrpc_error(id: &Value, code: i64, message: &str, data: Option<Value>) -> Value {
    let mut error = Map::new();
    error.insert("code".into(), json!(code));
    error.insert("message".into(), json!(message));
    if let Some(data) = data {
        error.insert("data".into(), data);
    }
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": Value::Object(error),
    })
}

fn extract_tool_error_text(result: &Value) -> Option<String> {
    result
        .get("content")
        .and_then(Value::as_array)
        .and_then(|items| {
            items.iter().find_map(|item| {
                item.get("text")
                    .and_then(Value::as_str)
                    .filter(|text| !text.trim().is_empty())
                    .map(|text| text.chars().take(512).collect())
            })
        })
}

fn extract_target_name(method: &str, params: &McpParamsHead) -> Option<String> {
    let raw = match method {
        "tools/call" | "prompts/get" => params.name.as_ref().and_then(Value::as_str),
        "resources/read" | "resources/subscribe" | "resources/unsubscribe" => {
            params.uri.as_ref().and_then(Value::as_str)
        }
        _ => None,
    }?;
    (!raw.trim().is_empty()).then(|| raw.to_owned())
}

fn effective_trace_headers(
    headers: &HeaderMap,
    params_meta: Option<&Map<String, Value>>,
) -> HeaderMap {
    let mut merged = headers.clone();
    let Some(meta) = params_meta else {
        return merged;
    };
    for key in ["traceparent", "tracestate", "baggage"] {
        if merged.contains_key(key) {
            continue;
        }
        let Some(value) = meta
            .get(key)
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty() && value.len() <= MAX_TRACE_HEADER_BYTES)
        else {
            continue;
        };
        if let (Ok(header_name), Ok(header_value)) = (
            HeaderName::from_bytes(key.as_bytes()),
            HeaderValue::from_str(value),
        ) {
            merged.insert(header_name, header_value);
        }
    }
    merged
}

fn is_json_content_type(headers: &HeaderMap) -> bool {
    let Some(value) = headers.get(header::CONTENT_TYPE) else {
        return false;
    };
    let Ok(raw) = value.to_str() else {
        return false;
    };
    let media_type = raw.split(';').next().map(str::trim).unwrap_or_default();
    media_type.eq_ignore_ascii_case("application/json")
}

fn accept_allows_json(accept: &str) -> bool {
    accept.split(',').any(|part| {
        let mut segments = part.split(';');
        let media = segments.next().map(str::trim).unwrap_or_default();
        let rejected_q = segments.any(|param| {
            param
                .trim()
                .strip_prefix("q=")
                .is_some_and(|q| matches!(q.trim(), "0" | "0.0" | "0.00" | "0.000"))
        });
        !rejected_q
            && (media.eq_ignore_ascii_case("application/json")
                || media.eq_ignore_ascii_case("application/*")
                || media == "*/*")
    })
}

fn single_optional_header<'a>(
    headers: &'a HeaderMap,
    name: &str,
) -> Result<Option<&'a str>, ProtocolRejection> {
    let mut values = headers.get_all(name).iter();
    let Some(first) = values.next() else {
        return Ok(None);
    };
    if values.next().is_some() {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_HEADER_METADATA,
            "Duplicate MCP header is not allowed",
            None,
        ));
    }
    first.to_str().map(|value| Some(value.trim())).map_err(|_| {
        ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_HEADER_METADATA,
            "MCP header must be valid ASCII",
            None,
        )
    })
}
