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
        McpAuthType, McpCapability, McpCredentialStatus, McpRemoteServerTarget, ResolutionError,
    },
    transport,
};

use super::protocol::{
    JSONRPC_INVALID_PARAMS, MCP_LEGACY_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER,
    MCP_SESSION_ID_HEADER, McpProtocolEra, SUPPORTED_MCP_PROTOCOL_VERSIONS, jsonrpc_error,
    jsonrpc_result,
};

const MCP_WWW_AUTHENTICATE_BEARER: &str = r#"Bearer realm="langfuse-ai-gateway""#;
pub(super) const JSONRPC_INTERNAL_ERROR: i64 = -32603;

#[derive(Clone, Copy)]
pub(super) enum CredentialErrorReason {
    Missing,
    UpstreamRejected(StatusCode),
}

pub(super) struct UpstreamCredentialContext<'a> {
    pub(super) server: &'a McpRemoteServerTarget,
    pub(super) request_id: &'a Value,
    pub(super) method: &'a str,
    pub(super) era: McpProtocolEra,
    pub(super) protocol_version: Option<&'static str>,
    pub(super) reason: CredentialErrorReason,
}

#[derive(Default)]
pub(super) struct ForwardedResponseHeaders {
    pub(super) content_type: Option<HeaderValue>,
    pub(super) retry_after: Option<HeaderValue>,
    pub(super) allow: Option<HeaderValue>,
    pub(super) protocol_version: Option<&'static str>,
    pub(super) session_id: Option<HeaderValue>,
}

impl ForwardedResponseHeaders {
    pub(super) fn from_upstream(
        headers: &axum::http::HeaderMap,
        protocol_version: Option<&'static str>,
        session_id: Option<HeaderValue>,
    ) -> Self {
        Self {
            content_type: headers.get(header::CONTENT_TYPE).cloned(),
            retry_after: headers.get(header::RETRY_AFTER).cloned(),
            allow: headers.get(header::ALLOW).cloned(),
            protocol_version,
            session_id,
        }
    }
}

