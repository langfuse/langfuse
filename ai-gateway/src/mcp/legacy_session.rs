//! Stateful MCP 2025-11-25 session binding and `DELETE` teardown.
//!
//! Isolated from `proxy.rs` so the 2025-11-25 session machinery can be removed
//! cleanly once legacy MCP support is retired.

use std::time::{Duration, Instant};

use axum::{
    body::Bytes,
    extract::Request,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::Response,
};
use reqwest_tracing::DisableOtelPropagation;
use serde_json::{Value, json};

use crate::{
    correlation::RequestCorrelation,
    http::InferenceHttpError,
    inference::{InferenceService, MemoryReservation},
    resolution::{
        McpAuthType, McpCredentialStatus, McpRemoteServerTarget, McpResolvedContext,
        McpServerTarget,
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
        DeleteHeaderRejection, JSONRPC_METHOD_NOT_FOUND, MCP_LEGACY_PROTOCOL_VERSION,
        MCP_PROTOCOL_VERSION, McpProtocolEra, ParsedDeleteRequest, ParsedMcpRequest,
        extract_response_session_id, jsonrpc_error, jsonrpc_has_error, validate_delete_headers,
    },
    proxy::{
        McpPostHeaders, UpstreamBody, UpstreamRejectCheck, apply_common_upstream_headers,
        build_mcp_post_headers, check_redirect_or_auth_rejection, delivery_deadline,
        is_sse_content_type, read_bounded_upstream_body, read_buffered_error_payload,
        read_buffered_payload, remaining_budget, resolve_mcp_context, send_upstream,
        validate_upstream_url,
    },
};

const JSONRPC_SESSION_NOT_FOUND: i64 = -32000;
const LEGACY_SESSION_CLEANUP_TIMEOUT: Duration = Duration::from_secs(2);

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

pub(super) enum LegacyInitError {
    AuthRejected(StatusCode),
    Http(StatusCode, &'static str, &'static str),
}

/// On-demand 2025-11-25 upstream session for composite virtual servers:
/// `initialize` → `notifications/initialized` → request(s) → `DELETE`.
const JSONRPC_HEADER_MISMATCH: i64 = -32020;
const JSONRPC_PROTOCOL_ERROR: i64 = -32021;
const JSONRPC_UNSUPPORTED_PROTOCOL_VERSION: i64 = -32022;

/// Classifies an upstream MCP rejection as a `2025-11-25` session/protocol
/// negotiation error that occurred *before* tool execution, so callers only
/// fall back to an ephemeral legacy session when safe to retry.
pub(super) fn is_legacy_protocol_rejection(status: StatusCode, body: &[u8]) -> bool {
    if let Ok(val) = serde_json::from_slice::<Value>(body)
        && let Some(err) = val.get("error")
        && let Some(code_val) = err.get("code")
    {
        if code_val.is_string() {
            return false;
        }
        if let Some(code) = code_val.as_i64() {
            if matches!(code, JSONRPC_HEADER_MISMATCH | JSONRPC_PROTOCOL_ERROR) {
                return false;
            }
            if code == JSONRPC_UNSUPPORTED_PROTOCOL_VERSION {
                let supports_modern = err
                    .get("data")
                    .and_then(|data| data.get("supported"))
                    .and_then(Value::as_array)
                    .is_some_and(|versions| {
                        versions
                            .iter()
                            .any(|v| v.as_str() == Some(MCP_PROTOCOL_VERSION))
                    });
                return !supports_modern;
            }
            if code == JSONRPC_SESSION_NOT_FOUND {
                return true;
            }
        }
    }
    if !matches!(status, StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND) {
        return false;
    }
    if body.trim_ascii().is_empty() {
        return true;
    }
    let lower = String::from_utf8_lossy(body).to_ascii_lowercase();
    [
        "mcp-session-id",
        "session id",
        "session-id",
        "no valid session",
        "missing session",
        "invalid session",
        "unknown session",
        "session not found",
        "session required",
        "not initialized",
        "initialize",
        "mcp-protocol-version",
        "protocol version",
        "unsupported version",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn rebuild_buffered_response(
    status: StatusCode,
    headers: &HeaderMap,
    bytes: Vec<u8>,
    unwrapped_sse: bool,
) -> reqwest::Response {
    let mut builder = axum::http::Response::builder().status(status);
    if let Some(map) = builder.headers_mut() {
        for (name, value) in headers {
            if name == header::CONTENT_LENGTH
                || name == header::TRANSFER_ENCODING
                || (unwrapped_sse && name == header::CONTENT_TYPE)
            {
                continue;
            }
            map.append(name, value.clone());
        }
        if unwrapped_sse && !bytes.is_empty() {
            map.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            );
        }
    }
    let http_resp = builder
        .body(bytes)
        .unwrap_or_else(|_| axum::http::Response::new(Vec::new()));
    reqwest::Response::from(http_resp)
}

fn validate_legacy_init_response(bytes: &[u8], expected_id: &Value) -> Result<(), LegacyInitError> {
    let val: Value = serde_json::from_slice(bytes).map_err(|_| {
        LegacyInitError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid initialize response",
        )
    })?;
    if val.get("id") != Some(expected_id) || jsonrpc_has_error(&val) {
        return Err(LegacyInitError::Http(
            StatusCode::BAD_GATEWAY,
            "upstream_error",
            "Upstream MCP server rejected initialize handshake",
        ));
    }
    let negotiated = val
        .get("result")
        .and_then(Value::as_object)
        .and_then(|result| result.get("protocolVersion"))
        .and_then(Value::as_str);
    if negotiated != Some(MCP_LEGACY_PROTOCOL_VERSION) {
        return Err(LegacyInitError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server negotiated an unsupported protocol version",
        ));
    }
    Ok(())
}

