use std::{borrow::Cow, collections::BTreeMap, fmt, ops::Range};

use axum::{
    body::Bytes,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
};
use serde::{
    Deserialize,
    de::{self, Deserializer, IgnoredAny, MapAccess, Visitor},
};
use serde_json::{Map, Value, json, value::RawValue};

use crate::{
    resolution::{McpCapability, McpRemoteServerTarget},
    telemetry::{CODEX_TURN_METADATA_KEY, McpObservationKind},
};

pub(crate) const MCP_PROTOCOL_VERSION: &str = "2026-07-28";
pub(crate) const MCP_LEGACY_PROTOCOL_VERSION: &str = "2025-11-25";
pub(crate) const SUPPORTED_MCP_PROTOCOL_VERSIONS: &[&str] =
    &[MCP_PROTOCOL_VERSION, MCP_LEGACY_PROTOCOL_VERSION];
pub(crate) const MCP_PROTOCOL_VERSION_HEADER: &str = "mcp-protocol-version";
pub(crate) const MCP_SESSION_ID_HEADER: &str = "mcp-session-id";
pub(crate) const MCP_METHOD_HEADER: &str = "mcp-method";
pub(crate) const MCP_NAME_HEADER: &str = "mcp-name";
pub(crate) const MCP_PARAM_HEADER_PREFIX: &str = "mcp-param-";

const META_PROTOCOL_VERSION_KEY: &str = "io.modelcontextprotocol/protocolVersion";
const META_CLIENT_CAPABILITIES_KEY: &str = "io.modelcontextprotocol/clientCapabilities";
const TASKS_EXTENSION_KEY: &str = "io.modelcontextprotocol/tasks";

const JSONRPC_INVALID_REQUEST: i64 = -32600;
pub(crate) const JSONRPC_METHOD_NOT_FOUND: i64 = -32601;
pub(crate) const JSONRPC_INVALID_PARAMS: i64 = -32602;
pub(super) const JSONRPC_INVALID_HEADER_METADATA: i64 = -32020;
pub(super) const JSONRPC_UNSUPPORTED_PROTOCOL_VERSION: i64 = -32022;

const MAX_TRACE_HEADER_BYTES: usize = 8 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum McpProtocolEra {
    Modern,
    Legacy,
}

impl McpProtocolEra {
    pub(super) fn version(self) -> &'static str {
        match self {
            Self::Modern => MCP_PROTOCOL_VERSION,
            Self::Legacy => MCP_LEGACY_PROTOCOL_VERSION,
        }
    }
}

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

    fn unsupported_version(id: &Value, message: &str, requested: Option<&str>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            body: unsupported_version_error(id, message, requested),
        }
    }
}

fn unsupported_version_error(id: &Value, message: &str, requested: Option<&str>) -> Value {
    let mut data = Map::new();
    data.insert("supported".into(), json!(SUPPORTED_MCP_PROTOCOL_VERSIONS));
    if let Some(requested) = requested {
        data.insert("requested".into(), json!(requested));
    }
    jsonrpc_error(
        id,
        JSONRPC_UNSUPPORTED_PROTOCOL_VERSION,
        message,
        Some(Value::Object(data)),
    )
}

pub(crate) struct ParsedDeleteRequest {
    pub(crate) session_id: String,
    pub(crate) protocol_version: Option<&'static str>,
}

pub(crate) enum DeleteHeaderRejection {
    ModernMethodNotAllowed,
    Protocol(ProtocolRejection),
}

const MAX_FORWARDED_CLIENT_CAPABILITIES_BYTES: usize = 64 * 1024;

/// Reads the values of `fields` from a JSON object in one pass, without copying them.
///
/// Rejects fields that are repeated or spelled in another case, because an upstream that
/// ignores case could act on a value the gateway never checked. Protocol keys are ASCII,
/// so non-ASCII keys (which can also fold into them) are rejected.
fn read_protocol_fields<'a, const N: usize>(
    object: &'a [u8],
    fields: [&str; N],
) -> serde_json::Result<[Option<&'a RawValue>; N]> {
    #[derive(Deserialize)]
    struct Key<'a>(#[serde(borrow)] Cow<'a, str>);

    struct FieldsVisitor<'a, const N: usize>([&'a str; N]);

    impl<'de, const N: usize> Visitor<'de> for FieldsVisitor<'_, N> {
        type Value = [Option<&'de RawValue>; N];

        fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str("a JSON object")
        }

        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut values = [None; N];
            while let Some(Key(key)) = map.next_key::<Key<'de>>()? {
                let slot = self
                    .0
                    .iter()
                    .zip(&mut values)
                    .find(|(field, _)| field.eq_ignore_ascii_case(&key));
                match slot {
                    Some((field, value)) if *field == key && value.is_none() => {
                        *value = Some(map.next_value()?);
                    }
                    None if key.is_ascii() => {
                        map.next_value::<IgnoredAny>()?;
                    }
                    _ => return Err(de::Error::custom("ambiguous protocol field")),
                }
            }
            Ok(values)
        }
    }

    let mut deserializer = serde_json::Deserializer::from_slice(object);
    let values = deserializer.deserialize_map(FieldsVisitor(fields))?;
    deserializer.end()?;
    Ok(values)
}

/// Parses an optional field, treating JSON `null` as absent.
fn parse_field<'a, T: Deserialize<'a>>(
    value: Option<&'a RawValue>,
) -> serde_json::Result<Option<T>> {
    value.map_or(Ok(None), |raw| serde_json::from_str(raw.get()))
}

struct JsonRpcEnvelope {
    jsonrpc: Option<Value>,
    id: Option<Value>,
    method: Option<Value>,
    params: Option<Box<RawValue>>,
    result: Option<Box<RawValue>>,
    error: Option<Box<RawValue>>,
}

