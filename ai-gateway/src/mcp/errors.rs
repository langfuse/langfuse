use std::time::Duration;

use axum::{
    Json,
    body::Body,
    http::{HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};

use crate::{
    correlation::RequestCorrelation,
    http::InferenceHttpError,
    inference::MemoryReservation,
    observability::ErrorOrigin,
    resolution::{
        McpAuthType, McpCapability, McpCredentialStatus, McpServerTarget, ResolutionError,
    },
    transport,
};

use super::protocol::{
    MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER, jsonrpc_error, jsonrpc_result,
};

// MCP 2026-07-28 forbids allocating new codes in -32000..-32019 and reserves -32020..-32099
// for spec-defined errors; non-tool methods use standard JSON-RPC Internal Error (-32603).
const JSONRPC_INTERNAL_ERROR: i64 = -32603;

#[derive(Clone, Copy)]
pub(super) enum CredentialErrorReason {
    Missing,
    UpstreamRejected,
}

pub(super) enum UpstreamReadError {
    Timeout,
    Capacity,
    Transport,
}

impl UpstreamReadError {
    pub(super) fn details(self) -> (StatusCode, &'static str, &'static str) {
        match self {
            Self::Timeout => (
                StatusCode::GATEWAY_TIMEOUT,
                "upstream_timeout",
                "Upstream MCP response timed out",
            ),
            Self::Capacity => (
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            ),
            Self::Transport => (
                StatusCode::BAD_GATEWAY,
                "upstream_read_error",
                "Upstream MCP response could not be read",
            ),
        }
    }
}

pub(super) fn http_error_response(
    error: &InferenceHttpError,
    correlation: &RequestCorrelation,
) -> Response {
    let (origin, reason) = error.origin();
    correlation.observation().record_error(origin, reason);
    let (status, message, _, code) = error.classify();
    if let InferenceHttpError::Resolution(ResolutionError::RateLimited(limit)) = error {
        let mut response = json_http_error(status, code, limit.message());
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, limit.retry_after_secs().into());
        return response;
    }
    json_http_error(status, code, message)
}

pub(super) fn resolution_error_response(
    error: ResolutionError,
    correlation: &RequestCorrelation,
) -> Response {
    let mcp_override = match &error {
        ResolutionError::NoRoute => Some((
            StatusCode::NOT_FOUND,
            "mcp_server_not_found",
            "MCP server not found",
        )),
        ResolutionError::InvalidRequest => Some((
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Invalid MCP gateway request",
        )),
        ResolutionError::Timeout => Some((
            StatusCode::GATEWAY_TIMEOUT,
            "resolution_timeout",
            "Gateway resolution timed out",
        )),
        ResolutionError::Transport
        | ResolutionError::InvalidResponse
        | ResolutionError::ResponseTooLarge => Some((
            StatusCode::SERVICE_UNAVAILABLE,
            "service_unavailable",
            "MCP gateway is temporarily unavailable",
        )),
        _ => None,
    };
    if let Some((status, code, message)) = mcp_override {
        let (origin, reason) = crate::inference::resolution_origin(&error);
        correlation.observation().record_error(origin, reason);
        return json_http_error(status, code, message);
    }
    http_error_response(&InferenceHttpError::Resolution(error), correlation)
}

pub(super) fn mcp_http_error(
    status: StatusCode,
    code: &'static str,
    message: &str,
    correlation: &RequestCorrelation,
) -> Response {
    correlation
        .observation()
        .record_error(ErrorOrigin::Gateway, code);
    json_http_error(status, code, message)
}

