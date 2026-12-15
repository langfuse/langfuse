//! Dual-era MCP Streamable HTTP gateway proxy (2026-07-28 and 2025-11-25).
mod errors;
mod protocol;
mod proxy;
mod sse;
mod telemetry;
#[cfg(test)]
mod tests;

use axum::{
    Json,
    extract::{Path, Request, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
};
use serde_json::json;

use crate::{
    correlation::RequestCorrelation,
    http::{InferenceHttpError, InferenceRouteState, extract_gateway_key, validate_gateway_hops},
    observability::ErrorOrigin,
};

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

    let mut response = if !matches!(*request.method(), Method::POST | Method::DELETE) {
        errors::method_not_allowed_response(
            &correlation,
            "POST, DELETE",
            "MCP gateway only supports POST and DELETE; standalone GET SSE streams are not supported",
        )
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
            Ok((inference, gateway_key)) => match *request.method() {
                Method::POST => {
                    proxy::handle_mcp_post(
                        &inference,
                        &gateway_key,
                        &server_name,
                        request,
                        &mut correlation,
                    )
                    .await
                }
                Method::DELETE => {
                    proxy::handle_mcp_delete(
                        &inference,
                        &gateway_key,
                        &server_name,
                        request,
                        &mut correlation,
                    )
                    .await
                }
                _ => errors::method_not_allowed_response(
                    &correlation,
                    "POST, DELETE",
                    "MCP gateway only supports POST and DELETE; standalone GET SSE streams are not supported",
                ),
            },
            Err(error) => errors::http_error_response(&error, &correlation),
        }
    };

    correlation.apply_generation_headers(response.headers_mut());
    correlation.apply_resolution_headers(response.headers_mut());
    response
}

fn prepare_mcp_request(
    state: &InferenceRouteState,
    headers: &HeaderMap,
) -> Result<(std::sync::Arc<crate::inference::InferenceService>, String), InferenceHttpError> {
    let Some(inference) = state.ready_inference() else {
        return Err(InferenceHttpError::Unavailable);
    };
    validate_gateway_hops(headers, inference.hop_token())?;
    let gateway_key = extract_gateway_key(headers, true)?;
    Ok((inference, gateway_key.to_owned()))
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