impl JsonRpcEnvelope {
    fn parse(raw: &[u8]) -> serde_json::Result<Self> {
        let [jsonrpc, id, method, params, result, error] = read_protocol_fields(
            raw,
            ["jsonrpc", "id", "method", "params", "result", "error"],
        )?;
        Ok(Self {
            jsonrpc: parse_field(jsonrpc)?,
            id: parse_field(id)?,
            method: parse_field(method)?,
            params: params.map(ToOwned::to_owned),
            result: parse_field(result)?,
            error: parse_field(error)?,
        })
    }
}

/// How the params of a request ask for tasks.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum TaskParam {
    /// `task`: return the result as a task to fetch later.
    Result,
    /// `notifications.taskIds`: stream the state and results of tasks. Wins over `task`.
    Subscription,
}

#[derive(Default)]
struct McpParamsHead<'a> {
    name: Option<Value>,
    uri: Option<Value>,
    completion_ref: Option<&'a RawValue>,
    protocol_version: Option<Value>,
    meta: Option<Map<String, Value>>,
    task_param: Option<TaskParam>,
}

impl<'a> McpParamsHead<'a> {
    fn parse(raw: &'a RawValue) -> serde_json::Result<Self> {
        let [
            name,
            uri,
            completion_ref,
            protocol_version,
            meta,
            _arguments,
            task,
            notifications,
        ] = read_protocol_fields(
            raw.get().as_bytes(),
            [
                "name",
                "uri",
                "ref",
                "protocolVersion",
                "_meta",
                "arguments",
                "task",
                "notifications",
            ],
        )?;
        let meta = parse_field::<&RawValue>(meta)?;
        if let Some(meta) = meta {
            read_protocol_fields(
                meta.get().as_bytes(),
                [META_PROTOCOL_VERSION_KEY, META_CLIENT_CAPABILITIES_KEY],
            )?;
        }
        let is_task = parse_field::<IgnoredAny>(task)?.is_some();
        let task_param = if has_task_ids(notifications)? {
            Some(TaskParam::Subscription)
        } else {
            is_task.then_some(TaskParam::Result)
        };
        Ok(Self {
            name: parse_field(name)?,
            uri: parse_field(uri)?,
            completion_ref: parse_field(completion_ref)?,
            protocol_version: parse_field(protocol_version)?,
            meta: parse_field(meta)?,
            task_param,
        })
    }
}

/// Whether the `notifications` filter of `subscriptions/listen` names tasks. The server
/// then streams their full state, including results.
fn has_task_ids(notifications: Option<&RawValue>) -> serde_json::Result<bool> {
    let Some(filter) = notifications.filter(|raw| raw.get().starts_with('{')) else {
        return Ok(false);
    };
    let [task_ids] = read_protocol_fields(filter.get().as_bytes(), ["taskIds"])?;
    Ok(parse_field::<IgnoredAny>(task_ids)?.is_some())
}

pub(crate) struct ParsedMcpRequest {
    pub(crate) id: Option<Value>,
    pub(crate) method: String,
    pub(crate) is_client_response: bool,
    pub(crate) target_name: Option<String>,
    completion_ref_type: Option<String>,
    pub(super) task_param: Option<TaskParam>,
    /// Whether the client lets the server answer a tool call with a task.
    pub(super) is_task_result_accepted: bool,
    pub(crate) era: McpProtocolEra,
    pub(crate) protocol_version: Option<&'static str>,
    pub(crate) session_id: Option<String>,
    raw_body: Option<Bytes>,
    initialize_version_span: Option<Range<usize>>,
    params_raw: Option<Box<RawValue>>,
    pub(crate) client_capabilities_json: Option<Box<RawValue>>,
    pub(crate) trace_headers: HeaderMap,
    /// The coding agent's turn metadata from `_meta`, if any.
    pub(crate) client_metadata: Option<Map<String, Value>>,
}

impl ParsedMcpRequest {
    pub(crate) fn is_notification(&self) -> bool {
        self.id.is_none() || self.is_client_response
    }

    /// Whether the request starts, reads, changes or watches a task. Ignores the case of
    /// the method, because an upstream might too.
    pub(crate) fn is_task_request(&self) -> bool {
        const PREFIX: &[u8] = b"tasks/";
        self.task_param.is_some()
            || self
                .method
                .as_bytes()
                .get(..PREFIX.len())
                .is_some_and(|prefix| prefix.eq_ignore_ascii_case(PREFIX))
    }

    pub(crate) fn observation_kind(&self) -> Option<McpObservationKind> {
        match self.method.as_str() {
            "tools/call" => Some(McpObservationKind::Tool),
            "prompts/get" | "resources/read" => Some(McpObservationKind::Span),
            _ => None,
        }
    }

    pub(crate) fn tool_name(&self) -> Option<&str> {
        self.target_name
            .as_deref()
            .filter(|_| self.method == "tools/call")
    }

    pub(crate) fn take_params_for_telemetry(&mut self) -> Option<Box<RawValue>> {
        let raw = self.params_raw.take()?;
        (raw.get().len() <= crate::capture::MAX_INPUT_CAPTURE_BYTES).then_some(raw)
    }

    pub(crate) fn drop_params_raw(&mut self) {
        self.params_raw = None;
    }

    pub(crate) fn take_raw_body(&mut self) -> Bytes {
        self.raw_body.take().unwrap_or_default()
    }

    /// Splits an `initialize` body so upstream is asked for the version the
    /// gateway supports. MCP lets a server answer with another version than
    /// requested, so older clients can continue on it instead of failing to
    /// connect. Returns `None` when the body can be forwarded unchanged.
    pub(crate) fn rewrite_initialize_version(&self, raw_body: &Bytes) -> Option<Vec<Bytes>> {
        let span = self.initialize_version_span.as_ref()?;
        Some(vec![
            raw_body.slice(..span.start),
            Bytes::from_static(MCP_LEGACY_PROTOCOL_VERSION.as_bytes()),
            raw_body.slice(span.end..),
        ])
    }
}

pub(crate) enum CapabilityDecision {
    Forward(Bytes),
    Synthetic(Value),
    DropNotification,
}

