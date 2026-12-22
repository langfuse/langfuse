use std::{collections::BTreeMap, fmt};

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
    telemetry::McpObservationKind,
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
const META_PROTOCOL_VERSION_LOWER: &str = "io.modelcontextprotocol/protocolversion";
const META_CLIENT_CAPABILITIES_KEY: &str = "io.modelcontextprotocol/clientCapabilities";
const META_CLIENT_CAPABILITIES_LOWER: &str = "io.modelcontextprotocol/clientcapabilities";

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

/// Case-insensitive comparison against an ASCII lowercase canonical key,
/// including Unicode simple case folds into ASCII (`\u{017F}` -> `s`,
/// `\u{212A}` -> `k`) used by Go's `encoding/json`.
fn eq_folded_ascii(key: &str, canonical_ascii_lower: &str) -> bool {
    if key.is_ascii() {
        return key.eq_ignore_ascii_case(canonical_ascii_lower);
    }
    let mut target = canonical_ascii_lower.bytes();
    for ch in key.chars() {
        let folded = match ch {
            '\u{017F}' => b's',
            '\u{212A}' => b'k',
            c => match u8::try_from(c) {
                Ok(byte) if byte.is_ascii() => byte.to_ascii_lowercase(),
                _ => return false,
            },
        };
        if target.next() != Some(folded) {
            return false;
        }
    }
    target.next().is_none()
}

fn reject_folded_collision(
    key: &str,
    canonical_ascii_lower_keys: &[&str],
) -> Result<(), &'static str> {
    if canonical_ascii_lower_keys
        .iter()
        .any(|canonical| eq_folded_ascii(key, canonical))
    {
        return Err("non-canonical case variant of protocol field");
    }
    Ok(())
}

struct KeySeed<T>(fn(&str) -> Result<T, &'static str>);

impl<'de, T> de::DeserializeSeed<'de> for KeySeed<T> {
    type Value = T;

    fn deserialize<D>(self, deserializer: D) -> Result<Self::Value, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct KeyVisitor<T>(fn(&str) -> Result<T, &'static str>);

        impl<T> Visitor<'_> for KeyVisitor<T> {
            type Value = T;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a JSON object key")
            }

            fn visit_str<E: de::Error>(self, key: &str) -> Result<Self::Value, E> {
                (self.0)(key).map_err(E::custom)
            }
        }

        deserializer.deserialize_identifier(KeyVisitor(self.0))
    }
}

fn set_unique_field<'de, A, T>(
    slot: &mut Option<T>,
    field_name: &'static str,
    map: &mut A,
) -> Result<(), A::Error>
where
    A: MapAccess<'de>,
    T: Deserialize<'de>,
{
    if slot.is_some() {
        return Err(de::Error::duplicate_field(field_name));
    }
    *slot = Some(map.next_value()?);
    Ok(())
}

struct JsonRpcEnvelope {
    jsonrpc: Option<Value>,
    id: Option<Value>,
    method: Option<Value>,
    params: Option<Box<RawValue>>,
    result: Option<Box<RawValue>>,
    error: Option<Box<RawValue>>,
}

impl<'de> Deserialize<'de> for JsonRpcEnvelope {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        enum Field {
            Jsonrpc,
            Id,
            Method,
            Params,
            Result,
            Error,
            Ignore,
        }

        struct EnvelopeVisitor;

        impl<'de> Visitor<'de> for EnvelopeVisitor {
            type Value = JsonRpcEnvelope;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a JSON-RPC envelope object")
            }

            fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut jsonrpc: Option<Option<Value>> = None;
                let mut id: Option<Option<Value>> = None;
                let mut method: Option<Option<Value>> = None;
                let mut params: Option<Box<RawValue>> = None;
                let mut result: Option<Option<Box<RawValue>>> = None;
                let mut error: Option<Option<Box<RawValue>>> = None;

                while let Some(field) = map.next_key_seed(KeySeed(|key| match key {
                    "jsonrpc" => Ok(Field::Jsonrpc),
                    "id" => Ok(Field::Id),
                    "method" => Ok(Field::Method),
                    "params" => Ok(Field::Params),
                    "result" => Ok(Field::Result),
                    "error" => Ok(Field::Error),
                    _ => reject_folded_collision(
                        key,
                        &["jsonrpc", "id", "method", "params", "result", "error"],
                    )
                    .map(|()| Field::Ignore),
                }))? {
                    match field {
                        Field::Jsonrpc => set_unique_field(&mut jsonrpc, "jsonrpc", &mut map)?,
                        Field::Id => set_unique_field(&mut id, "id", &mut map)?,
                        Field::Method => set_unique_field(&mut method, "method", &mut map)?,
                        Field::Params => set_unique_field(&mut params, "params", &mut map)?,
                        Field::Result => set_unique_field(&mut result, "result", &mut map)?,
                        Field::Error => set_unique_field(&mut error, "error", &mut map)?,
                        Field::Ignore => {
                            let _ = map.next_value::<IgnoredAny>()?;
                        }
                    }
                }

