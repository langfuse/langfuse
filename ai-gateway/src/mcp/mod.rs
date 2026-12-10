//! Stateless MCP 2026-07-28 Streamable HTTP gateway proxy.
mod protocol;
mod proxy;
#[cfg(test)]
mod tests;

use axum::{
    Json,
    extract::{Path, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::{
    correlation::RequestCorrelation, http::InferenceRouteState, observability::ErrorOrigin,
};

const MAX_GATEWAY_KEY_BYTES: usize = 8192;

pub(crate) async fn handle_mcp(
    State(state): State<InferenceRouteState>,
    Path(server_name): Path<String>,
    mut request: Request,
) -> Response {
    let mut correlation = request
        .extensions_mut()
        .remove::<RequestCorrelation>()
        .unwrap_or_default();
    correlation.observation().record_provider("mcp");

    let mut response = if request.method() != Method::POST {
        method_not_allowed_response(&correlation)
    } else if !is_valid_server_name(&server_name) {
        correlation
            .observation()
            .record_error(ErrorOrigin::Client, "invalid_server_name");
        (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": {
                    "code": "invalid_server_name",
                    "message": "Invalid MCP server name",
                }
            })),
        )
            .into_response()
    } else {
        match prepare_mcp_request(&state, request.headers()) {
            Ok((inference, gateway_key)) => {
                proxy::handle_mcp_post(
                    &inference,
                    &gateway_key,
                    &server_name,
                    request,
                    &mut correlation,
                )
                .await
            }
            Err(error) => error.into_response(),
        }
    };

    correlation.apply_generation_headers(response.headers_mut());
    correlation.apply_resolution_headers(response.headers_mut());
    response
}

enum PrepareError {
    Unavailable,
    InvalidCredential,
    AmbiguousCredential,
}

impl PrepareError {
    fn into_response(self) -> Response {
        let (status, code, message) = match self {
            Self::Unavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "service_unavailable",
                "AI gateway is not ready",
            ),
            Self::InvalidCredential => (
                StatusCode::UNAUTHORIZED,
                "invalid_api_key",
                "Invalid gateway credential",
            ),
            Self::AmbiguousCredential => (
                StatusCode::UNAUTHORIZED,
                "ambiguous_api_key",
                "Conflicting gateway credentials in Authorization and x-api-key headers",
            ),
        };
        (
            status,
            Json(json!({
                "error": {
                    "code": code,
                    "message": message,
                }
            })),
        )
            .into_response()
    }
}

fn prepare_mcp_request(
    state: &InferenceRouteState,
    headers: &HeaderMap,
) -> Result<(std::sync::Arc<crate::inference::InferenceService>, String), PrepareError> {
    let Some(inference) = state.ready_inference() else {
        return Err(PrepareError::Unavailable);
    };
    let gateway_key = extract_gateway_key(headers)?;
    Ok((inference, gateway_key.to_owned()))
}

fn extract_gateway_key(headers: &HeaderMap) -> Result<&str, PrepareError> {
    let bearer = single_header(headers, header::AUTHORIZATION.as_str())?
        .map(|value| {
            value
                .split_once(' ')
                .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("Bearer"))
                .map(|(_, token)| token)
                .ok_or(PrepareError::InvalidCredential)
        })
        .transpose()?;
    let api_key = single_header(headers, "x-api-key")?;
    let key = match (api_key, bearer) {
        (Some(api_key), Some(bearer)) if api_key != bearer => {
            return Err(PrepareError::AmbiguousCredential);
        }
        (Some(key), _) | (None, Some(key)) => key,
        (None, None) => return Err(PrepareError::InvalidCredential),
    };
    if key.is_empty()
        || key.len() > MAX_GATEWAY_KEY_BYTES
        || !key
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && byte != b',')
    {
        return Err(PrepareError::InvalidCredential);
    }
    Ok(key)
}

fn single_header<'a>(headers: &'a HeaderMap, name: &str) -> Result<Option<&'a str>, PrepareError> {
    let mut values = headers.get_all(name).iter();
    let Some(first) = values.next() else {
        return Ok(None);
    };
    if values.next().is_some() {
        return Err(PrepareError::InvalidCredential);
    }
    first
        .to_str()
        .map(Some)
        .map_err(|_| PrepareError::InvalidCredential)
}

fn method_not_allowed_response(correlation: &RequestCorrelation) -> Response {
    correlation
        .observation()
        .record_error(ErrorOrigin::Client, "method_not_allowed");
    let mut response = (
        StatusCode::METHOD_NOT_ALLOWED,
        Json(json!({
            "error": {
                "code": "method_not_allowed",
                "message": "MCP 2026-07-28 stateless transport only supports POST",
            }
        })),
    )
        .into_response();
    response
        .headers_mut()
        .insert(header::ALLOW, HeaderValue::from_static("POST"));
    response
}

fn is_valid_server_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && !name.contains("__")
        && name
            .bytes()
            .next()
            .is_some_and(|byte| byte.is_ascii_alphanumeric())
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}