struct LegacySessionCleanup {
    client: reqwest_middleware::ClientWithMiddleware,
    url: reqwest::Url,
    headers: HeaderMap,
}

impl LegacySessionCleanup {
    async fn run(self) {
        let _ = tokio::time::timeout(
            LEGACY_SESSION_CLEANUP_TIMEOUT,
            self.client
                .delete(self.url)
                .with_extension(DisableOtelPropagation)
                .headers(self.headers)
                .send(),
        )
        .await;
    }

    fn spawn(self) {
        tokio::spawn(self.run());
    }
}

/// Owns an ephemeral `2025-11-25` upstream MCP session and guarantees a bounded
/// `DELETE` teardown on explicit close, SSE stream transfer, or early drop.
pub(super) struct LegacySessionGuard {
    session_id: String,
    cleanup: Option<LegacySessionCleanup>,
}

impl LegacySessionGuard {
    pub(super) fn session_id(&self) -> &str {
        &self.session_id
    }

    pub(super) async fn close(mut self) {
        if let Some(cleanup) = self.cleanup.take() {
            cleanup.run().await;
        }
    }

    pub(super) fn into_callback(mut self) -> Box<dyn FnOnce() + Send> {
        let cleanup = self.cleanup.take();
        Box::new(move || {
            if let Some(cleanup) = cleanup {
                cleanup.spawn();
            }
        })
    }
}

impl Drop for LegacySessionGuard {
    fn drop(&mut self) {
        if let Some(cleanup) = self.cleanup.take() {
            cleanup.spawn();
        }
    }
}

pub(super) struct EphemeralLegacyTarget<'a> {
    pub(super) inference: &'a InferenceService,
    pub(super) incoming_headers: &'a HeaderMap,
    pub(super) server: &'a McpRemoteServerTarget,
    pub(super) url: &'a reqwest::Url,
    pub(super) started: Instant,
    pub(super) max_execution_time: Duration,
}

