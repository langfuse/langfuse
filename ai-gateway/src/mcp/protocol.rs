use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
};
use serde::Deserialize;
use serde_json::{Map, Value, json, value::RawValue};

use crate::{
    resolution::{McpCapability, McpServerTarget},
    telemetry::McpObservationKind,
};

pub(crate) const MCP_PROTOCOL_VERSION: &str = "2026-07-28";
pub(crate) const MCP_PROTOCOL_VERSION_HEADER: &str = "mcp-protocol-version";
pub(crate) const MCP_METHOD_HEADER: &str = "mcp-method";
pub(crate) const MCP_NAME_HEADER: &str = "mcp-name";
pub(crate) const MCP_PARAM_HEADER_PREFIX: &str = "mcp-param-";

const META_PROTOCOL_VERSION_KEY: &str = "io.modelcontextprotocol/protocolVersion";
const META_CLIENT_CAPABILITIES_KEY: &str = "io.modelcontextprotocol/clientCapabilities";
const META_INPUT_RESPONSES_KEY: &str = "io.modelcontextprotocol/inputResponses";

const JSONRPC_INVALID_REQUEST: i64 = -32600;
const JSONRPC_METHOD_NOT_FOUND: i64 = -32601;
const JSONRPC_INVALID_PARAMS: i64 = -32602;
const JSONRPC_INVALID_HEADER_METADATA: i64 = -32020;
const JSONRPC_CAPABILITY_DISABLED: i64 = -32021;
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
    #[serde(rename = "_meta")]
    meta: Option<Map<String, Value>>,
}

pub(crate) struct ParsedMcpRequest {
    pub(crate) id: Option<Value>,
    pub(crate) method: String,
    pub(crate) target_name: Option<String>,
    raw_body: Option<Bytes>,
    params_raw: Option<Box<RawValue>>,
    has_input_responses: bool,
    has_client_elicitation: bool,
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

