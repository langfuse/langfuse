//! Stateful MCP 2025-11-25 session binding and `DELETE` teardown.
//!
//! Isolated from `proxy.rs` so the 2025-11-25 session machinery can be removed
//! cleanly once legacy MCP support is retired.

use std::{
    borrow::Cow,
    time::{Duration, Instant},
};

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
    cpu::{CpuClass, CpuJob},
    http::InferenceHttpError,
    inference::{InferenceService, MemoryReservation},
    observability::Wait,
    resolution::{
        McpAuthType, McpCredentialStatus, McpRemoteServerTarget, McpResolvedContext,
        McpServerTarget,
        signing::{McpSessionScope, unwrap_mcp_session_id, wrap_mcp_session_id},
    },
};

use super::{
    errors::{
        CredentialErrorReason, ForwardedResponseHeaders, UpstreamCredentialContext,
        UpstreamReadError, buffered_mcp_response, http_error_response, json_mcp_response,
        mcp_http_error, method_not_allowed_response, resolution_error_response,
        upstream_credential_error_response,
    },
    protocol::{
        DeleteHeaderRejection, JSONRPC_INVALID_HEADER_METADATA, JSONRPC_METHOD_NOT_FOUND,
        JSONRPC_UNSUPPORTED_PROTOCOL_VERSION, MCP_LEGACY_PROTOCOL_VERSION, MCP_PROTOCOL_VERSION,
        McpProtocolEra, ParsedDeleteRequest, ParsedMcpRequest, extract_response_session_id,
        jsonrpc_error, jsonrpc_has_error, modern_probe_meta, rewrite_virtual_tools_call_body,
        validate_delete_headers,
    },
    protocol_cache::SourceProtocolCache,
    proxy::{
        BufferedPayloadMode, MAX_MCP_RESPONSE_BYTES, McpPostHeaders, UpstreamBody,
        UpstreamRejectCheck, apply_common_upstream_headers, build_mcp_post_headers,
        check_redirect_or_auth_rejection, delivery_deadline, is_sse_content_type,
        read_bounded_upstream_body, read_buffered_payload, remaining_budget, resolve_mcp_context,
        send_upstream, validate_upstream_url,
    },
};

const JSONRPC_SESSION_NOT_FOUND: i64 = -32000;
const LEGACY_SESSION_CLEANUP_TIMEOUT: Duration = Duration::from_secs(2);
// Cap fallback error/probe reads well below the 2 MiB CPU-pool offload
// threshold so reading a 400/404 rejection never detaches a blocking task or
// holds a large response buffer.
pub(super) const MAX_FALLBACK_ERROR_BYTES: usize = 64 * 1024;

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
    let send_started = Instant::now();
    let send_result = send_upstream(
        inference,
        reqwest::Method::DELETE,
        upstream_url,
        upstream_headers,
        None,
        execution_limits.max_execution_time,
    )
    .await;
    correlation
        .observation()
        .record_wait(Wait::ProviderHeaders, send_started.elapsed());
    let upstream_response = match send_result {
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
    let read_started = Instant::now();
    let read_result = read_bounded_upstream_body(
        upstream_response,
        remaining_budget(ctx.started, ctx.execution_limits),
        &mut reservation,
    )
    .await;
    correlation
        .observation()
        .record_wait(Wait::ProviderHeaders, read_started.elapsed());
    let body_bytes = match read_result {
        Ok(bytes) => bytes,
        Err(error) => {
            let (err_status, code, message) = error.details();
            return mcp_http_error(err_status, code, message, correlation);
        }
    };
    crate::providers::record_provider_status(correlation.observation(), status);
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

const JSONRPC_PROTOCOL_ERROR: i64 = -32021;

#[derive(serde::Deserialize)]
struct ProbeErrorData {
    supported: Option<Vec<String>>,
}

#[derive(serde::Deserialize)]
struct ProbeError<'a> {
    code: Option<i64>,
    #[serde(borrow, default)]
    message: Cow<'a, str>,
    #[serde(borrow)]
    data: Option<&'a serde_json::value::RawValue>,
}