pub(crate) fn is_valid_session_id(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_graphic())
}

pub(crate) fn extract_response_session_id(
    headers: &HeaderMap,
    era: McpProtocolEra,
    is_success: bool,
) -> Option<&str> {
    if era != McpProtocolEra::Legacy || !is_success {
        return None;
    }
    let raw = single_optional_header(headers, MCP_SESSION_ID_HEADER).ok()??;
    is_valid_session_id(raw).then_some(raw)
}

pub(crate) fn validate_delete_headers(
    headers: &HeaderMap,
) -> Result<ParsedDeleteRequest, DeleteHeaderRejection> {
    let header_version = single_optional_header(headers, MCP_PROTOCOL_VERSION_HEADER)
        .map_err(DeleteHeaderRejection::Protocol)?;
    let protocol_version = match header_version {
        None => None,
        Some(MCP_PROTOCOL_VERSION) => return Err(DeleteHeaderRejection::ModernMethodNotAllowed),
        Some(MCP_LEGACY_PROTOCOL_VERSION) => Some(MCP_LEGACY_PROTOCOL_VERSION),
        Some(other) => {
            return Err(DeleteHeaderRejection::Protocol(
                ProtocolRejection::unsupported_version(
                    &Value::Null,
                    "Unsupported protocol version",
                    Some(other),
                ),
            ));
        }
    };

    let session_id = optional_session_id_header(headers, &Value::Null)
        .map_err(DeleteHeaderRejection::Protocol)?
        .ok_or_else(|| {
            DeleteHeaderRejection::Protocol(ProtocolRejection::jsonrpc(
                StatusCode::BAD_REQUEST,
                &Value::Null,
                JSONRPC_INVALID_REQUEST,
                "Mcp-Session-Id header is required for DELETE",
                None,
            ))
        })?;

    Ok(ParsedDeleteRequest {
        session_id,
        protocol_version,
    })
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
        && !SUPPORTED_MCP_PROTOCOL_VERSIONS.contains(&version_header)
    {
        return Err(ProtocolRejection::unsupported_version(
            &Value::Null,
            "Unsupported protocol version",
            Some(version_header),
        ));
    }

    Ok(())
}

fn forwarded_client_capabilities(meta: &Map<String, Value>) -> Option<Box<RawValue>> {
    meta.get(META_CLIENT_CAPABILITIES_KEY)
        .filter(|val| val.is_object())
        .and_then(|val| serde_json::to_string(val).ok())
        .filter(|raw| raw.len() <= MAX_FORWARDED_CLIENT_CAPABILITIES_BYTES)
        .and_then(|raw| RawValue::from_string(raw).ok())
}

fn declares_tasks_extension(meta: &Map<String, Value>) -> bool {
    meta.get(META_CLIENT_CAPABILITIES_KEY)
        .and_then(|capabilities| capabilities.get("extensions")?.get(TASKS_EXTENSION_KEY))
        .is_some()
}

pub(crate) fn parse_mcp_request(
    headers: &HeaderMap,
    raw_body: Bytes,
) -> Result<ParsedMcpRequest, ProtocolRejection> {
    let envelope = parse_jsonrpc_envelope(&raw_body)?;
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
        if let Some(client_response) =
            try_parse_legacy_client_response(headers, &envelope, &raw_body)?
        {
            return Ok(client_response);
        }
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_REQUEST,
            "JSON-RPC request must specify a non-empty string \"method\"",
            None,
        ));
    };

    validate_method_name(&method, error_id)?;

    if method == "initialize"
        && !matches!(
            envelope.id.as_ref(),
            Some(Value::String(_) | Value::Number(_))
        )
    {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_REQUEST,
            "MCP initialize request must include a string or numeric id",
            None,
        ));
    }

    let params_head = parse_params_head(envelope.params.as_deref(), error_id)?;
    let target_name = extract_target_name(&method, &params_head);
    let completion_ref_type =
        extract_completion_ref_type(&method, params_head.completion_ref, error_id)?;
    let params_meta = params_head.meta.as_ref();
    let params_protocol_version = params_head
        .protocol_version
        .as_ref()
        .and_then(Value::as_str);

    let (era, protocol_version, session_id) = validate_protocol_and_metadata_headers(
        headers,
        params_meta,
        params_protocol_version,
        &method,
        target_name.as_deref(),
        error_id,
    )?;

    let initialize_version_span = match params_protocol_version {
        Some(requested) if method == "initialize" && requested != MCP_LEGACY_PROTOCOL_VERSION => {
            let span = find_initialize_version_span(&raw_body).ok_or_else(|| {
                ProtocolRejection::unsupported_version(
                    error_id,
                    "Unsupported protocol version",
                    Some(requested),
                )
            })?;
            Some(span)
        }
        _ => None,
    };

    let trace_headers = effective_trace_headers(headers, params_meta);
    let client_capabilities_json = params_meta.and_then(forwarded_client_capabilities);

    Ok(ParsedMcpRequest {
        id: envelope.id,
        method,
        is_client_response: false,
        target_name,
        completion_ref_type,
        task_param: params_head.task_param,
        is_task_result_accepted: params_meta.is_some_and(declares_tasks_extension),
        era,
        protocol_version,
        session_id,
        raw_body: Some(raw_body),
        initialize_version_span,
        client_metadata: params_head.meta.and_then(take_agent_metadata),
        params_raw: envelope.params,
        client_capabilities_json,
        trace_headers,
    })
}

/// A server that ignores case or spaces would run these as calls the gateway did not check.
fn validate_method_name(method: &str, error_id: &Value) -> Result<(), ProtocolRejection> {
    if !method.bytes().all(|byte| byte.is_ascii_graphic())
        || super::guardrails::GUARDED_METHODS
            .iter()
            .any(|guarded| method != guarded.name && method.eq_ignore_ascii_case(guarded.name))
    {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_REQUEST,
            "JSON-RPC \"method\" is not a valid MCP method name",
            None,
        ));
    }
    Ok(())
}