    pub(crate) fn take_params_for_telemetry(&mut self) -> Option<Value> {
        let raw = self.params_raw.take()?;
        let mut parsed = serde_json::from_str::<Value>(raw.get()).ok()?;
        let Some(object) = parsed.as_object_mut() else {
            return Some(parsed);
        };
        if self.method == "tools/call" {
            return Some(object.remove("arguments").unwrap_or_else(|| json!({})));
        }
        object.remove("_meta");
        Some(parsed)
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
    let params_meta = params_head.meta.as_ref();

    validate_protocol_and_metadata_headers(
        headers,
        params_meta,
        &method,
        target_name.as_deref(),
        error_id,
    )?;

    let has_input_responses =
        params_meta.is_some_and(|meta| meta.contains_key(META_INPUT_RESPONSES_KEY));
    let has_client_elicitation = params_meta
        .and_then(|meta| meta.get(META_CLIENT_CAPABILITIES_KEY))
        .and_then(Value::as_object)
        .is_some_and(|caps| caps.contains_key("elicitation"));
    let trace_headers = effective_trace_headers(headers, params_meta);

    Ok(ParsedMcpRequest {
        id: envelope.id,
        method,
        target_name,
        raw_body: Some(raw_body),
        params_raw: envelope.params,
        has_input_responses,
        has_client_elicitation,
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

pub(crate) fn check_request_capabilities(
    request: &mut ParsedMcpRequest,
    server: &McpServerTarget,
) -> CapabilityDecision {
    let response_id = request.id.as_ref().unwrap_or(&Value::Null);
    match request.method.as_str() {
        "tools/list" if server.is_disabled(McpCapability::Tools) => {
            return CapabilityDecision::Synthetic(jsonrpc_result(
                response_id,
                &json!({ "tools": [] }),
            ));
        }
        "tools/call" if server.is_disabled(McpCapability::Tools) => {
            return CapabilityDecision::Synthetic(jsonrpc_error(
                response_id,
                JSONRPC_METHOD_NOT_FOUND,
                "Method not found: tools capability is disabled for this MCP server",
                None,
            ));
        }
        "prompts/list" if server.is_disabled(McpCapability::Prompts) => {
            return CapabilityDecision::Synthetic(jsonrpc_result(
                response_id,
                &json!({ "prompts": [] }),
            ));
        }
        "prompts/get" if server.is_disabled(McpCapability::Prompts) => {
            return CapabilityDecision::Synthetic(jsonrpc_error(
                response_id,
                JSONRPC_METHOD_NOT_FOUND,
                "Method not found: prompts capability is disabled for this MCP server",
                None,
            ));
        }
        "resources/list" if server.is_disabled(McpCapability::Resources) => {
            return CapabilityDecision::Synthetic(jsonrpc_result(
                response_id,
                &json!({ "resources": [] }),
            ));
        }
        "resources/templates/list" if server.is_disabled(McpCapability::Resources) => {
            return CapabilityDecision::Synthetic(jsonrpc_result(
                response_id,
                &json!({ "resourceTemplates": [] }),
            ));
        }
        "resources/read" | "resources/subscribe" | "resources/unsubscribe"
            if server.is_disabled(McpCapability::Resources) =>
        {
            return CapabilityDecision::Synthetic(jsonrpc_error(
                response_id,
                JSONRPC_METHOD_NOT_FOUND,
                "Method not found: resources capability is disabled for this MCP server",
                None,
            ));
        }
        "notifications/tools/list_changed" if server.is_disabled(McpCapability::Tools) => {
            return CapabilityDecision::DropNotification;
        }
        "notifications/prompts/list_changed" if server.is_disabled(McpCapability::Prompts) => {
            return CapabilityDecision::DropNotification;
        }
        "notifications/resources/list_changed" | "notifications/resources/updated"
            if server.is_disabled(McpCapability::Resources) =>
        {
            return CapabilityDecision::DropNotification;
        }
        _ => {}
    }

    let raw_body = request.raw_body.take().unwrap_or_default();
    if server.is_disabled(McpCapability::Elicitation) {
        if request.has_input_responses {
            return CapabilityDecision::Synthetic(jsonrpc_error(
                response_id,
                JSONRPC_CAPABILITY_DISABLED,
                "Elicitation capability is disabled for this MCP server",
                None,
            ));
        }
        if request.has_client_elicitation
            && let Some(rewritten) = strip_client_elicitation_lossless(&raw_body)
        {
            return CapabilityDecision::Forward(rewritten);
        }
    }

    CapabilityDecision::Forward(raw_body)
}

/// Removes `params._meta["io.modelcontextprotocol/clientCapabilities"].elicitation`
/// while keeping `params.arguments` and all other fields as untouched `RawValue`
/// bytes so arbitrary-precision numbers are never rounded through `f64`.
fn strip_client_elicitation_lossless(raw_body: &[u8]) -> Option<Bytes> {
    let mut top =
        serde_json::from_slice::<std::collections::BTreeMap<String, Box<RawValue>>>(raw_body)
            .ok()?;
    let params_raw = top.get("params")?;
    let mut params =
        serde_json::from_str::<std::collections::BTreeMap<String, Box<RawValue>>>(params_raw.get())
            .ok()?;
    let meta_raw = params.get("_meta")?;
    let mut meta = serde_json::from_str::<Value>(meta_raw.get()).ok()?;
    let client_capabilities = meta
        .as_object_mut()?
        .get_mut(META_CLIENT_CAPABILITIES_KEY)?
        .as_object_mut()?;
    client_capabilities.remove("elicitation");
    let new_meta = RawValue::from_string(serde_json::to_string(&meta).ok()?).ok()?;
    params.insert("_meta".to_owned(), new_meta);
    let new_params = RawValue::from_string(serde_json::to_string(&params).ok()?).ok()?;
    top.insert("params".to_owned(), new_params);
    serde_json::to_vec(&top).ok().map(Bytes::from)
}

pub(crate) fn needs_response_filtering(method: &str, server: &McpServerTarget) -> bool {
    method == "server/discover" || server.is_disabled(McpCapability::Elicitation)
}

/// Applies capability/elicitation filtering to an upstream JSON-RPC response in place.
/// Returns `true` only when the response was actually modified, so callers can forward
/// the original raw bytes verbatim (preserving arbitrary-precision numbers and avoiding
/// a DOM clone) whenever no rule edited the payload.
pub(crate) fn filter_upstream_json_response(
    value: &mut Value,
    method: &str,
    server: &McpServerTarget,
) -> bool {
    if server.is_disabled(McpCapability::Elicitation)
        && value
            .get("result")
            .and_then(Value::as_object)
            .and_then(|result| result.get("resultType"))
            .and_then(Value::as_str)
            == Some("input_required")
    {
        let id = value.get("id").unwrap_or(&Value::Null);
        *value = jsonrpc_error(
            id,
            JSONRPC_CAPABILITY_DISABLED,
            "Elicitation capability is disabled for this MCP server",
            None,
        );
        return true;
    }

    if method == "server/discover"
        && let Some(capabilities) = value
            .get_mut("result")
            .and_then(Value::as_object_mut)
            .and_then(|result| result.get_mut("capabilities"))
            .and_then(Value::as_object_mut)
    {
        let mut modified = false;
        if server.is_disabled(McpCapability::Tools) && capabilities.remove("tools").is_some() {
            modified = true;
        }
        if server.is_disabled(McpCapability::Prompts) && capabilities.remove("prompts").is_some() {
            modified = true;
        }
        if server.is_disabled(McpCapability::Resources)
            && capabilities.remove("resources").is_some()
        {
            modified = true;
        }
        return modified;
    }

    false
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