#[derive(serde::Deserialize)]
struct ProbeHead<'a> {
    id: Option<Value>,
    #[serde(borrow)]
    result: Option<&'a serde_json::value::RawValue>,
    #[serde(borrow)]
    error: Option<ProbeError<'a>>,
}

fn error_supports_version(err: &ProbeError<'_>, version: &str) -> bool {
    err.data
        .and_then(|raw| serde_json::from_str::<ProbeErrorData>(raw.get()).ok())
        .and_then(|data| data.supported)
        .is_some_and(|versions| versions.iter().any(|v| v == version))
}

fn probe_outcome_for_response(
    status: StatusCode,
    bytes: &[u8],
    expected_id: &Value,
    method: &str,
) -> Result<ModernProbeOutcome, NegotiationError> {
    if let Ok(head) = serde_json::from_slice::<ProbeHead<'_>>(bytes) {
        if let Some(err) = head.error {
            match err.code {
                Some(JSONRPC_UNSUPPORTED_PROTOCOL_VERSION)
                    if !error_supports_version(&err, MCP_PROTOCOL_VERSION) =>
                {
                    return Ok(ModernProbeOutcome::ExplicitlyUnsupportedProtocol);
                }
                Some(
                    JSONRPC_UNSUPPORTED_PROTOCOL_VERSION
                    | JSONRPC_INVALID_HEADER_METADATA
                    | JSONRPC_PROTOCOL_ERROR,
                ) => {
                    return Err(NegotiationError::Http(
                        StatusCode::BAD_GATEWAY,
                        "upstream_protocol_error",
                        "Upstream MCP server rejected protocol discovery",
                    ));
                }
                Some(JSONRPC_METHOD_NOT_FOUND | JSONRPC_SESSION_NOT_FOUND) => {
                    return Ok(ModernProbeOutcome::Inconclusive);
                }
                _ if status == StatusCode::OK => {
                    // Some 2025-11-25 SDKs reject unknown `server/discover` with
                    // HTTP 200 and a generic JSON-RPC error (-32600/-32602/-32603).
                    if method == "server/discover" {
                        return Ok(ModernProbeOutcome::Inconclusive);
                    }
                    return Err(NegotiationError::Http(
                        StatusCode::BAD_GATEWAY,
                        "upstream_error",
                        "Upstream MCP server rejected protocol discovery",
                    ));
                }
                _ => {}
            }
        } else if status == StatusCode::OK
            && head.id.as_ref() == Some(expected_id)
            && let Some(raw_result) = head.result
        {
            return classify_probe_result_object(method, raw_result.get());
        }
    }

    if matches!(
        status,
        StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED
    ) && method == "server/discover"
    {
        return Ok(ModernProbeOutcome::Inconclusive);
    }

    Err(NegotiationError::Http(
        StatusCode::BAD_GATEWAY,
        "upstream_error",
        "Upstream MCP server returned an unexpected response during protocol discovery",
    ))
}