fn parse_jsonrpc_envelope(raw_body: &[u8]) -> Result<JsonRpcEnvelope, ProtocolRejection> {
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
        let message = if serde_json::from_slice::<Value>(raw_body).is_ok() {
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
    JsonRpcEnvelope::parse(raw_body).map_err(|_| {
        ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            &Value::Null,
            JSONRPC_INVALID_REQUEST,
            "Request body must be valid JSON",
            None,
        )
    })
}

fn try_parse_legacy_client_response(
    headers: &HeaderMap,
    envelope: &JsonRpcEnvelope,
    raw_body: &Bytes,
) -> Result<Option<ParsedMcpRequest>, ProtocolRejection> {
    if envelope.method.is_some() {
        return Ok(None);
    }
    let has_valid_id = matches!(
        envelope.id.as_ref(),
        Some(Value::String(_) | Value::Number(_))
    );
    let has_response_payload = envelope.result.is_some() ^ envelope.error.is_some();
    if !has_valid_id || !has_response_payload {
        return Ok(None);
    }
    let header_version = single_optional_header(headers, MCP_PROTOCOL_VERSION_HEADER)?;
    if header_version != Some(MCP_LEGACY_PROTOCOL_VERSION) {
        return Ok(None);
    }
    let error_id = envelope.id.as_ref().unwrap_or(&Value::Null);
    let session_id = optional_session_id_header(headers, error_id)?;
    Ok(Some(ParsedMcpRequest {
        id: envelope.id.clone(),
        method: String::new(),
        is_client_response: true,
        target_name: None,
        completion_ref_type: None,
        task_param: None,
        is_task_result_accepted: false,
        era: McpProtocolEra::Legacy,
        protocol_version: Some(MCP_LEGACY_PROTOCOL_VERSION),
        session_id,
        raw_body: Some(raw_body.clone()),
        initialize_version_span: None,
        params_raw: None,
        client_capabilities_json: None,
        trace_headers: HeaderMap::new(),
        client_metadata: None,
    }))
}

