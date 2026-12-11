use std::time::Duration;

use axum::{
    Json,
    body::Body,
    http::{HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};

use crate::{
    correlation::RequestCorrelation, http::InferenceHttpError, inference::MemoryReservation,
    observability::ErrorOrigin, resolution::ResolutionError, transport,
};

use super::protocol::{MCP_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION_HEADER};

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
    error: &ResolutionError,
    correlation: &RequestCorrelation,
) -> Response {
    let (origin, reason) = crate::inference::resolution_origin(error);
    correlation.observation().record_error(origin, reason);

    let (status, code, message) = match error {
        ResolutionError::InvalidCredential | ResolutionError::Authentication => (
            StatusCode::UNAUTHORIZED,
            "invalid_api_key",
            "Invalid gateway credential",
        ),
        ResolutionError::McpNotEnabled => (
            StatusCode::FORBIDDEN,
            "mcp_not_enabled",
            "MCP gateway is not enabled in this environment",
        ),
        ResolutionError::Forbidden => (
            StatusCode::FORBIDDEN,
            "permission_denied",
            "Gateway access forbidden",
        ),
        ResolutionError::McpServerNotFound | ResolutionError::NoRoute => (
            StatusCode::NOT_FOUND,
            "mcp_server_not_found",
            "MCP server not found",
        ),
        ResolutionError::RateLimited(limit) => {
            let mut response = json_http_error(
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limit_exceeded",
                limit.message(),
            );
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, limit.retry_after_secs().into());
            return response;
        }
        ResolutionError::InvalidRequest => (
            StatusCode::BAD_REQUEST,
            "invalid_request",
            "Invalid MCP gateway request",
        ),
        ResolutionError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "resolution_timeout",
            "Gateway resolution timed out",
        ),
        ResolutionError::Busy
        | ResolutionError::Unavailable
        | ResolutionError::Transport
        | ResolutionError::Configuration
        | ResolutionError::InvalidResponse
        | ResolutionError::ResponseTooLarge
        | ResolutionError::ModelNotAllowed
        | ResolutionError::ReasoningLevelNotAllowed
        | ResolutionError::FastModeNotAllowed
        | ResolutionError::SpendLimitExceeded(_)
        | ResolutionError::SpendLimitUnavailable
        | ResolutionError::SpendLimitUnpricedModel
        | ResolutionError::GuardrailBlocked(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            "service_unavailable",
            "MCP gateway is temporarily unavailable",
        ),
    };

    json_http_error(status, code, message)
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

pub(super) fn json_bytes_mcp_response(
    status: StatusCode,
    body: Vec<u8>,
    deadline: tokio::time::Instant,
    stall_timeout: Duration,
    reservation: MemoryReservation,
) -> Response {
    let body = transport::relay_buffered(body, deadline, stall_timeout, reservation);
    let mut response = Response::new(body);
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    headers.insert(
        HeaderName::from_static(MCP_PROTOCOL_VERSION_HEADER),
        HeaderValue::from_static(MCP_PROTOCOL_VERSION),
    );
    response
}

pub(super) fn raw_mcp_response(
    status: StatusCode,
    raw_bytes: Vec<u8>,
    content_type: Option<HeaderValue>,
    deadline: tokio::time::Instant,
    stall_timeout: Duration,
    reservation: MemoryReservation,
) -> Response {
    let body = if raw_bytes.is_empty() {
        drop(reservation);
        Body::empty()
    } else {
        transport::relay_buffered(raw_bytes, deadline, stall_timeout, reservation)
    };
    let mut response = Response::new(body);
    *response.status_mut() = status;
    if let Some(content_type) = content_type {
        response
            .headers_mut()
            .insert(header::CONTENT_TYPE, content_type);
    }
    response.headers_mut().insert(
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