fn classify_probe_result_object(
    method: &str,
    raw_result: &str,
) -> Result<ModernProbeOutcome, NegotiationError> {
    let invalid = NegotiationError::Http(
        StatusCode::BAD_GATEWAY,
        "invalid_upstream_response",
        "Upstream MCP server returned an invalid protocol discovery result",
    );
    if !raw_result.trim_start().starts_with('{') {
        return Err(invalid);
    }
    if method == "server/discover" {
        #[derive(serde::Deserialize)]
        struct DiscoverResultHead<'a> {
            #[serde(rename = "supportedVersions")]
            supported_versions: Option<Vec<String>>,
            #[serde(borrow)]
            capabilities: Option<&'a serde_json::value::RawValue>,
        }
        let Ok(parsed) = serde_json::from_str::<DiscoverResultHead<'_>>(raw_result) else {
            return Err(NegotiationError::Http(
                StatusCode::BAD_GATEWAY,
                "invalid_upstream_response",
                "Upstream MCP server returned an invalid server/discover result",
            ));
        };
        if let Some(versions) = parsed.supported_versions {
            return Ok(if versions.iter().any(|v| v == MCP_PROTOCOL_VERSION) {
                ModernProbeOutcome::Confirmed
            } else {
                ModernProbeOutcome::ExplicitlyUnsupportedProtocol
            });
        }
        if parsed
            .capabilities
            .is_some_and(|raw| raw.get().trim_start().starts_with('{'))
        {
            return Ok(ModernProbeOutcome::Confirmed);
        }
        return Err(NegotiationError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an incomplete server/discover result",
        ));
    }

    if method == "tools/list" {
        #[derive(serde::Deserialize)]
        struct ToolsListResultHead<'a> {
            #[serde(borrow)]
            tools: Option<&'a serde_json::value::RawValue>,
        }
        if let Ok(parsed) = serde_json::from_str::<ToolsListResultHead<'_>>(raw_result)
            && parsed
                .tools
                .is_some_and(|raw| raw.get().trim_start().starts_with('['))
        {
            return Ok(ModernProbeOutcome::Confirmed);
        }
    }

    Err(invalid)
}

#[derive(PartialEq, Eq)]
enum ModernProbeOutcome {
    Confirmed,
    /// `server/discover` returned `-32601`, `-32000`, or HTTP 400/404/405 without
    /// explicitly ruling out `2026-07-28`; try legacy `initialize` next and fall
    /// back to a read-only `tools/list` probe if legacy `initialize` is rejected.
    Inconclusive,
    /// Upstream explicitly advertised supported versions that exclude `2026-07-28`.
    ExplicitlyUnsupportedProtocol,
}

enum LegacyInitError {
    ProtocolMismatch,
    Failed(NegotiationError),
}

pub(super) enum NegotiationError {
    AuthRejected(StatusCode),
    Backoff {
        status: StatusCode,
        retry_after: Option<HeaderValue>,
        message: &'static str,
    },
    Http(StatusCode, &'static str, &'static str),
}

impl From<UpstreamReadError> for NegotiationError {
    fn from(error: UpstreamReadError) -> Self {
        let (status, code, message) = error.details();
        Self::Http(status, code, message)
    }
}

impl From<NegotiationError> for LegacyInitError {
    fn from(error: NegotiationError) -> Self {
        Self::Failed(error)
    }
}

pub(super) struct NegotiatedSource {
    client_era: McpProtocolEra,
    pub(super) era: McpProtocolEra,
    session: Option<LegacySessionGuard>,
    pub(super) cache: Option<SourceProtocolCache>,
    pub(super) from_cache: bool,
}

impl NegotiatedSource {
    pub(super) fn for_era(era: McpProtocolEra) -> Self {
        Self {
            client_era: era,
            era,
            session: None,
            cache: None,
            from_cache: false,
        }
    }

    pub(super) fn is_translation_required(&self) -> bool {
        self.client_era == McpProtocolEra::Modern && self.era == McpProtocolEra::Legacy
    }

    pub(super) fn session_id(&self) -> Option<&str> {
        self.session.as_ref().map(LegacySessionGuard::session_id)
    }

    pub(super) async fn close_session(&mut self) {
        if let Some(guard) = self.session.take() {
            guard.close().await;
        }
    }
}

