use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use serde_json::{Map, Value, json};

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

pub(crate) struct ParsedMcpRequest {
    pub(crate) id: Option<Value>,
    pub(crate) method: String,
    pub(crate) target_name: Option<String>,
    pub(crate) body: Map<String, Value>,
    pub(crate) params_snapshot: Option<Value>,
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
}

pub(crate) enum CapabilityDecision {
    Forward(Vec<u8>),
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
    raw_body: &[u8],
) -> Result<ParsedMcpRequest, ProtocolRejection> {
    let value: Value = serde_json::from_slice(raw_body).map_err(|_| {
        ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            "Request body must be valid JSON",
            None,
        )
    })?;

    if value.is_array() {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            "JSON-RPC batch requests are not supported in MCP 2026-07-28",
            None,
        ));
    }

    let Value::Object(body) = value else {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            "JSON-RPC request must be a JSON object",
            None,
        ));
    };

    let id = body.get("id").cloned();
    let error_id = id.as_ref().unwrap_or(&Value::Null);

    if body.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_REQUEST,
            "JSON-RPC request must specify \"jsonrpc\": \"2.0\"",
            None,
        ));
    }

    let Some(method) = body
        .get("method")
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

    let target_name = extract_target_name(&method, body.get("params"));
    validate_protocol_and_metadata_headers(
        headers,
        &body,
        &method,
        target_name.as_deref(),
        error_id,
    )?;

    let params_meta = body
        .get("params")
        .and_then(Value::as_object)
        .and_then(|params| params.get("_meta"))
        .and_then(Value::as_object);
    let trace_headers = effective_trace_headers(headers, params_meta);
    let params_snapshot = body.get("params").cloned();

    Ok(ParsedMcpRequest {
        id,
        method,
        target_name,
        body,
        params_snapshot,
        trace_headers,
    })
}

fn validate_protocol_and_metadata_headers(
    headers: &HeaderMap,
    body: &Map<String, Value>,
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
    let meta_version = body
        .get("params")
        .and_then(Value::as_object)
        .and_then(|params| params.get("_meta"))
        .and_then(Value::as_object)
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

    if server.is_disabled(McpCapability::Elicitation)
        && let Some(meta) = request
            .body
            .get_mut("params")
            .and_then(Value::as_object_mut)
            .and_then(|params| params.get_mut("_meta"))
            .and_then(Value::as_object_mut)
    {
        if meta.contains_key(META_INPUT_RESPONSES_KEY) {
            return CapabilityDecision::Synthetic(jsonrpc_error(
                response_id,
                JSONRPC_CAPABILITY_DISABLED,
                "Elicitation capability is disabled for this MCP server",
                None,
            ));
        }
        if let Some(client_capabilities) = meta
            .get_mut(META_CLIENT_CAPABILITIES_KEY)
            .and_then(Value::as_object_mut)
        {
            client_capabilities.remove("elicitation");
        }
    }

    let serialized = serde_json::to_vec(&request.body).unwrap_or_default();
    CapabilityDecision::Forward(serialized)
}

pub(crate) fn filter_upstream_json_response(
    mut value: Value,
    method: &str,
    server: &McpServerTarget,
) -> Value {
    if server.is_disabled(McpCapability::Elicitation)
        && value
            .get("result")
            .and_then(Value::as_object)
            .and_then(|result| result.get("resultType"))
            .and_then(Value::as_str)
            == Some("input_required")
    {
        let id = value.get("id").unwrap_or(&Value::Null);
        return jsonrpc_error(
            id,
            JSONRPC_CAPABILITY_DISABLED,
            "Elicitation capability is disabled for this MCP server",
            None,
        );
    }

    if method == "server/discover"
        && let Some(capabilities) = value
            .get_mut("result")
            .and_then(Value::as_object_mut)
            .and_then(|result| result.get_mut("capabilities"))
            .and_then(Value::as_object_mut)
    {
        if server.is_disabled(McpCapability::Tools) {
            capabilities.remove("tools");
        }
        if server.is_disabled(McpCapability::Prompts) {
            capabilities.remove("prompts");
        }
        if server.is_disabled(McpCapability::Resources) {
            capabilities.remove("resources");
        }
    }

    value
}

pub(crate) fn extract_response_outcome(value: &Value) -> (bool, Option<String>, Option<Value>) {
    if let Some(error) = value.get("error") {
        let message = error
            .get("message")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .or_else(|| Some("JSON-RPC error".to_owned()));
        return (true, message, Some(error.clone()));
    }

    if let Some(result) = value.get("result") {
        let is_tool_error = result
            .get("isError")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let error_message = if is_tool_error {
            extract_tool_error_text(result)
                .or_else(|| Some("Tool returned isError=true".to_owned()))
        } else {
            None
        };
        return (is_tool_error, error_message, Some(result.clone()));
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

fn extract_target_name(method: &str, params: Option<&Value>) -> Option<String> {
    let params = params?.as_object()?;
    let key = match method {
        "tools/call" | "prompts/get" => "name",
        "resources/read" | "resources/subscribe" | "resources/unsubscribe" => "uri",
        _ => return None,
    };
    params
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(str::to_owned)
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
            param.trim().strip_prefix("q=").is_some_and(|q| {
                q.trim() == "0" || q.trim() == "0.0" || q.trim() == "0.00" || q.trim() == "0.000"
            })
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