fn validate_protocol_and_metadata_headers(
    headers: &HeaderMap,
    params_meta: Option<&Map<String, Value>>,
    params_protocol_version: Option<&str>,
    method: &str,
    target_name: Option<&str>,
    error_id: &Value,
) -> Result<(McpProtocolEra, Option<&'static str>, Option<String>), ProtocolRejection> {
    let header_version = single_optional_header(headers, MCP_PROTOCOL_VERSION_HEADER)?;
    let meta_version = params_meta
        .and_then(|meta| meta.get(META_PROTOCOL_VERSION_KEY))
        .and_then(Value::as_str);

    if let Some(version) = meta_version
        && !SUPPORTED_MCP_PROTOCOL_VERSIONS.contains(&version)
    {
        return Err(ProtocolRejection::unsupported_version(
            error_id,
            "Unsupported protocol version",
            Some(version),
        ));
    }

    if let (Some(header_ver), Some(meta_ver)) = (header_version, meta_version)
        && header_ver != meta_ver
    {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_HEADER_METADATA,
            "MCP-Protocol-Version header does not match _meta protocolVersion",
            None,
        ));
    }

    if method == "initialize" || method == "notifications/initialized" {
        if header_version == Some(MCP_PROTOCOL_VERSION)
            || meta_version == Some(MCP_PROTOCOL_VERSION)
            || (method == "initialize" && params_protocol_version == Some(MCP_PROTOCOL_VERSION))
        {
            return Err(ProtocolRejection::jsonrpc(
                StatusCode::BAD_REQUEST,
                error_id,
                JSONRPC_INVALID_HEADER_METADATA,
                "Legacy initialize handshake cannot use MCP-Protocol-Version: 2026-07-28",
                None,
            ));
        }
        // Strip inbound Mcp-Session-Id on `initialize` to prevent session fixation;
        // `notifications/initialized` still carries the newly issued session ID.
        let session_id = if method == "initialize" {
            None
        } else {
            optional_session_id_header(headers, error_id)?
        };
        return Ok((
            McpProtocolEra::Legacy,
            header_version.map(|_| MCP_LEGACY_PROTOCOL_VERSION),
            session_id,
        ));
    }

    if header_version.is_none() && meta_version.is_none() {
        return Err(ProtocolRejection::unsupported_version(
            error_id,
            "Missing MCP-Protocol-Version header",
            None,
        ));
    }

    let is_modern =
        header_version == Some(MCP_PROTOCOL_VERSION) || meta_version == Some(MCP_PROTOCOL_VERSION);
    if !is_modern {
        let session_id = optional_session_id_header(headers, error_id)?;
        return Ok((
            McpProtocolEra::Legacy,
            Some(MCP_LEGACY_PROTOCOL_VERSION),
            session_id,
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

    Ok((McpProtocolEra::Modern, Some(MCP_PROTOCOL_VERSION), None))
}

fn optional_session_id_header(
    headers: &HeaderMap,
    error_id: &Value,
) -> Result<Option<String>, ProtocolRejection> {
    let Some(session_id) = single_optional_header(headers, MCP_SESSION_ID_HEADER)? else {
        return Ok(None);
    };
    if !is_valid_session_id(session_id) {
        return Err(ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_REQUEST,
            "Mcp-Session-Id header must contain only visible ASCII characters",
            None,
        ));
    }
    Ok(Some(session_id.to_owned()))
}

enum DisabledAction {
    EmptyList(&'static str),
    MethodNotFound,
    DropNotification,
}

fn method_capability_gate(
    method: &str,
    completion_ref_type: Option<&str>,
) -> Option<(McpCapability, DisabledAction)> {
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
        "completion/complete" => match completion_ref_type {
            Some("ref/prompt") => Some((Prompts, MethodNotFound)),
            Some("ref/resource") => Some((Resources, MethodNotFound)),
            _ => None,
        },
        _ => None,
    }
}

pub(super) fn modern_probe_meta() -> Value {
    json!({
        META_PROTOCOL_VERSION_KEY: MCP_PROTOCOL_VERSION,
        META_CLIENT_CAPABILITIES_KEY: {},
    })
}

pub(crate) fn empty_list_result(field: &'static str, era: McpProtocolEra) -> Value {
    match era {
        McpProtocolEra::Modern => json!({
            "resultType": "complete",
            "ttlMs": 0,
            "cacheScope": "private",
            field: [],
        }),
        McpProtocolEra::Legacy => json!({ field: [] }),
    }
}

pub(crate) fn check_request_capabilities(
    request: &mut ParsedMcpRequest,
    server: &McpRemoteServerTarget,
) -> CapabilityDecision {
    let gate = method_capability_gate(
        request.method.as_str(),
        request.completion_ref_type.as_deref(),
    )
    // Only tool calls can run as tasks, so tasks belong to the tools capability.
    .or_else(|| {
        request
            .is_task_request()
            .then_some((McpCapability::Tools, DisabledAction::MethodNotFound))
    });
    if let Some((capability, action)) = gate
        && server.is_disabled(capability)
    {
        let response_id = request.id.as_ref().unwrap_or(&Value::Null);
        return match action {
            DisabledAction::EmptyList(field) => CapabilityDecision::Synthetic(jsonrpc_result(
                response_id,
                &empty_list_result(field, request.era),
            )),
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

/// Rewrites `params.name` (and optionally strips `2026-07-28`-only keys from
/// `params._meta` when forwarding to a `2025-11-25` source) in a single pass
/// using `&RawValue` byte spans, returning zero-copy `Bytes` slices so
/// `params.arguments` (including large numbers) stays untouched at ~1x memory.
pub(crate) fn rewrite_virtual_tools_call_body(
    raw_body: &Bytes,
    new_tool_name: &str,
    strip_modern_meta: bool,
) -> Option<Vec<Bytes>> {
    const MODERN_META_KEYS: [&str; 2] = [META_PROTOCOL_VERSION_KEY, META_CLIENT_CAPABILITIES_KEY];
    #[derive(Deserialize)]
    struct Envelope<'a> {
        #[serde(borrow)]
        params: &'a RawValue,
    }
    #[derive(Deserialize)]
    struct Params<'a> {
        #[serde(borrow)]
        name: &'a RawValue,
        #[serde(borrow, rename = "_meta")]
        meta: Option<&'a RawValue>,
    }

    let envelope: Envelope<'_> = serde_json::from_slice(raw_body).ok()?;
    let params: Params<'_> = serde_json::from_str(envelope.params.get()).ok()?;
    let name_span = raw_value_byte_span(raw_body, params.name)?;
    let encoded_name = Bytes::from(serde_json::to_string(new_tool_name).ok()?);

    let mut edits: Vec<(usize, usize, Bytes)> = vec![(name_span.0, name_span.1, encoded_name)];
    if strip_modern_meta && let Some(raw_meta) = params.meta {
        // Decode only the keys. Re-encoding retained values can round numbers in custom metadata.
        let mut meta_map: BTreeMap<String, &RawValue> =
            serde_json::from_str(raw_meta.get()).ok()?;
        let mut removed = false;
        for key in MODERN_META_KEYS {
            removed |= meta_map.remove(key).is_some();
        }
        if removed {
            let meta_span = raw_value_byte_span(raw_body, raw_meta)?;
            let replacement = Bytes::from(serde_json::to_vec(&meta_map).ok()?);
            edits.push((meta_span.0, meta_span.1, replacement));
        }
    }

    edits.sort_unstable_by_key(|(start, _, _)| *start);
    let mut chunks = Vec::with_capacity(edits.len() * 2 + 1);
    let mut cursor = 0usize;
    for (start, end, replacement) in edits {
        if start < cursor {
            return None;
        }
        chunks.push(raw_body.slice(cursor..start));
        chunks.push(replacement);
        cursor = end;
    }
    chunks.push(raw_body.slice(cursor..));
    Some(chunks)
}

/// Removes the tasks extension from the declared client capabilities, so that upstream
/// answers a tool call with its result instead of a task. Returns `None` when the body does
/// not declare the extension.
pub(super) fn strip_tasks_extension(raw_body: &Bytes) -> Option<Vec<Bytes>> {
    let mut object: &[u8] = raw_body;
    let mut extensions = None;
    for field in [
        "params",
        "_meta",
        META_CLIENT_CAPABILITIES_KEY,
        "extensions",
    ] {
        let [value] = read_protocol_fields(object, [field]).ok()?;
        let value = value?;
        object = value.get().as_bytes();
        extensions = Some(value);
    }
    let extensions = extensions?;
    let mut kept: BTreeMap<String, &RawValue> = serde_json::from_str(extensions.get()).ok()?;
    kept.remove(TASKS_EXTENSION_KEY)?;
    let (start, end) = raw_value_byte_span(raw_body, extensions)?;
    Some(vec![
        raw_body.slice(..start),
        Bytes::from(serde_json::to_vec(&kept).ok()?),
        raw_body.slice(end..),
    ])
}

/// Locates the text between the quotes of `params.protocolVersion`.
fn find_initialize_version_span(raw_body: &Bytes) -> Option<Range<usize>> {
    #[derive(Deserialize)]
    struct Envelope<'a> {
        #[serde(borrow)]
        params: Params<'a>,
    }
    #[derive(Deserialize)]
    struct Params<'a> {
        #[serde(borrow, rename = "protocolVersion")]
        protocol_version: &'a RawValue,
    }

    let envelope: Envelope<'_> = serde_json::from_slice(raw_body).ok()?;
    let (start, end) = raw_value_byte_span(raw_body, envelope.params.protocol_version)?;
    Some(start + 1..end - 1)
}