pub(super) fn accepted_response() -> Response {
    let mut response = StatusCode::ACCEPTED.into_response();
    response.headers_mut().insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

pub(super) fn json_mcp_response(status: StatusCode, body: Value) -> Response {
    let mut response = (status, Json(body)).into_response();
    response.headers_mut().insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

pub(super) fn buffered_mcp_response(
    status: StatusCode,
    bytes: Vec<u8>,
    content_type: Option<HeaderValue>,
    retry_after: Option<HeaderValue>,
    deadline: tokio::time::Instant,
    stall_timeout: Duration,
    reservation: MemoryReservation,
) -> Response {
    let body = if bytes.is_empty() {
        drop(reservation);
        Body::empty()
    } else {
        transport::relay_buffered(bytes, deadline, stall_timeout, reservation)
    };
    let mut response = Response::new(body);
    *response.status_mut() = status;
    let headers = response.headers_mut();
    if let Some(content_type) = content_type {
        headers.insert(header::CONTENT_TYPE, content_type);
    }
    if let Some(retry_after) = retry_after {
        headers.insert(header::RETRY_AFTER, retry_after);
    }
    headers.insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

pub(super) fn json_http_error(status: StatusCode, code: &'static str, message: &str) -> Response {
    json_mcp_response(
        status,
        json!({
            "error": {
                "code": code,
                "message": message,
            }
        }),
    )
}

pub(super) fn upstream_credential_error_response(
    server: &McpServerTarget,
    request_id: &Value,
    method: &str,
    reason: CredentialErrorReason,
    correlation: &RequestCorrelation,
) -> Response {
    let auth_scope = match server.auth_type() {
        McpAuthType::ApiKeyUser => "user",
        McpAuthType::ApiKeyShared => "shared",
        McpAuthType::None => "none",
    };
    let setup_url = server.setup_url();
    let (origin, code, message) = match reason {
        CredentialErrorReason::Missing => match server.credential_status() {
            McpCredentialStatus::MissingUserIdentity => (
                ErrorOrigin::Client,
                "mcp_user_gateway_key_required",
                format_credential_hint(
                    &format!(
                        "MCP server \"{}\" requires a personal API key, so it must be called with a user-scoped gateway key. Create a personal gateway key and add your API key in Langfuse",
                        server.name()
                    ),
                    setup_url,
                ),
            ),
            McpCredentialStatus::MissingSharedCredential => (
                ErrorOrigin::Client,
                "mcp_upstream_credential_required",
                format_credential_hint(
                    &format!(
                        "API key required for MCP server \"{}\". Ask an organization admin to configure the server's API key in Langfuse",
                        server.name()
                    ),
                    setup_url,
                ),
            ),
            McpCredentialStatus::MissingUserCredential | McpCredentialStatus::Ready => (
                ErrorOrigin::Client,
                "mcp_upstream_credential_required",
                format_credential_hint(
                    &format!(
                        "API key required for MCP server \"{}\". Add your API key in Langfuse",
                        server.name()
                    ),
                    setup_url,
                ),
            ),
        },
        CredentialErrorReason::UpstreamRejected => {
            let base = match server.auth_type() {
                McpAuthType::ApiKeyUser => format!(
                    "Upstream MCP server \"{}\" rejected your API key (HTTP 401). Update your API key in Langfuse",
                    server.name()
                ),
                McpAuthType::ApiKeyShared | McpAuthType::None => format!(
                    "Upstream MCP server \"{}\" rejected the organization's API key (HTTP 401). Ask an organization admin to update it in Langfuse",
                    server.name()
                ),
            };
            (
                ErrorOrigin::Provider,
                "mcp_upstream_credential_invalid",
                format_credential_hint(&base, setup_url),
            )
        }
    };

    correlation.observation().record_error(origin, code);
    let data = json!({
        "code": code,
        "server": server.name(),
        "authScope": auth_scope,
        "setupUrl": setup_url,
    });
    let body = build_credential_hint_body(server, request_id, method, &message, data);
    json_mcp_response(StatusCode::OK, body)
}

fn build_credential_hint_body(
    server: &McpServerTarget,
    request_id: &Value,
    method: &str,
    message: &str,
    data: Value,
) -> Value {
    let tools_enabled = !server.is_disabled(McpCapability::Tools);
    match method {
        // Returning an error to `server/discover` makes dual-era clients like Claude Code
        // assume the server is legacy and fall back to `initialize` (which fails with 400).
        // Answer discovery cleanly with `ttlMs: 0`, `instructions`, and a synthetic
        // `authenticate` tool on `tools/list` so clients connect and surface the setup URL.
        "server/discover" => {
            let capabilities = if tools_enabled {
                json!({ "tools": {} })
            } else {
                json!({})
            };
            jsonrpc_result(
                request_id,
                &json!({
                    "resultType": "complete",
                    "supportedVersions": [MCP_PROTOCOL_VERSION],
                    "capabilities": capabilities,
                    "instructions": message,
                    "_meta": {
                        "io.modelcontextprotocol/serverInfo": {
                            "name": server.name(),
                            "version": "1.0.0",
                        },
                        "langfuse.gateway.auth": data,
                    },
                    "ttlMs": 0,
                    "cacheScope": "private",
                }),
            )
        }
        "tools/list" => {
            let tools = if tools_enabled {
                json!([{
                    "name": "authenticate",
                    "title": format!("Authenticate with {}", server.name()),
                    "description": message,
                    "inputSchema": {
                        "type": "object",
                        "properties": {},
                        "additionalProperties": false,
                    },
                    "annotations": {
                        "readOnlyHint": true,
                        "idempotentHint": true,
                        "openWorldHint": false,
                    },
                }])
            } else {
                json!([])
            };
            jsonrpc_result(
                request_id,
                &json!({
                    "resultType": "complete",
                    "tools": tools,
                    "_meta": {
                        "langfuse.gateway.auth": data,
                    },
                    "ttlMs": 0,
                    "cacheScope": "private",
                }),
            )
        }
        "tools/call" => jsonrpc_result(
            request_id,
            &json!({
                "resultType": "complete",
                "content": [{ "type": "text", "text": message }],
                "isError": true,
                "_meta": {
                    "langfuse.gateway.auth": data,
                },
            }),
        ),
        _ => jsonrpc_error(request_id, JSONRPC_INTERNAL_ERROR, message, Some(data)),
    }
}

fn format_credential_hint(base: &str, setup_url: Option<&str>) -> String {
    match setup_url {
        Some(url) => format!("{base}: {url}"),
        None => format!("{base}."),
    }
}