/// Detects a genuine protocol/version mismatch in an upstream response so a
/// cached protocol version can be invalidated for the *next* request without
/// ever replaying the current `tools/call`.
pub(super) fn is_genuine_protocol_mismatch(
    used_era: McpProtocolEra,
    status: StatusCode,
    body: &[u8],
) -> bool {
    let http_rejection = matches!(status, StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND);
    let message = if let Ok(head) = serde_json::from_slice::<ProbeHead<'_>>(body)
        && let Some(err) = head.error
    {
        match err.code {
            Some(JSONRPC_UNSUPPORTED_PROTOCOL_VERSION) => {
                return !error_supports_version(&err, used_era.version());
            }
            Some(JSONRPC_INVALID_HEADER_METADATA | JSONRPC_PROTOCOL_ERROR) => return false,
            // Legacy servers can reject a session inside HTTP 200. The code
            // alone is generic, so inspect the message, never arbitrary error data.
            Some(JSONRPC_SESSION_NOT_FOUND) if status == StatusCode::OK => err.message,
            _ if http_rejection => err.message,
            _ => return false,
        }
    } else if http_rejection {
        String::from_utf8_lossy(body)
    } else {
        return false;
    };
    let lower = message.to_ascii_lowercase();
    let version_needles = [
        "mcp-protocol-version",
        "protocol version",
        "unsupported version",
    ];
    if http_rejection && version_needles.iter().any(|needle| lower.contains(needle)) {
        return true;
    }
    if used_era == McpProtocolEra::Modern {
        return [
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
        ]
        .iter()
        .any(|needle| lower.contains(needle));
    }
    false
}