                Ok(JsonRpcEnvelope {
                    jsonrpc: jsonrpc.flatten(),
                    id: id.flatten(),
                    method: method.flatten(),
                    params,
                    result: result.flatten(),
                    error: error.flatten(),
                })
            }
        }

        deserializer.deserialize_map(EnvelopeVisitor)
    }
}

struct StrictMetaMap(Map<String, Value>);

impl<'de> Deserialize<'de> for StrictMetaMap {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct StrictMetaMapVisitor;

        impl<'de> Visitor<'de> for StrictMetaMapVisitor {
            type Value = StrictMetaMap;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a JSON object")
            }

            fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut out = Map::new();
                while let Some(key) = map.next_key::<String>()? {
                    if key != META_PROTOCOL_VERSION_KEY && key != META_CLIENT_CAPABILITIES_KEY {
                        reject_folded_collision(
                            &key,
                            &[META_PROTOCOL_VERSION_LOWER, META_CLIENT_CAPABILITIES_LOWER],
                        )
                        .map_err(de::Error::custom)?;
                    }
                    if out.contains_key(&key) {
                        return Err(de::Error::custom("duplicate field in _meta"));
                    }
                    let value = map.next_value::<Value>()?;
                    out.insert(key, value);
                }
                Ok(StrictMetaMap(out))
            }
        }

        deserializer.deserialize_map(StrictMetaMapVisitor)
    }
}

#[derive(Default)]
struct McpParamsHead {
    name: Option<Value>,
    uri: Option<Value>,
    completion_ref: Option<Box<RawValue>>,
    protocol_version: Option<Value>,
    meta: Option<Map<String, Value>>,
}

impl<'de> Deserialize<'de> for McpParamsHead {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        enum Field {
            Name,
            Uri,
            Ref,
            ProtocolVersion,
            Meta,
            Ignore,
        }

        struct ParamsVisitor;

        impl<'de> Visitor<'de> for ParamsVisitor {
            type Value = McpParamsHead;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("an MCP params object")
            }

            fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut name: Option<Option<Value>> = None;
                let mut uri: Option<Option<Value>> = None;
                let mut completion_ref: Option<Option<Box<RawValue>>> = None;
                let mut protocol_version: Option<Option<Value>> = None;
                let mut meta: Option<Option<StrictMetaMap>> = None;

                while let Some(field) = map.next_key_seed(KeySeed(|key| match key {
                    "name" => Ok(Field::Name),
                    "uri" => Ok(Field::Uri),
                    "ref" => Ok(Field::Ref),
                    "protocolVersion" => Ok(Field::ProtocolVersion),
                    "_meta" => Ok(Field::Meta),
                    _ => reject_folded_collision(
                        key,
                        &["name", "uri", "ref", "protocolversion", "_meta"],
                    )
                    .map(|()| Field::Ignore),
                }))? {
                    match field {
                        Field::Name => set_unique_field(&mut name, "name", &mut map)?,
                        Field::Uri => set_unique_field(&mut uri, "uri", &mut map)?,
                        Field::Ref => set_unique_field(&mut completion_ref, "ref", &mut map)?,
                        Field::ProtocolVersion => {
                            set_unique_field(&mut protocol_version, "protocolVersion", &mut map)?;
                        }
                        Field::Meta => set_unique_field(&mut meta, "_meta", &mut map)?,
                        Field::Ignore => {
                            let _ = map.next_value::<IgnoredAny>()?;
                        }
                    }
                }

                Ok(McpParamsHead {
                    name: name.flatten(),
                    uri: uri.flatten(),
                    completion_ref: completion_ref.flatten(),
                    protocol_version: protocol_version.flatten(),
                    meta: meta.flatten().map(|StrictMetaMap(map)| map),
                })
            }
        }

        deserializer.deserialize_map(ParamsVisitor)
    }
}

struct CompletionRefHead {
    ref_type: Option<Value>,
}

impl<'de> Deserialize<'de> for CompletionRefHead {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct CompletionRefVisitor;

        impl<'de> Visitor<'de> for CompletionRefVisitor {
            type Value = CompletionRefHead;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a completion ref object")
            }

            fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut ref_type: Option<Option<Value>> = None;

                while let Some(is_type) = map.next_key_seed(KeySeed(|key| {
                    if key == "type" {
                        Ok(true)
                    } else {
                        reject_folded_collision(key, &["type"]).map(|()| false)
                    }
                }))? {
                    if is_type {
                        set_unique_field(&mut ref_type, "type", &mut map)?;
                    } else {
                        let _ = map.next_value::<IgnoredAny>()?;
                    }
                }

                Ok(CompletionRefHead {
                    ref_type: ref_type.flatten(),
                })
            }
        }

        deserializer.deserialize_map(CompletionRefVisitor)
    }
}

pub(crate) struct ParsedMcpRequest {
    pub(crate) id: Option<Value>,
    pub(crate) method: String,
    pub(crate) is_client_response: bool,
    pub(crate) target_name: Option<String>,
    completion_ref_type: Option<String>,
    pub(crate) era: McpProtocolEra,
    pub(crate) protocol_version: Option<&'static str>,
    pub(crate) session_id: Option<String>,
    raw_body: Option<Bytes>,
    params_raw: Option<Box<RawValue>>,
    pub(crate) client_capabilities_json: Option<Box<RawValue>>,
    pub(crate) trace_headers: HeaderMap,
}

impl ParsedMcpRequest {
    pub(crate) fn is_notification(&self) -> bool {
        self.id.is_none() || self.is_client_response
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

    pub(crate) fn take_raw_body(&mut self) -> Bytes {
        self.raw_body.take().unwrap_or_default()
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
        extract_completion_ref_type(&method, params_head.completion_ref.as_deref(), error_id)?;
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

    let trace_headers = effective_trace_headers(headers, params_meta);
    let client_capabilities_json = params_meta
        .and_then(|meta| meta.get(META_CLIENT_CAPABILITIES_KEY))
        .filter(|val| val.is_object())
        .and_then(|val| serde_json::to_string(val).ok())
        .filter(|raw| raw.len() <= MAX_FORWARDED_CLIENT_CAPABILITIES_BYTES)
        .and_then(|raw| RawValue::from_string(raw).ok());

    Ok(ParsedMcpRequest {
        id: envelope.id,
        method,
        is_client_response: false,
        target_name,
        completion_ref_type,
        era,
        protocol_version,
        session_id,
        raw_body: Some(raw_body),
        params_raw: envelope.params,
        client_capabilities_json,
        trace_headers,
    })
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
    serde_json::from_slice::<JsonRpcEnvelope>(raw_body).map_err(|_| {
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
        era: McpProtocolEra::Legacy,
        protocol_version: Some(MCP_LEGACY_PROTOCOL_VERSION),
        session_id,
        raw_body: Some(raw_body.clone()),
        params_raw: None,
        client_capabilities_json: None,
        trace_headers: HeaderMap::new(),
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
        if method == "initialize"
            && let Some(requested_version) = params_protocol_version
            && requested_version != MCP_LEGACY_PROTOCOL_VERSION
        {
            return Err(ProtocolRejection::unsupported_version(
                error_id,
                "Unsupported protocol version",
                Some(requested_version),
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
    if let Some((capability, action)) = method_capability_gate(
        request.method.as_str(),
        request.completion_ref_type.as_deref(),
    ) && server.is_disabled(capability)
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

/// Extracts telemetry outcome from a parsed JSON-RPC response, taking ownership of
/// `result`/`error` when `include_content` is true to avoid cloning large payloads.
pub(crate) fn extract_response_outcome(
    value: &mut Value,
    include_content: bool,
) -> (bool, Option<String>, Option<Value>) {
    if jsonrpc_has_error(value)
        && let Some(error) = value.get_mut("error")
    {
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

    if jsonrpc_has_result(value)
        && let Some(result) = value.get_mut("result")
    {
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

fn parse_params_head(
    raw: Option<&RawValue>,
    error_id: &Value,
) -> Result<McpParamsHead, ProtocolRejection> {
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
    serde_json::from_str::<McpParamsHead>(raw.get()).map_err(|_| invalid())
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
    let parsed_ref: CompletionRefHead =
        serde_json::from_str(raw_ref.get()).map_err(|_| invalid_ref())?;
    let ref_type = parsed_ref
        .ref_type
        .as_ref()
        .and_then(Value::as_str)
        .filter(|value| matches!(*value, "ref/prompt" | "ref/resource"))
        .ok_or_else(invalid_ref)?;
    Ok(Some(ref_type.to_owned()))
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
            br#"{"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"uri":"file:///a","URI":"file:///b"}}"#.as_slice(),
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