impl EphemeralLegacyTarget<'_> {
    fn remaining(&self) -> Duration {
        self.max_execution_time
            .saturating_sub(self.started.elapsed())
    }

    fn legacy_headers(&self, session_id: Option<&str>) -> HeaderMap {
        build_mcp_post_headers(
            self.incoming_headers,
            &McpPostHeaders {
                era: McpProtocolEra::Legacy,
                protocol_version: Some(MCP_LEGACY_PROTOCOL_VERSION),
                method: None,
                target_name: None,
                session_id,
                forward_mcp_params: false,
                inherit_accept: false,
            },
            self.server,
            self.inference.hop_token(),
        )
    }

    pub(super) fn check_status(
        &self,
        status: StatusCode,
        error_message: &'static str,
    ) -> Result<(), LegacyInitError> {
        if status.is_redirection() {
            return Err(LegacyInitError::Http(
                StatusCode::BAD_GATEWAY,
                "upstream_redirect",
                "Configured MCP server URL returned a redirect; configure the final URL",
            ));
        }
        if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
            && self.server.auth_type() != McpAuthType::None
        {
            return Err(LegacyInitError::AuthRejected(status));
        }
        if !status.is_success() {
            return Err(LegacyInitError::Http(
                StatusCode::BAD_GATEWAY,
                "upstream_error",
                error_message,
            ));
        }
        Ok(())
    }

    pub(super) async fn init_session(
        &self,
        reservation: &mut MemoryReservation,
    ) -> Result<Option<LegacySessionGuard>, LegacyInitError> {
        let remaining = self.remaining();
        if remaining.is_zero() {
            return Err(LegacyInitError::Http(
                StatusCode::GATEWAY_TIMEOUT,
                "upstream_timeout",
                "Upstream MCP server timed out",
            ));
        }

        let init_id = Value::from("lf-init");
        let init_body = Bytes::from(
            json!({
                "jsonrpc": "2.0",
                "id": init_id,
                "method": "initialize",
                "params": {
                    "protocolVersion": MCP_LEGACY_PROTOCOL_VERSION,
                    "capabilities": {},
                    "clientInfo": { "name": "langfuse-ai-gateway", "version": "1.0.0" },
                },
            })
            .to_string(),
        );
        let resp = send_upstream(
            self.inference,
            reqwest::Method::POST,
            self.url.clone(),
            self.legacy_headers(None),
            Some(init_body.into()),
            remaining,
        )
        .await
        .map_err(|(s, c, m)| LegacyInitError::Http(s, c, m))?;

        self.check_status(
            resp.status(),
            "Upstream MCP server failed to initialize legacy session",
        )?;

        let guard = extract_response_session_id(resp.headers(), McpProtocolEra::Legacy, true)
            .map(|sid| self.guard_for(sid.to_owned()));
        let is_sse = is_sse_content_type(resp.headers());
        let valid = read_buffered_payload(
            self.inference,
            resp,
            is_sse,
            Some(&init_id),
            self.remaining(),
            reservation,
        )
        .await
        .map_err(|(s, c, m)| LegacyInitError::Http(s, c, m))
        .and_then(|bytes| validate_legacy_init_response(&bytes, &init_id));

        if let Err(err) = valid {
            if let Some(guard) = guard {
                guard.close().await;
            }
            return Err(err);
        }

        if let Err(err) = self
            .send_initialized_notification(guard.as_ref().map(LegacySessionGuard::session_id))
            .await
        {
            if let Some(guard) = guard {
                guard.close().await;
            }
            return Err(err);
        }
        Ok(guard)
    }

    async fn send_initialized_notification(
        &self,
        session_id: Option<&str>,
    ) -> Result<(), LegacyInitError> {
        let remaining = self.remaining();
        if remaining.is_zero() {
            return Err(LegacyInitError::Http(
                StatusCode::GATEWAY_TIMEOUT,
                "upstream_timeout",
                "Upstream MCP server timed out",
            ));
        }
        let resp = send_upstream(
            self.inference,
            reqwest::Method::POST,
            self.url.clone(),
            self.legacy_headers(session_id),
            Some(
                Bytes::from_static(br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
                    .into(),
            ),
            remaining.min(LEGACY_SESSION_CLEANUP_TIMEOUT),
        )
        .await
        .map_err(|(s, c, m)| LegacyInitError::Http(s, c, m))?;
        self.check_status(
            resp.status(),
            "Upstream MCP server rejected initialized notification",
        )
    }

    /// Read-only `server/discover` probe used before re-executing a potentially
    /// non-idempotent `tools/call` on a legacy fallback. Returns `true` only when
    /// the upstream does not respond as a modern 2026-07-28 MCP server.
    async fn confirm_not_modern_server(&self, reservation: &mut MemoryReservation) -> bool {
        let remaining = self.remaining();
        if remaining.is_zero() {
            return false;
        }
        let body = Bytes::from(
            json!({
                "jsonrpc": "2.0",
                "id": "discover",
                "method": "server/discover",
                "params": {
                    "_meta": {
                        "io.modelcontextprotocol/protocolVersion": MCP_PROTOCOL_VERSION,
                        "io.modelcontextprotocol/clientCapabilities": {},
                    }
                }
            })
            .to_string(),
        );
        let headers = build_mcp_post_headers(
            self.incoming_headers,
            &McpPostHeaders {
                era: McpProtocolEra::Modern,
                protocol_version: Some(MCP_PROTOCOL_VERSION),
                method: Some("server/discover"),
                target_name: None,
                session_id: None,
                forward_mcp_params: false,
                inherit_accept: false,
            },
            self.server,
            self.inference.hop_token(),
        );
        let Ok(resp) = send_upstream(
            self.inference,
            reqwest::Method::POST,
            self.url.clone(),
            headers,
            Some(body.into()),
            remaining.min(LEGACY_SESSION_CLEANUP_TIMEOUT),
        )
        .await
        else {
            return false;
        };
        let status = resp.status();
        if !matches!(
            status,
            StatusCode::OK | StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND
        ) {
            return false;
        }
        let is_sse = is_sse_content_type(resp.headers());
        let Ok(bytes) = read_buffered_error_payload(
            self.inference,
            resp,
            is_sse,
            self.remaining().min(LEGACY_SESSION_CLEANUP_TIMEOUT),
            reservation,
        )
        .await
        else {
            return false;
        };
        if matches!(status, StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND) {
            return is_legacy_protocol_rejection(status, &bytes);
        }
        let is_method_not_found = serde_json::from_slice::<Value>(&bytes).is_ok_and(|val| {
            val.get("error")
                .and_then(|err| err.get("code"))
                .and_then(Value::as_i64)
                == Some(JSONRPC_METHOD_NOT_FOUND)
        });
        is_method_not_found || is_legacy_protocol_rejection(StatusCode::OK, &bytes)
    }

    pub(super) async fn send_tool_call_with_fallback(
        &self,
        era: McpProtocolEra,
        tool_name: &str,
        body: UpstreamBody,
        reservation: &mut MemoryReservation,
    ) -> Result<
        (
            reqwest::Response,
            Option<LegacySessionGuard>,
            McpProtocolEra,
        ),
        (StatusCode, &'static str, &'static str),
    > {
        let protocol_version = match era {
            McpProtocolEra::Modern => MCP_PROTOCOL_VERSION,
            McpProtocolEra::Legacy => MCP_LEGACY_PROTOCOL_VERSION,
        };
        let headers = build_mcp_post_headers(
            self.incoming_headers,
            &McpPostHeaders {
                era,
                protocol_version: Some(protocol_version),
                method: Some("tools/call"),
                target_name: Some(tool_name),
                session_id: None,
                forward_mcp_params: era == McpProtocolEra::Modern,
                inherit_accept: false,
            },
            self.server,
            self.inference.hop_token(),
        );
        let resp = send_upstream(
            self.inference,
            reqwest::Method::POST,
            self.url.clone(),
            headers,
            Some(body.clone()),
            self.remaining(),
        )
        .await?;
        let status = resp.status();
        if !matches!(status, StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND) {
            return Ok((resp, None, era));
        }

        let resp_headers = resp.headers().clone();
        let is_sse = is_sse_content_type(&resp_headers);
        let err_bytes = read_buffered_error_payload(
            self.inference,
            resp,
            is_sse,
            self.remaining(),
            reservation,
        )
        .await?;
        if !is_legacy_protocol_rejection(status, &err_bytes)
            || (era == McpProtocolEra::Modern && !self.confirm_not_modern_server(reservation).await)
        {
            return Ok((
                rebuild_buffered_response(status, &resp_headers, err_bytes, is_sse),
                None,
                era,
            ));
        }

        let guard = match self.init_session(reservation).await {
            Ok(guard) => guard,
            Err(LegacyInitError::AuthRejected(auth_status)) => {
                return Ok((
                    rebuild_buffered_response(auth_status, &HeaderMap::new(), Vec::new(), false),
                    None,
                    McpProtocolEra::Legacy,
                ));
            }
            Err(LegacyInitError::Http(err_status, code, message)) => {
                return Err((err_status, code, message));
            }
        };
        let retry_headers = build_mcp_post_headers(
            self.incoming_headers,
            &McpPostHeaders {
                era: McpProtocolEra::Legacy,
                protocol_version: Some(MCP_LEGACY_PROTOCOL_VERSION),
                method: Some("tools/call"),
                target_name: Some(tool_name),
                session_id: guard.as_ref().map(LegacySessionGuard::session_id),
                forward_mcp_params: false,
                inherit_accept: false,
            },
            self.server,
            self.inference.hop_token(),
        );
        match send_upstream(
            self.inference,
            reqwest::Method::POST,
            self.url.clone(),
            retry_headers,
            Some(body),
            self.remaining(),
        )
        .await
        {
            Ok(retry) => Ok((retry, guard, McpProtocolEra::Legacy)),
            Err(err) => {
                if let Some(guard) = guard {
                    guard.close().await;
                }
                Err(err)
            }
        }
    }

    fn guard_for(&self, session_id: String) -> LegacySessionGuard {
        let headers = self.legacy_headers(Some(&session_id));
        LegacySessionGuard {
            session_id,
            cleanup: Some(LegacySessionCleanup {
                client: self.inference.mcp_client().clone(),
                url: self.url.clone(),
                headers,
            }),
        }
    }
}
