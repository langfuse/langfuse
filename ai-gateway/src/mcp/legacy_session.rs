//! Stateful MCP 2025-11-25 session binding and `DELETE` teardown.
//!
//! Isolated from `proxy.rs` so the 2025-11-25 session machinery can be removed
//! cleanly once legacy MCP support is retired.

use std::time::Instant;

use axum::{
    extract::Request,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::Response,
};
use serde_json::Value;

use crate::{
    correlation::RequestCorrelation,
    http::InferenceHttpError,
    inference::{InferenceService, MemoryReservation},
    resolution::{
        McpCredentialStatus, McpRemoteServerTarget, McpResolvedContext, McpServerTarget,
        signing::{McpSessionScope, unwrap_mcp_session_id, wrap_mcp_session_id},
    },
};

use super::{
    errors::{
        CredentialErrorReason, ForwardedResponseHeaders, UpstreamCredentialContext,
        buffered_mcp_response, http_error_response, json_mcp_response, mcp_http_error,
        method_not_allowed_response, resolution_error_response, upstream_credential_error_response,
    },
    protocol::{
        DeleteHeaderRejection, McpProtocolEra, ParsedDeleteRequest, ParsedMcpRequest,
        extract_response_session_id, jsonrpc_error, validate_delete_headers,
    },
    proxy::{
        UpstreamRejectCheck, apply_common_upstream_headers, check_redirect_or_auth_rejection,
        delivery_deadline, read_bounded_upstream_body, remaining_budget, resolve_mcp_context,
        send_upstream, validate_upstream_url,
    },
};

const JSONRPC_SESSION_NOT_FOUND: i64 = -32000;

pub(super) struct McpSessionBinding<'a> {
    key: &'a [u8; 32],
    organization_id: &'a str,
    server_id: &'a str,
    principal: String,
}

impl<'a> McpSessionBinding<'a> {
    pub(super) fn new(key: &'a [u8; 32], resolved: &'a McpResolvedContext) -> Self {
        let attribution = resolved.attribution();
        let principal = match attribution.user_id() {
            Some(user_id) => format!("user:{user_id}"),
            None => format!("key:{}", attribution.key_id()),
        };
        Self {
            key,
            organization_id: attribution.organization_id().as_str(),
            server_id: resolved.server().id(),
            principal,
        }
    }

    fn scope(&self) -> McpSessionScope<'_> {
        McpSessionScope {
            organization_id: self.organization_id,
            server_id: self.server_id,
            principal: &self.principal,
        }
    }

    pub(super) fn unwrap_request_session(&self, parsed: &mut ParsedMcpRequest) -> bool {
        if parsed.era == McpProtocolEra::Legacy
            && let Some(client_sid) = parsed.session_id.as_deref()
        {
            let Some(upstream_sid) = self.unwrap(client_sid) else {
                return false;
            };
            parsed.session_id = Some(upstream_sid.to_owned());
        }
        true
    }

    fn unwrap<'b>(&self, client_sid: &'b str) -> Option<&'b str> {
        unwrap_mcp_session_id(self.key, &self.scope(), client_sid)
    }

    pub(super) fn wrap_for_post(
        &self,
        headers: &HeaderMap,
        req: &ParsedMcpRequest,
        is_success: bool,
    ) -> Option<HeaderValue> {
        self.wrap_if_allowed(
            headers,
            req.era,
            is_success,
            req.method == "initialize",
            req.session_id.as_deref(),
        )
    }

    fn wrap_for_delete(
        &self,
        headers: &HeaderMap,
        verified_sid: &str,
        is_success: bool,
    ) -> Option<HeaderValue> {
        self.wrap_if_allowed(
            headers,
            McpProtocolEra::Legacy,
            is_success,
            false,
            Some(verified_sid),
        )
    }

    fn wrap_if_allowed(
        &self,
        headers: &HeaderMap,
        era: McpProtocolEra,
        is_success: bool,
        allow_new_session: bool,
        verified_inbound_sid: Option<&str>,
    ) -> Option<HeaderValue> {
        let raw_sid = extract_response_session_id(headers, era, is_success)?;
        // Only `initialize` mints a new session; on subsequent calls, echo a
        // wrapped session ID only when upstream confirms the already-verified ID
        // so a reflecting upstream cannot act as an HMAC signing oracle.
        if !allow_new_session && verified_inbound_sid != Some(raw_sid) {
            return None;
        }
        let wrapped = wrap_mcp_session_id(self.key, &self.scope(), raw_sid);
        HeaderValue::from_str(&wrapped).ok()
    }
}

pub(super) fn invalid_session_response(
    id: Option<&Value>,
    protocol_version: Option<&'static str>,
) -> Response {
    json_mcp_response(
        StatusCode::NOT_FOUND,
        jsonrpc_error(
            id.unwrap_or(&Value::Null),
            JSONRPC_SESSION_NOT_FOUND,
            "MCP session not found or expired",
            None,
        ),
        protocol_version,
    )
}

struct DeleteResponseContext<'a> {
    server: &'a McpRemoteServerTarget,
    session_binding: &'a McpSessionBinding<'a>,
    parsed: &'a ParsedDeleteRequest,
    started: Instant,
    execution_limits: crate::config::ExecutionLimits,
}

