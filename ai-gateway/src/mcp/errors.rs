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