fn validate_legacy_init_response(bytes: &[u8], expected_id: &Value) -> Result<(), LegacyInitError> {
    let val: Value = serde_json::from_slice(bytes).map_err(|_| {
        NegotiationError::Http(
            StatusCode::BAD_GATEWAY,
            "invalid_upstream_response",
            "Upstream MCP server returned an invalid initialize response",
        )
    })?;
    if matches!(
        val.get("error")
            .and_then(|err| err.get("code"))
            .and_then(Value::as_i64),
        Some(JSONRPC_METHOD_NOT_FOUND | JSONRPC_UNSUPPORTED_PROTOCOL_VERSION)
    ) {
        return Err(LegacyInitError::ProtocolMismatch);
    }
    if jsonrpc_has_error(&val) || val.get("id") != Some(expected_id) {
        return Err(NegotiationError::Http(
            StatusCode::BAD_GATEWAY,
            "upstream_error",
            "Upstream MCP server rejected initialize handshake",
        )
        .into());
    }
    let negotiated = val
        .get("result")
        .and_then(Value::as_object)
        .and_then(|result| result.get("protocolVersion"))
        .and_then(Value::as_str);
    if negotiated != Some(MCP_LEGACY_PROTOCOL_VERSION) {
        return Err(LegacyInitError::ProtocolMismatch);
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
struct LegacySessionGuard {
    session_id: String,
    cleanup: Option<LegacySessionCleanup>,
}

impl LegacySessionGuard {
    fn session_id(&self) -> &str {
        &self.session_id
    }

    async fn close(mut self) {
        if let Some(cleanup) = self.cleanup.take() {
            let handle = tokio::spawn(cleanup.run());
            let _ = handle.await;
        }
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
    pub(super) fn remaining(&self) -> Duration {
        self.max_execution_time
            .saturating_sub(self.started.elapsed())
    }

    pub(super) fn request_budget(&self) -> Result<Duration, NegotiationError> {
        let remaining = self.remaining();
        if remaining.is_zero() {
            return Err(NegotiationError::Http(
                StatusCode::GATEWAY_TIMEOUT,
                "upstream_timeout",
                "Upstream MCP server timed out",
            ));
        }
        Ok(remaining)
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
        response: &reqwest::Response,
        error_message: &'static str,
    ) -> Result<(), NegotiationError> {
        let status = response.status();
        if status.is_redirection() {
            return Err(NegotiationError::Http(
                StatusCode::BAD_GATEWAY,
                "upstream_redirect",
                "Configured MCP server URL returned a redirect; configure the final URL",
            ));
        }
        if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
            && self.server.auth_type() != McpAuthType::None
        {
            return Err(NegotiationError::AuthRejected(status));
        }
        if matches!(
            status,
            StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE
        ) {
            return Err(NegotiationError::Backoff {
                status,
                retry_after: response.headers().get(header::RETRY_AFTER).cloned(),
                message: error_message,
            });
        }
        if !status.is_success() {
            return Err(NegotiationError::Http(
                StatusCode::BAD_GATEWAY,
                "upstream_error",
                error_message,
            ));
        }
        Ok(())
    }

    async fn init_session(&self) -> Result<Option<LegacySessionGuard>, LegacyInitError> {
        let mut reservation = self
            .inference
            .try_reserve_memory("mcp_legacy_init")
            .map_err(|_| {
                NegotiationError::Http(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "capacity",
                    "Gateway is at capacity",
                )
            })?;
        let remaining = self.request_budget()?;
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
        .map_err(|(s, c, m)| NegotiationError::Http(s, c, m))?;

        // Only rejection of `initialize` can signal an unsupported protocol.
        // After a matching response, a rejected notification is a session failure.
        if matches!(
            resp.status(),
            StatusCode::BAD_REQUEST | StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED
        ) {
            return Err(LegacyInitError::ProtocolMismatch);
        }
        self.check_status(
            &resp,
            "Upstream MCP server failed to initialize legacy session",
        )?;

        let guard = extract_response_session_id(resp.headers(), McpProtocolEra::Legacy, true)
            .map(|sid| self.guard_for(sid.to_owned()));
        let is_sse = is_sse_content_type(resp.headers());
        let init_payload = read_buffered_payload(
            self.inference,
            resp,
            is_sse,
            BufferedPayloadMode::Required {
                expected_id: Some(&init_id),
                max_bytes: MAX_MCP_RESPONSE_BYTES,
            },
            self.remaining(),
            &mut reservation,
        )
        .await
        .map_err(NegotiationError::from);

        let handshake = async {
            validate_legacy_init_response(&init_payload?, &init_id)?;
            self.send_initialized_notification(guard.as_ref().map(LegacySessionGuard::session_id))
                .await
                .map_err(LegacyInitError::Failed)
        }
        .await;
        if let Err(err) = handshake {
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
    ) -> Result<(), NegotiationError> {
        let remaining = self.request_budget()?;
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
        .map_err(|(s, c, m)| NegotiationError::Http(s, c, m))?;
        self.check_status(
            &resp,
            "Upstream MCP server rejected initialized notification",
        )
    }

    async fn probe_modern_read_only(
        &self,
        method: &'static str,
        expected_id: &Value,
    ) -> Result<ModernProbeOutcome, NegotiationError> {
        let remaining = self.request_budget()?;
        let Ok(mut probe_reservation) = MemoryReservation::from_budget(
            &self.inference.memory_budget(),
            0,
            "mcp_protocol_probe",
        ) else {
            return Err(NegotiationError::Http(
                StatusCode::SERVICE_UNAVAILABLE,
                "capacity",
                "Gateway is at capacity",
            ));
        };
        let body = Bytes::from(
            json!({
                "jsonrpc": "2.0",
                "id": expected_id,
                "method": method,
                "params": { "_meta": modern_probe_meta() },
            })
            .to_string(),
        );
        let headers = build_mcp_post_headers(
            self.incoming_headers,
            &McpPostHeaders {
                era: McpProtocolEra::Modern,
                protocol_version: Some(MCP_PROTOCOL_VERSION),
                method: Some(method),
                target_name: None,
                session_id: None,
                forward_mcp_params: false,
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
            Some(body.into()),
            remaining,
        )
        .await
        .map_err(|(s, c, m)| NegotiationError::Http(s, c, m))?;
        let status = resp.status();
        if status.is_redirection()
            || matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        {
            self.check_status(&resp, "Upstream MCP server rejected protocol discovery")?;
        } else if status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
            self.check_status(
                &resp,
                "Upstream MCP server returned an error during protocol discovery",
            )?;
        }
        let is_sse = is_sse_content_type(resp.headers());
        let read_budget = self.remaining();
        let mode = if status == StatusCode::OK {
            BufferedPayloadMode::Required {
                expected_id: Some(expected_id),
                max_bytes: MAX_MCP_RESPONSE_BYTES,
            }
        } else {
            BufferedPayloadMode::OptionalError {
                max_bytes: MAX_FALLBACK_ERROR_BYTES,
            }
        };
        let bytes = read_buffered_payload(
            self.inference,
            resp,
            is_sse,
            mode,
            read_budget,
            &mut probe_reservation,
        )
        .await
        .map_err(NegotiationError::from)?;
        probe_outcome_for_response(status, &bytes, expected_id, method)
    }

    pub(super) async fn discover_for_modern_client(
        &self,
        cache: Option<SourceProtocolCache>,
    ) -> Result<NegotiatedSource, NegotiationError> {
        let source = self.negotiate_modern_cold().await?;
        if let Some(cache) = &cache {
            cache.record_confirmed(source.era).await;
        }
        Ok(NegotiatedSource { cache, ..source })
    }

    async fn negotiate_modern_cold(&self) -> Result<NegotiatedSource, NegotiationError> {
        let modern = NegotiatedSource::for_era(McpProtocolEra::Modern);
        let discovery = self
            .probe_modern_read_only("server/discover", &Value::from("lf-discover"))
            .await?;
        if discovery == ModernProbeOutcome::Confirmed {
            return Ok(modern);
        }

        match self.init_session().await {
            Ok(guard) => Ok(NegotiatedSource {
                era: McpProtocolEra::Legacy,
                session: guard,
                ..modern
            }),
            Err(LegacyInitError::Failed(err)) => Err(err),
            Err(LegacyInitError::ProtocolMismatch) => {
                // Minimal stateless servers can omit `server/discover` and reject
                // legacy `initialize`. Never retry a version explicitly ruled out.
                if discovery == ModernProbeOutcome::Inconclusive
                    && self
                        .probe_modern_read_only("tools/list", &Value::from("lf-list-probe"))
                        .await?
                        == ModernProbeOutcome::Confirmed
                {
                    return Ok(modern);
                }
                Err(NegotiationError::Http(
                    StatusCode::BAD_GATEWAY,
                    "upstream_protocol_error",
                    "Upstream MCP server does not support a compatible protocol version",
                ))
            }
        }
    }

    /// Resolve the upstream protocol before dispatching `tools/list` or
    /// `tools/call`. Never submit a real tool call to learn the protocol.
    pub(super) async fn negotiate_for_virtual_source(
        &self,
        client_era: McpProtocolEra,
        resolved: &McpResolvedContext,
    ) -> Result<NegotiatedSource, NegotiationError> {
        let cache =
            SourceProtocolCache::for_source(self.inference, client_era, resolved, self.server);
        if client_era == McpProtocolEra::Modern {
            let known = match &cache {
                Some(cache) => cache.cached_version().await,
                None => None,
            };
            match known {
                Some(McpProtocolEra::Modern) => {
                    return Ok(NegotiatedSource {
                        cache,
                        from_cache: true,
                        ..NegotiatedSource::for_era(client_era)
                    });
                }
                Some(McpProtocolEra::Legacy) => {}
                None => return self.discover_for_modern_client(cache).await,
            }
        }

        // Redis remembers a version, not a session. Both legacy clients and
        // modern clients routed to a legacy source need a fresh handshake.
        match self.init_session().await {
            Ok(session) => Ok(NegotiatedSource {
                client_era,
                era: McpProtocolEra::Legacy,
                session,
                cache,
                from_cache: client_era == McpProtocolEra::Modern,
            }),
            Err(LegacyInitError::Failed(err)) => {
                if matches!(err, NegotiationError::AuthRejected(_))
                    && let Some(cache) = cache
                {
                    cache.invalidate().await;
                }
                Err(err)
            }
            Err(LegacyInitError::ProtocolMismatch) => {
                if let Some(cache) = cache {
                    cache.invalidate().await;
                    return self.discover_for_modern_client(Some(cache)).await;
                }
                Err(NegotiationError::Http(
                    StatusCode::BAD_GATEWAY,
                    "upstream_protocol_error",
                    "Upstream MCP server does not support MCP 2025-11-25",
                ))
            }
        }
    }

    /// Negotiates a confirmed upstream protocol, rewrites the request body once
    /// on the CPU pool (tool name + stripping modern `_meta` when targeting a
    /// legacy source), and dispatches `tools/call` strictly once. Never retries
    /// `tools/call` after dispatch.
    pub(super) async fn send_virtual_tool_call(
        &self,
        client_era: McpProtocolEra,
        tool_name: &str,
        raw_body: Bytes,
        reservation: MemoryReservation,
        resolved: &McpResolvedContext,
    ) -> Result<
        (reqwest::Response, NegotiatedSource, MemoryReservation),
        (StatusCode, &'static str, &'static str),
    > {
        let mut negotiated = match self
            .negotiate_for_virtual_source(client_era, resolved)
            .await
        {
            Ok(negotiated) => negotiated,
            Err(err) => {
                let (status, retry_after) = match err {
                    NegotiationError::AuthRejected(status) => (status, None),
                    NegotiationError::Backoff {
                        status,
                        retry_after,
                        ..
                    } => (status, retry_after),
                    NegotiationError::Http(s, c, m) => return Err((s, c, m)),
                };
                // A probe or handshake body belongs to an internal request, not tools/call.
                let mut response = axum::http::Response::new(Bytes::new());
                *response.status_mut() = status;
                if let Some(value) = retry_after {
                    response.headers_mut().insert(header::RETRY_AFTER, value);
                }
                return Ok((
                    response.into(),
                    NegotiatedSource::for_era(client_era),
                    reservation,
                ));
            }
        };

        let strip_modern_meta = negotiated.is_translation_required();
        let rewrite_name = tool_name.to_owned();
        let body_len = raw_body.len();
        let (rewritten, reservation) = match self
            .inference
            .run_cpu(
                CpuJob::ParseRequest,
                CpuClass::Standard,
                body_len,
                move || {
                    (
                        rewrite_virtual_tools_call_body(
                            &raw_body,
                            &rewrite_name,
                            strip_modern_meta,
                        ),
                        reservation,
                    )
                },
            )
            .await
        {
            Ok((Some(chunks), reservation)) => (UpstreamBody::Chunks(chunks), reservation),
            Ok((None, _)) => {
                negotiated.close_session().await;
                return Err((
                    StatusCode::BAD_REQUEST,
                    "invalid_request",
                    "Could not rewrite tool name for virtual MCP server call",
                ));
            }
            Err(_) => {
                negotiated.close_session().await;
                return Err((
                    StatusCode::SERVICE_UNAVAILABLE,
                    "capacity",
                    "Gateway is at capacity",
                ));
            }
        };

        let resp = match self.post_tool_call(&negotiated, tool_name, rewritten).await {
            Ok(resp) => resp,
            Err(err) => {
                negotiated.close_session().await;
                return Err(err);
            }
        };

        let status = resp.status();
        if matches!(status, StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
            && self.server.auth_type() != McpAuthType::None
            && let Some(cache) = &negotiated.cache
        {
            cache.invalidate().await;
        }

        Ok((resp, negotiated, reservation))
    }

    async fn post_tool_call(
        &self,
        negotiated: &NegotiatedSource,
        tool_name: &str,
        body: UpstreamBody,
    ) -> Result<reqwest::Response, (StatusCode, &'static str, &'static str)> {
        let era = negotiated.era;
        let headers = build_mcp_post_headers(
            self.incoming_headers,
            &McpPostHeaders {
                era,
                protocol_version: Some(era.version()),
                method: Some("tools/call"),
                target_name: Some(tool_name),
                session_id: negotiated.session_id(),
                forward_mcp_params: era == McpProtocolEra::Modern,
                inherit_accept: false,
            },
            self.server,
            self.inference.hop_token(),
        );
        send_upstream(
            self.inference,
            reqwest::Method::POST,
            self.url.clone(),
            headers,
            Some(body),
            self.remaining(),
        )
        .await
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