fn raw_value_byte_span(raw_body: &Bytes, value: &RawValue) -> Option<(usize, usize)> {
    let slice = value.get().as_bytes();
    let start = (slice.as_ptr() as usize).checked_sub(raw_body.as_ptr() as usize)?;
    let end = start.checked_add(slice.len())?;
    (raw_body.get(start..end) == Some(slice)).then_some((start, end))
}

fn deserialize_present<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: Deserializer<'de>,
{
    let _ = IgnoredAny::deserialize(deserializer)?;
    Ok(true)
}

/// Splices `"resultType":"complete"` into a JSON-RPC `result` object using
/// `&RawValue` byte offsets without building a `serde_json::Value` DOM,
/// preserving large integers and high-precision decimals byte-for-byte.
/// Returns `None` when the payload is an error, not a JSON-RPC result object,
/// or already contains a `resultType` key (including `resultType: null`).
pub(crate) fn insert_modern_result_type(raw_json: &[u8]) -> Option<Vec<u8>> {
    #[derive(Deserialize)]
    struct Envelope<'a> {
        #[serde(borrow)]
        result: Option<&'a RawValue>,
        #[serde(borrow)]
        error: Option<&'a RawValue>,
    }
    #[derive(Deserialize)]
    struct ResultTypeProbe {
        #[serde(
            default,
            rename = "resultType",
            deserialize_with = "deserialize_present"
        )]
        has_result_type: bool,
    }

    if !raw_json.trim_ascii_start().starts_with(b"{") {
        return None;
    }
    let envelope: Envelope<'_> = serde_json::from_slice(raw_json).ok()?;
    if envelope.error.is_some_and(|err| err.get().trim() != "null") {
        return None;
    }
    let raw_result = envelope.result?;
    let result_str = raw_result.get();
    if !result_str.starts_with('{') {
        return None;
    }
    let probe: ResultTypeProbe = serde_json::from_str(result_str).ok()?;
    if probe.has_result_type {
        return None;
    }
    let result_bytes = result_str.as_bytes();
    let start = (result_bytes.as_ptr() as usize).checked_sub(raw_json.as_ptr() as usize)?;
    let end = start.checked_add(result_bytes.len())?;
    if raw_json.get(start..end) != Some(result_bytes) {
        return None;
    }
    let insert_pos = start.checked_add(1)?;
    let after_brace = result_str.get(1..)?.trim_start();
    let insertion: &[u8] = if after_brace.starts_with('}') {
        br#""resultType":"complete""#
    } else {
        br#""resultType":"complete","#
    };
    let mut out = Vec::with_capacity(raw_json.len().saturating_add(insertion.len()));
    out.extend_from_slice(raw_json.get(..insert_pos)?);
    out.extend_from_slice(insertion);
    out.extend_from_slice(raw_json.get(insert_pos..)?);
    Some(out)
}

pub(crate) fn needs_capability_response_filtering(
    method: &str,
    server: &McpRemoteServerTarget,
) -> bool {
    method == "initialize" || (method == "server/discover" && server.has_disabled_capabilities())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FilterOutcome {
    Unchanged,
    Modified,
    Invalid,
}

pub(crate) fn jsonrpc_has_error(value: &Value) -> bool {
    value.get("error").is_some_and(|v| !v.is_null())
}

pub(crate) fn jsonrpc_has_result(value: &Value) -> bool {
    value.get("result").is_some_and(|v| !v.is_null())
}

/// Validates negotiated `initialize` protocol versions and strips disabled
/// server capabilities from an upstream `server/discover` or `initialize`
/// response in place. Returns `FilterOutcome::Modified` only when the payload
/// was edited so callers can forward original bytes verbatim whenever no edit
/// occurred.
pub(crate) fn filter_upstream_json_response(
    value: &mut Value,
    method: &str,
    server: &McpRemoteServerTarget,
) -> FilterOutcome {
    if !value.is_object() {
        return FilterOutcome::Invalid;
    }

    let has_error = jsonrpc_has_error(value);
    let has_result = jsonrpc_has_result(value);
    if has_error && (has_result || !value.get("error").is_some_and(Value::is_object)) {
        return FilterOutcome::Invalid;
    }

    if method == "initialize" && !has_error {
        let Some(result) = value.get("result").and_then(Value::as_object) else {
            return FilterOutcome::Invalid;
        };
        let negotiated = result.get("protocolVersion").and_then(Value::as_str);
        if negotiated != Some(MCP_LEGACY_PROTOCOL_VERSION) {
            let id = value.get("id").cloned().unwrap_or(Value::Null);
            *value = unsupported_version_error(
                &id,
                "Upstream MCP server negotiated an unsupported protocol version",
                negotiated,
            );
            return FilterOutcome::Modified;
        }
    }

    if matches!(method, "server/discover" | "initialize")
        && let Some(capabilities) = value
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
            return FilterOutcome::Modified;
        }
    }

    FilterOutcome::Unchanged
}

#[derive(Deserialize)]
struct RawRpcProbe<'a> {
    id: Option<Value>,
    #[serde(borrow)]
    result: Option<&'a RawValue>,
    #[serde(borrow)]
    error: Option<&'a RawValue>,
}

/// Returns `true` when an SSE event's `data` payload is a JSON-RPC response
/// (`result` or `error`) matching `expected_id` when supplied, ignoring empty
/// priming events, notifications, and unrelated response IDs.
pub(crate) fn is_json_rpc_response_payload(payload: &[u8], expected_id: Option<&Value>) -> bool {
    !payload.trim_ascii().is_empty()
        && serde_json::from_slice::<RawRpcProbe<'_>>(payload).is_ok_and(|probe| {
            let has_outcome = probe.result.is_some_and(|raw| raw.get() != "null")
                || probe.error.is_some_and(|raw| raw.get() != "null");
            has_outcome && expected_id.is_none_or(|id| probe.id.as_ref() == Some(id))
        })
}

/// Whether the call failed, the error message, and the captured output.
pub(crate) type ResponseOutcome = (bool, Option<String>, Option<Value>);

const TOOL_ERROR_MESSAGE: &str = "Tool returned isError=true";