pub(super) enum UpstreamReadError {
    Timeout,
    Capacity,
    TooLarge,
    Transport,
    InvalidSseResponse,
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
            Self::TooLarge | Self::Transport => (
                StatusCode::BAD_GATEWAY,
                "upstream_read_error",
                "Upstream MCP response could not be read",
            ),
            Self::InvalidSseResponse => (
                StatusCode::BAD_GATEWAY,
                "invalid_upstream_response",
                "Upstream MCP response could not be parsed for policy filtering",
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

fn mcp_http_error_origin(code: &str) -> ErrorOrigin {
    match code {
        "upstream_timeout"
        | "upstream_transport_error"
        | "upstream_read_error"
        | "invalid_upstream_url"
        | "blocked_upstream_url" => ErrorOrigin::ProviderTransport,
        "upstream_redirect"
        | "upstream_error"
        | "invalid_upstream_response"
        | "upstream_response_too_large"
        | "upstream_protocol_error" => ErrorOrigin::Provider,
        "invalid_request" => ErrorOrigin::Client,
        _ => ErrorOrigin::Gateway,
    }
}

pub(super) fn mcp_http_error(
    status: StatusCode,
    code: &'static str,
    message: &str,
    correlation: &RequestCorrelation,
) -> Response {
    correlation
        .observation()
        .record_error(mcp_http_error_origin(code), code);
    json_http_error(status, code, message)
}

pub(super) fn method_not_allowed_response(
    correlation: &RequestCorrelation,
    allow: &'static str,
    message: &'static str,
) -> Response {
    correlation
        .observation()
        .record_error(ErrorOrigin::Client, "method_not_allowed");
    let mut response = json_http_error(
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
        message,
    );
    response
        .headers_mut()
        .insert(header::ALLOW, HeaderValue::from_static(allow));
    response
}

pub(super) fn accepted_response(
    protocol_version: Option<&'static str>,
    session_id: Option<HeaderValue>,
) -> Response {
    let mut response = StatusCode::ACCEPTED.into_response();
    apply_mcp_response_headers(response.headers_mut(), protocol_version, session_id);
    response
}

pub(super) fn json_mcp_response(
    status: StatusCode,
    body: Value,
    protocol_version: Option<&'static str>,
) -> Response {
    let mut response = (status, Json(body)).into_response();
    apply_mcp_response_headers(response.headers_mut(), protocol_version, None);
    response
}

pub(super) fn buffered_mcp_response(
    status: StatusCode,
    bytes: Vec<u8>,
    forwarded_headers: ForwardedResponseHeaders,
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
    if let Some(content_type) = forwarded_headers.content_type {
        headers.insert(header::CONTENT_TYPE, content_type);
    }
    if let Some(retry_after) = forwarded_headers.retry_after {
        headers.insert(header::RETRY_AFTER, retry_after);
    }
    if let Some(allow) = forwarded_headers.allow {
        headers.insert(header::ALLOW, allow);
    }
    apply_mcp_response_headers(
        headers,
        forwarded_headers.protocol_version,
        forwarded_headers.session_id,
    );
    response
}

pub(super) fn apply_mcp_response_headers(
    headers: &mut axum::http::HeaderMap,
    protocol_version: Option<&'static str>,
    session_id: Option<HeaderValue>,
) {
    if let Some(version) = protocol_version {
        headers.insert(
            HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
            HeaderValue::from_static(version),
        );
    }
    if let Some(session_id) = session_id {
        headers.insert(HeaderName::from_static(MCP_SESSION_ID_HEADER), session_id);
    }
}

pub(super) fn json_http_error(status: StatusCode, code: &'static str, message: &str) -> Response {
    let mut response = json_mcp_response(
        status,
        json!({
            "error": {
                "code": code,
                "message": message,
            }
        }),
        None,
    );
    if status == StatusCode::UNAUTHORIZED {
        response.headers_mut().insert(
            header::WWW_AUTHENTICATE,
            HeaderValue::from_static(MCP_WWW_AUTHENTICATE_BEARER),
        );
    }
    response
}

struct CredentialFailureDetails {
    origin: ErrorOrigin,
    code: &'static str,
    telemetry_reason: &'static str,
    base_message: String,
}

pub(super) fn upstream_rejected_reason(status: StatusCode) -> &'static str {
    if status == StatusCode::FORBIDDEN {
        "Upstream MCP server rejected configured credentials (HTTP 403)"
    } else {
        "Upstream MCP server rejected configured credentials (HTTP 401)"
    }
}

fn describe_credential_failure(
    server: &McpRemoteServerTarget,
    reason: CredentialErrorReason,
) -> CredentialFailureDetails {
    match reason {
        CredentialErrorReason::Missing => describe_missing_credential(server),
        CredentialErrorReason::UpstreamRejected(status) => {
            describe_rejected_credential(server, status)
        }
    }
}

pub(super) fn missing_credential_instruction_hint(server: &McpRemoteServerTarget) -> String {
    let details = describe_missing_credential(server);
    format_credential_hint(&details.base_message, server.setup_url())
}

fn describe_missing_credential(server: &McpRemoteServerTarget) -> CredentialFailureDetails {
    let is_oauth = matches!(
        server.auth_type(),
        McpAuthType::OauthUser | McpAuthType::OauthClientCredentials
    );
    match server.credential_status() {
        McpCredentialStatus::MissingUserIdentity => CredentialFailureDetails {
            origin: ErrorOrigin::Client,
            code: "mcp_user_gateway_key_required",
            telemetry_reason: "User-scoped gateway key required for MCP server",
            base_message: if is_oauth {
                format!(
                    "MCP server \"{}\" requires a personal OAuth connection, so it must be called with a user-scoped gateway key. Create a personal gateway key and sign in with OAuth in Langfuse",
                    server.name()
                )
            } else {
                format!(
                    "MCP server \"{}\" requires a personal API key, so it must be called with a user-scoped gateway key. Create a personal gateway key and add your API key in Langfuse",
                    server.name()
                )
            },
        },
        McpCredentialStatus::MissingSharedCredential => CredentialFailureDetails {
            origin: ErrorOrigin::Client,
            code: "mcp_upstream_credential_required",
            telemetry_reason: if is_oauth {
                "Missing shared OAuth client credentials for MCP server"
            } else {
                "Missing shared API key for MCP server"
            },
            base_message: if is_oauth {
                format!(
                    "OAuth client credentials required for MCP server \"{}\". Ask an organization admin to configure OAuth credentials in Langfuse",
                    server.name()
                )
            } else {
                format!(
                    "API key required for MCP server \"{}\". Ask an organization admin to configure the server's API key in Langfuse",
                    server.name()
                )
            },
        },
        McpCredentialStatus::MissingUserCredential | McpCredentialStatus::Ready => {
            CredentialFailureDetails {
                origin: ErrorOrigin::Client,
                code: "mcp_upstream_credential_required",
                telemetry_reason: if is_oauth {
                    "Missing per-user OAuth connection for MCP server"
                } else {
                    "Missing per-user API key for MCP server"
                },
                base_message: if is_oauth {
                    format!(
                        "OAuth connection required for MCP server \"{}\". Sign in with OAuth in Langfuse",
                        server.name()
                    )
                } else {
                    format!(
                        "API key required for MCP server \"{}\". Add your API key in Langfuse",
                        server.name()
                    )
                },
            }
        }
    }
}

fn describe_rejected_credential(
    server: &McpRemoteServerTarget,
    status: StatusCode,
) -> CredentialFailureDetails {
    let status_code = status.as_u16();
    let telemetry_reason = upstream_rejected_reason(status);
    match server.auth_type() {
        McpAuthType::OauthUser => CredentialFailureDetails {
            origin: ErrorOrigin::Provider,
            code: "mcp_upstream_credential_invalid",
            telemetry_reason,
            base_message: format!(
                "Upstream MCP server \"{}\" rejected your OAuth token (HTTP {status_code}). Reconnect your account in Langfuse",
                server.name()
            ),
        },
        McpAuthType::ApiKeyUser => CredentialFailureDetails {
            origin: ErrorOrigin::Provider,
            code: "mcp_upstream_credential_invalid",
            telemetry_reason,
            base_message: format!(
                "Upstream MCP server \"{}\" rejected your API key (HTTP {status_code}). Update your API key in Langfuse",
                server.name()
            ),
        },
        McpAuthType::OauthClientCredentials => CredentialFailureDetails {
            origin: ErrorOrigin::Provider,
            code: "mcp_upstream_credential_invalid",
            telemetry_reason,
            base_message: format!(
                "Upstream MCP server \"{}\" rejected the organization's OAuth token (HTTP {status_code}). Ask an organization admin to check OAuth client credentials in Langfuse",
                server.name()
            ),
        },
        McpAuthType::ApiKeyShared | McpAuthType::None => CredentialFailureDetails {
            origin: ErrorOrigin::Provider,
            code: "mcp_upstream_credential_invalid",
            telemetry_reason,
            base_message: format!(
                "Upstream MCP server \"{}\" rejected the organization's API key (HTTP {status_code}). Ask an organization admin to update it in Langfuse",
                server.name()
            ),
        },
    }
}

pub(super) const PENDING_AUTH_SESSION_ID: &str = "lf1-pending-auth";

pub(super) fn upstream_credential_error_response(
    ctx: &UpstreamCredentialContext<'_>,
    correlation: &RequestCorrelation,
) -> (&'static str, Response) {
    let auth_scope = match ctx.server.auth_type() {
        McpAuthType::ApiKeyUser | McpAuthType::OauthUser => "user",
        McpAuthType::ApiKeyShared | McpAuthType::OauthClientCredentials => "shared",
        McpAuthType::None => "none",
    };
    let setup_url = ctx.server.setup_url();
    let details = describe_credential_failure(ctx.server, ctx.reason);
    let full_message = format_credential_hint(&details.base_message, setup_url);
    let auth_data = json!({
        "code": details.code,
        "server": ctx.server.name(),
        "authScope": auth_scope,
        "setupUrl": setup_url,
    });

    correlation
        .observation()
        .record_error(details.origin, details.code);

    // TODO: once gateway-side OAuth lands, branch here on client auth mode (see
    // `AGENTS.md` -> "MCP upstream credential errors"): OAuth clients may
    // receive 401 + WWW-Authenticate at connect time, while static gateway key clients
    // always stay on HTTP 200 MCP responses.
    let body = build_upstream_credential_body(ctx, &full_message, auth_data);
    let mut response = json_mcp_response(StatusCode::OK, body, ctx.protocol_version);
    if ctx.method == "initialize" && matches!(ctx.reason, CredentialErrorReason::Missing) {
        // Placeholder session ID so stateful 2025-11-25 clients carry a session
        // header on subsequent requests and receive 404 (triggering automatic
        // re-initialization per spec) once credentials become ready. Only set on
        // missing credentials — not upstream 401/403 — so rejected keys still
        // surface credential errors on follow-up calls instead of looping on 404.
        response.headers_mut().insert(
            HeaderName::from_static(MCP_SESSION_ID_HEADER),
            HeaderValue::from_static(PENDING_AUTH_SESSION_ID),
        );
    }
    (details.telemetry_reason, response)
}

fn build_upstream_credential_body(
    ctx: &UpstreamCredentialContext<'_>,
    full_message: &str,
    auth_data: Value,
) -> Value {
    if ctx.method == "server/discover" {
        return jsonrpc_result(
            ctx.request_id,
            &build_unauthenticated_discover_result(ctx.server, full_message),
        );
    }

    if ctx.method == "initialize" {
        return jsonrpc_result(
            ctx.request_id,
            &build_unauthenticated_initialize_result(ctx.server, full_message),
        );
    }

    if ctx.method == "tools/call" {
        let mut result = json!({
            "content": [{ "type": "text", "text": full_message }],
            "isError": true,
            "_meta": { "langfuse.gateway.auth": auth_data },
        });
        if ctx.era == McpProtocolEra::Modern
            && let Some(obj) = result.as_object_mut()
        {
            obj.insert("resultType".into(), json!("complete"));
        }
        return jsonrpc_result(ctx.request_id, &result);
    }

    jsonrpc_error(
        ctx.request_id,
        JSONRPC_INTERNAL_ERROR,
        full_message,
        Some(auth_data),
    )
}

fn enabled_capabilities_map(server: &McpRemoteServerTarget) -> serde_json::Map<String, Value> {
    let mut capabilities = serde_json::Map::new();
    for cap in McpCapability::ALL {
        if !server.is_disabled(cap) {
            capabilities.insert(cap.as_str().to_owned(), json!({}));
        }
    }
    capabilities
}

pub(super) fn build_discover_result(
    server_name: &str,
    capabilities: serde_json::Map<String, Value>,
    instructions: Option<&str>,
) -> Value {
    let mut result = serde_json::Map::new();
    result.insert("resultType".into(), json!("complete"));
    result.insert("ttlMs".into(), json!(0));
    result.insert("cacheScope".into(), json!("private"));
    result.insert(
        "supportedVersions".into(),
        json!(SUPPORTED_MCP_PROTOCOL_VERSIONS),
    );
    result.insert("capabilities".into(), Value::Object(capabilities));
    result.insert(
        "_meta".into(),
        json!({
            "io.modelcontextprotocol/serverInfo": {
                "name": server_name,
                "version": "1.0.0",
            },
        }),
    );
    if let Some(instructions) = instructions {
        result.insert(
            "instructions".into(),
            Value::String(instructions.to_owned()),
        );
    }
    Value::Object(result)
}

pub(super) fn build_initialize_result(
    server_name: &str,
    capabilities: serde_json::Map<String, Value>,
    instructions: Option<&str>,
) -> Value {
    let mut result = serde_json::Map::new();
    result.insert("protocolVersion".into(), json!(MCP_LEGACY_PROTOCOL_VERSION));
    result.insert("capabilities".into(), Value::Object(capabilities));
    result.insert(
        "serverInfo".into(),
        json!({
            "name": server_name,
            "version": "1.0.0",
        }),
    );
    if let Some(instructions) = instructions {
        result.insert(
            "instructions".into(),
            Value::String(instructions.to_owned()),
        );
    }
    Value::Object(result)
}

fn build_unauthenticated_discover_result(
    server: &McpRemoteServerTarget,
    instructions: &str,
) -> Value {
    build_discover_result(
        server.name(),
        enabled_capabilities_map(server),
        Some(instructions),
    )
}

fn build_unauthenticated_initialize_result(
    server: &McpRemoteServerTarget,
    instructions: &str,
) -> Value {
    build_initialize_result(
        server.name(),
        enabled_capabilities_map(server),
        Some(instructions),
    )
}

#[derive(Clone, Copy)]
pub(super) enum ToolRejection {
    NotAllowed,
    NotFound,
}

pub(super) fn tool_rejection_error_response(
    rejection: ToolRejection,
    server_name: &str,
    request_id: &Value,
    tool_name: &str,
    protocol_version: Option<&'static str>,
    correlation: &RequestCorrelation,
) -> (String, Response) {
    let (code, message) = match rejection {
        ToolRejection::NotAllowed => (
            "mcp_tool_not_allowed",
            if tool_name.is_empty() {
                "Tool call is not allowed by your MCP access policy".to_owned()
            } else {
                format!("Tool '{tool_name}' is not allowed by your MCP access policy")
            },
        ),
        ToolRejection::NotFound => (
            "mcp_tool_not_found",
            if tool_name.is_empty() {
                format!("Tool is not available on virtual MCP server '{server_name}'")
            } else {
                format!("Tool '{tool_name}' is not available on virtual MCP server '{server_name}'")
            },
        ),
    };
    correlation
        .observation()
        .record_error(ErrorOrigin::Client, code);
    let body = jsonrpc_error(
        request_id,
        JSONRPC_INVALID_PARAMS,
        &message,
        Some(json!({
            "code": code,
            "server": server_name,
            "tool": tool_name,
        })),
    );
    (
        message,
        json_mcp_response(StatusCode::OK, body, protocol_version),
    )
}

fn format_credential_hint(base: &str, setup_url: Option<&str>) -> String {
    match setup_url {
        Some(url) => format!("{base}: {url}"),
        None => format!("{base}."),
    }
}

#[cfg(test)]
mod tests {
    use super::mcp_http_error_origin;
    use crate::observability::ErrorOrigin;

    #[test]
    fn mcp_http_error_origin_splits_upstream_from_gateway_errors() {
        for code in [
            "upstream_timeout",
            "upstream_transport_error",
            "upstream_read_error",
            "invalid_upstream_url",
            "blocked_upstream_url",
        ] {
            assert_eq!(
                mcp_http_error_origin(code),
                ErrorOrigin::ProviderTransport,
                "{code}"
            );
        }
        for code in [
            "upstream_redirect",
            "upstream_error",
            "invalid_upstream_response",
            "upstream_response_too_large",
            "upstream_protocol_error",
        ] {
            assert_eq!(mcp_http_error_origin(code), ErrorOrigin::Provider, "{code}");
        }
        assert_eq!(
            mcp_http_error_origin("invalid_request"),
            ErrorOrigin::Client
        );
        for code in ["capacity", "serialization_error", "unknown_internal_error"] {
            assert_eq!(mcp_http_error_origin(code), ErrorOrigin::Gateway, "{code}");
        }
    }
}