pub(crate) async fn handle_mcp_delete(
    inference: &InferenceService,
    gateway_key: &str,
    server_name: &str,
    request: Request,
    correlation: &mut RequestCorrelation,
) -> Response {
    if !crate::transport::identity_encoding(request.headers()) {
        return http_error_response(&InferenceHttpError::UnsupportedEncoding, correlation);
    }

    let mut parsed = match validate_delete_headers(request.headers()) {
        Ok(parsed) => parsed,
        Err(DeleteHeaderRejection::ModernMethodNotAllowed) => {
            return method_not_allowed_response(
                correlation,
                "POST",
                "MCP 2026-07-28 stateless transport does not support DELETE",
            );
        }
        Err(DeleteHeaderRejection::Protocol(rejection)) => {
            return json_mcp_response(rejection.status, rejection.body, None);
        }
    };

    let reservation = match inference.try_reserve_memory("mcp_request") {
        Ok(reservation) => reservation,
        Err(error) => return resolution_error_response(error, correlation),
    };

    let resolved =
        match resolve_mcp_context(inference, gateway_key, server_name, 0, correlation).await {
            Ok(resolved) => resolved,
            Err(error) => return resolution_error_response(error, correlation),
        };

    let McpServerTarget::Remote(remote) = resolved.server() else {
        return method_not_allowed_response(
            correlation,
            "POST",
            "Virtual MCP servers are stateless and do not support DELETE",
        );
    };

    if remote.credential_status() != McpCredentialStatus::Ready {
        return upstream_credential_error_response(
            &UpstreamCredentialContext {
                server: remote,
                request_id: &Value::Null,
                method: "",
                era: McpProtocolEra::Legacy,
                protocol_version: parsed.protocol_version,
                reason: CredentialErrorReason::Missing,
            },
            correlation,
        )
        .1;
    }

    let session_binding = McpSessionBinding::new(inference.mcp_session_key(), &resolved);
    let Some(upstream_sid) = session_binding.unwrap(&parsed.session_id) else {
        return invalid_session_response(None, parsed.protocol_version);
    };
    parsed.session_id = upstream_sid.to_owned();

    let upstream_url = match validate_upstream_url(inference, remote.url()) {
        Ok(url) => url,
        Err((code, message)) => {
            return mcp_http_error(StatusCode::BAD_GATEWAY, code, message, correlation);
        }
    };

    let started = Instant::now();
    let execution_limits = inference.mcp_execution_limits();
    let upstream_headers =
        build_upstream_delete_headers(request.headers(), &parsed, remote, inference.hop_token());
    let upstream_response = match send_upstream(
        inference,
        reqwest::Method::DELETE,
        upstream_url,
        upstream_headers,
        None,
        execution_limits.max_execution_time,
    )
    .await
    {
        Ok(response) => response,
        Err((status, code, message)) => return mcp_http_error(status, code, message, correlation),
    };

    let delete_ctx = DeleteResponseContext {
        server: remote,
        session_binding: &session_binding,
        parsed: &parsed,
        started,
        execution_limits,
    };
    finish_delete_response(upstream_response, &delete_ctx, reservation, correlation).await
}

async fn finish_delete_response(
    upstream_response: reqwest::Response,
    ctx: &DeleteResponseContext<'_>,
    mut reservation: MemoryReservation,
    correlation: &RequestCorrelation,
) -> Response {
    let status = upstream_response.status();
    if let Some(early) = check_redirect_or_auth_rejection(
        status,
        &UpstreamRejectCheck {
            server: ctx.server,
            request_id: &Value::Null,
            method: "",
            era: McpProtocolEra::Legacy,
            protocol_version: ctx.parsed.protocol_version,
            is_notification: false,
        },
        correlation,
    ) {
        return early.response;
    }
    let forwarded_headers = ForwardedResponseHeaders::from_upstream(
        upstream_response.headers(),
        status
            .is_success()
            .then_some(ctx.parsed.protocol_version)
            .flatten(),
        ctx.session_binding.wrap_for_delete(
            upstream_response.headers(),
            &ctx.parsed.session_id,
            status.is_success(),
        ),
    );
    let body_bytes = match read_bounded_upstream_body(
        upstream_response,
        remaining_budget(ctx.started, ctx.execution_limits),
        &mut reservation,
    )
    .await
    {
        Ok(bytes) => bytes,
        Err(error) => {
            let (err_status, code, message) = error.details();
            return mcp_http_error(err_status, code, message, correlation);
        }
    };
    buffered_mcp_response(
        status,
        body_bytes,
        forwarded_headers,
        delivery_deadline(ctx.started, ctx.execution_limits),
        ctx.execution_limits.stall_timeout,
        reservation,
    )
}

fn build_upstream_delete_headers(
    incoming: &HeaderMap,
    parsed: &ParsedDeleteRequest,
    server: &McpRemoteServerTarget,
    own_hop_token: &str,
) -> HeaderMap {
    let mut headers = HeaderMap::new();
    if let Some(accept) = incoming.get(header::ACCEPT) {
        headers.insert(header::ACCEPT, accept.clone());
    }
    apply_common_upstream_headers(
        &mut headers,
        incoming,
        parsed.protocol_version,
        Some(&parsed.session_id),
        false,
        server,
        own_hop_token,
    );
    headers
}