fn json_rpc_error_message(code: Option<i64>) -> String {
    match code {
        Some(code) => format!("JSON-RPC error ({code})"),
        None => "JSON-RPC error".to_owned(),
    }
}

/// Extracts telemetry outcome from a parsed JSON-RPC response, taking ownership of
/// `result`/`error` when `include_content` is true to avoid cloning large payloads.
/// Returns `None` when `value` does not answer the request with `expected_id`. Errors
/// count regardless of their id, because servers may not know it when they fail.
pub(crate) fn extract_response_outcome(
    value: &mut Value,
    expected_id: Option<&Value>,
    include_content: bool,
) -> Option<ResponseOutcome> {
    if jsonrpc_has_error(value)
        && let Some(error) = value.get_mut("error")
    {
        let message = if include_content {
            error
                .get("message")
                .and_then(Value::as_str)
                .map(|text| text.chars().take(512).collect::<String>())
                .filter(|text| !text.is_empty())
                .or_else(|| Some(json_rpc_error_message(None)))
        } else {
            Some(json_rpc_error_message(
                error.get("code").and_then(Value::as_i64),
            ))
        };
        let output = include_content.then(|| error.take());
        return Some((true, message, output));
    }

    if expected_id.is_none_or(|id| value.get("id") == Some(id))
        && let Some(result) = value.get_mut("result")
    {
        let is_tool_error = result
            .get("isError")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let error_message = if is_tool_error {
            if include_content {
                extract_tool_error_text(result).or_else(|| Some(TOOL_ERROR_MESSAGE.to_owned()))
            } else {
                Some(TOOL_ERROR_MESSAGE.to_owned())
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
        return Some((is_tool_error, error_message, output));
    }

    None
}

/// Like `extract_response_outcome`, without output, for answers that clients accept but
/// `Value` rejects, such as lone surrogates in strings.
pub(crate) fn probe_response_outcome(
    payload: &[u8],
    expected_id: Option<&Value>,
) -> Option<ResponseOutcome> {
    #[derive(Deserialize)]
    struct ErrorProbe {
        code: i64,
    }
    #[derive(Deserialize)]
    struct ResultProbe {
        #[serde(rename = "isError")]
        is_error: bool,
    }

    let probe: RawRpcProbe<'_> = serde_json::from_slice(payload).ok()?;
    if let Some(error) = probe.error {
        let code = serde_json::from_str::<ErrorProbe>(error.get())
            .ok()
            .map(|error| error.code);
        return Some((true, Some(json_rpc_error_message(code)), None));
    }
    let result = probe
        .result
        .filter(|_| expected_id.is_none_or(|id| probe.id.as_ref() == Some(id)))?;
    let is_tool_error =
        serde_json::from_str::<ResultProbe>(result.get()).is_ok_and(|result| result.is_error);
    let error_message = is_tool_error.then(|| TOOL_ERROR_MESSAGE.to_owned());
    Some((is_tool_error, error_message, None))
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

fn parse_params_head<'a>(
    raw: Option<&'a RawValue>,
    error_id: &Value,
) -> Result<McpParamsHead<'a>, ProtocolRejection> {
    let Some(raw) = raw else {
        return Ok(McpParamsHead::default());
    };
    let invalid = || {
        ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_PARAMS,
            "Invalid params: must be a JSON object without duplicate metadata fields",
            None,
        )
    };
    if !raw.get().trim_start().starts_with('{') {
        return Err(invalid());
    }
    McpParamsHead::parse(raw).map_err(|_| invalid())
}

fn extract_completion_ref_type(
    method: &str,
    raw_ref: Option<&RawValue>,
    error_id: &Value,
) -> Result<Option<String>, ProtocolRejection> {
    if method != "completion/complete" {
        return Ok(None);
    }
    let invalid_ref = || {
        ProtocolRejection::jsonrpc(
            StatusCode::BAD_REQUEST,
            error_id,
            JSONRPC_INVALID_PARAMS,
            "Invalid params.ref: must be a JSON object with a supported ref type",
            None,
        )
    };
    let raw_ref = raw_ref.ok_or_else(invalid_ref)?;
    if !raw_ref.get().trim_start().starts_with('{') {
        return Err(invalid_ref());
    }
    let ref_type = read_protocol_fields(raw_ref.get().as_bytes(), ["type"])
        .and_then(|[ref_type]| parse_field::<Value>(ref_type))
        .map_err(|_| invalid_ref())?;
    let ref_type = ref_type
        .as_ref()
        .and_then(Value::as_str)
        .filter(|value| matches!(*value, "ref/prompt" | "ref/resource"))
        .ok_or_else(invalid_ref)?;
    Ok(Some(ref_type.to_owned()))
}

fn extract_target_name(method: &str, params: &McpParamsHead<'_>) -> Option<String> {
    let raw = match method {
        "tools/call" | "prompts/get" => params.name.as_ref().and_then(Value::as_str),
        "resources/read" | "resources/subscribe" | "resources/unsubscribe" => {
            params.uri.as_ref().and_then(Value::as_str)
        }
        _ => None,
    }?;
    (!raw.trim().is_empty()).then(|| raw.to_owned())
}

/// Keeps only the coding agent's entry of `_meta`.
fn take_agent_metadata(mut meta: Map<String, Value>) -> Option<Map<String, Value>> {
    let entry = meta.remove_entry(CODEX_TURN_METADATA_KEY)?;
    Some(Map::from_iter([entry]))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_mcp_request_rejects_duplicate_type_key_in_completion_ref() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        headers.insert(header::ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert(
            MCP_PROTOCOL_VERSION_HEADER,
            HeaderValue::from_static(MCP_PROTOCOL_VERSION),
        );
        for invalid in [
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":{"ref":{"type":"ref/prompt","type":"ref/other","name":"p"},"argument":{"name":"a","value":"v"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":{"argument":{"name":"a","value":"v"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":{"ref":{"type":"ref/unknown","name":"p"},"argument":{"name":"a","value":"v"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":{"ref":{"type":123,"name":"p"},"argument":{"name":"a","value":"v"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":null}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":[{"type":"ref/prompt"}]}"#.as_slice(),
        ] {
            assert!(parse_mcp_request(&headers, Bytes::copy_from_slice(invalid)).is_err());
        }
        let valid = Bytes::from_static(
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":{"ref":{"type":"ref/prompt","name":"p"},"argument":{"name":"a","value":"v"}}}"#,
        );
        assert!(parse_mcp_request(&headers, valid).is_ok());
    }

    #[test]
    fn parse_mcp_request_rejects_case_folded_and_duplicate_protocol_keys() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        headers.insert(header::ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert(
            MCP_PROTOCOL_VERSION_HEADER,
            HeaderValue::from_static(MCP_PROTOCOL_VERSION),
        );

        for invalid in [
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","Name":"delete_issue","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"Name":"delete_issue","name":"list_issues","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"Name":"delete_issue","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","\u004eame":"delete_issue","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","name":"delete_issue","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":null,"name":"delete_issue","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"ping","Method":"tools/call","params":{"name":"delete_issue","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","arguments":{}},"Params":{"name":"delete_issue","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","arguments":{}},"param\u017f":{"name":"delete_issue","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":{"ref":{"type":"ref/resource","Type":"ref/prompt","name":"p"},"argument":{"name":"a","value":"v"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"completion/complete","params":{"ref":{"type":"ref/resource","name":"p"},"Ref":{"type":"ref/prompt","name":"p"},"argument":{"name":"a","value":"v"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","arguments":{},"Arguments":{"a":"b"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"Tools/Call","params":{"name":"list_issues","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"Tasks/Get","params":{"taskId":"t1"}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call ","params":{"name":"list_issues","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tool\u017f/call","params":{"name":"list_issues","arguments":{}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":"file:///a","URI":"file:///b"}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":"file:///a","ur\u0131":"file:///b"}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"},"_Meta":{"io.modelcontextprotocol/protocolVersion":"2025-11-25"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/ProtocolVersion":"2025-11-25"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/protocolVersion":"2025-11-25"}}}"#.as_slice(),
        ] {
            let result = parse_mcp_request(&headers, Bytes::copy_from_slice(invalid));
            assert!(
                result.is_err(),
                "expected rejection for {}",
                std::str::from_utf8(invalid).unwrap()
            );
        }

        // Legacy initialize also rejects non-canonical protocolVersion keys.
        let mut legacy_headers = HeaderMap::new();
        legacy_headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        legacy_headers.insert(header::ACCEPT, HeaderValue::from_static("application/json"));
        let bad_init = Bytes::from_static(
            br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","ProtocolVersion":"2026-07-28"}}"#,
        );
        assert!(parse_mcp_request(&legacy_headers, bad_init).is_err());

        // Case-variant keys inside `params.arguments` belong to the tool schema and remain valid.
        for valid in [
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","arguments":{"Name":"Alice","Method":"GET","Params":{},"Type":"x"}}}"#.as_slice(),
            br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_issues","_meta":null,"arguments":{}}}"#.as_slice(),
        ] {
            let parsed = parse_mcp_request(&headers, Bytes::copy_from_slice(valid));
            assert!(
                parsed.is_ok(),
                "expected acceptance for {}",
                std::str::from_utf8(valid).unwrap()
            );
        }
    }

    #[test]
    fn insert_modern_result_type_preserves_big_numbers_and_handles_empty_or_existing_results() {
        let legacy = br#"{"jsonrpc":"2.0","id":1,"result":{"structuredContent":{"big":12345678901234567890123,"dec":0.12345678901234567890},"content":[]}}"#;
        let rewritten = insert_modern_result_type(legacy).unwrap();
        let text = std::str::from_utf8(&rewritten).unwrap();
        assert!(text.contains(r#""result":{"resultType":"complete","structuredContent""#));
        assert!(text.contains("12345678901234567890123"));
        assert!(text.contains("0.12345678901234567890"));

        let empty = br#"{"jsonrpc":"2.0","id":2,"result":{}}"#;
        assert_eq!(
            insert_modern_result_type(empty).unwrap(),
            br#"{"jsonrpc":"2.0","id":2,"result":{"resultType":"complete"}}"#,
        );

        let already_modern =
            br#"{"jsonrpc":"2.0","id":3,"result":{"resultType":"complete","content":[]}}"#;
        assert!(insert_modern_result_type(already_modern).is_none());

        let null_result_type =
            br#"{"jsonrpc":"2.0","id":3,"result":{"resultType":null,"content":[]}}"#;
        assert!(insert_modern_result_type(null_result_type).is_none());

        let error_resp = br#"{"jsonrpc":"2.0","id":4,"error":{"code":-32000,"message":"boom"}}"#;
        assert!(insert_modern_result_type(error_resp).is_none());

        let with_modern_meta = Bytes::from_static(
            br#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"src__run","arguments":{"big":9007199254740993},"_meta":{"progressToken":"p1","custom":{"id":12345678901234567890123,"ratio":0.12345678901234567890},"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}"#,
        );
        let chunks = rewrite_virtual_tools_call_body(&with_modern_meta, "run", true).unwrap();
        let stripped: Vec<u8> = chunks.iter().flat_map(|c| c.iter().copied()).collect();
        let stripped_str = std::str::from_utf8(&stripped).unwrap();
        assert!(stripped_str.contains("\"name\":\"run\""));
        assert!(stripped_str.contains("9007199254740993"));
        assert!(stripped_str.contains("\"progressToken\":\"p1\""));
        assert!(stripped_str.contains("12345678901234567890123"));
        assert!(stripped_str.contains("0.12345678901234567890"));
        assert!(!stripped_str.contains("io.modelcontextprotocol/protocolVersion"));
        assert!(!stripped_str.contains("io.modelcontextprotocol/clientCapabilities"));
    }
}
