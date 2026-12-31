//! Resolve credentials through trusted Web before any provider execution.
mod alibaba_cloud;
pub(crate) mod bedrock;
mod contracts;
mod mcp_contracts;
pub(crate) mod signing;
mod vertex;

pub use crate::aws_sigv4::AwsSigV4Credentials;
pub use contracts::{
    ApiFormat, GatewayAttribution, IngestionGrant, IngestionMode, MetadataValue, OrganizationId,
    ProjectId, Provider, ProviderConnection, ProviderCredential, RequestAttribution,
    ResolvedRequestContext, UserGroup,
};
pub(crate) use contracts::{
    ModelPricing, ReasoningLevel, ReasoningLevelCap, RequestPolicyLimits, RoutingPlan,
    RoutingStrategy, SpendLimit, TargetHeaderConfig, TargetRequestConfig, string_enum,
    valid_extra_header,
};
#[cfg(test)]
pub(crate) use contracts::{RoutingStep, VirtualModelInfo};
pub(crate) use mcp_contracts::{
    McpAuthType, McpCapability, McpCredentialStatus, McpRemoteServerTarget, McpResolvedContext,
    McpServerTarget, McpVirtualServerTarget, McpVirtualSourceTarget,
};
use reqwest::{
    Client, Method, Url,
    header::{AUTHORIZATION, CONTENT_TYPE, HeaderValue, RETRY_AFTER},
};
use reqwest_middleware::{ClientWithMiddleware, RequestBuilder};
use secrecy::{ExposeSecret, SecretString};
use std::{
    net::IpAddr,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const RESOLVE_PATH: &str = "/api/internal/ai-gateway/v1/resolve";
const MCP_RESOLVE_PATH: &str = "/api/internal/ai-gateway/v1/mcp/resolve";
const MODELS_PATH: &str = "/api/internal/ai-gateway/v1/models";
const SPEND_LIMIT_ALERTS_PATH: &str = "/api/internal/ai-gateway/v1/spend-limit-alerts";
const SPEND_LIMIT_USAGE_PATH: &str = "/api/internal/ai-gateway/v1/spend-limit-usage";

/// A limit threshold a request reached, identified as resolve returned it.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReachedSpendLimit<'a> {
    pub limit_id: &'a str,
    /// Unix milliseconds, as resolve returned them.
    pub counting_started_at: i64,
    /// Unix milliseconds.
    pub window_start: i64,
    /// Omitted for 100% so an older Web that rejects unknown fields still accepts exceeded alerts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub threshold_percent: Option<u8>,
}
/// Unauthenticated, and without query params it skips the database checks.
pub(crate) const HEALTH_PATH: &str = "/api/public/health";
const REQUEST_ID_HEADER: &str = "langfuse-gateway-request-id";
const RESOLVE_VERSION_HEADER: &str = "langfuse-gateway-resolve-version";
/// Highest `/resolve` response schema version this gateway can decode.
/// Web uses this header to negotiate newer schemas while continuing to serve
/// version 1 to older gateway pods during rolling deploys.
const RESOLVE_PROTOCOL_VERSION: &str = "3";
const ERROR_CODE_HEADER: &str = "langfuse-gateway-error-code";
const RATE_LIMIT_ERROR_CODE: &str = "rate_limit_exceeded";
const MCP_SERVER_NOT_ALLOWED_ERROR_CODE: &str = "mcp_server_not_allowed";
const MCP_SERVER_NOT_FOUND_ERROR_CODE: &str = "mcp_server_not_found";
const MODEL_DISCOVERY_UNAVAILABLE_ERROR_CODE: &str = "model_discovery_unavailable";
/// Shown when Web's rate-limit body is missing or unreadable.
const RATE_LIMIT_FALLBACK_MESSAGE: &str =
    "Langfuse AI Gateway rate limit exceeded for your organization's plan.";
/// Web's messages are a sentence; a longer one is not relayed to the caller.
const MAX_RATE_LIMIT_MESSAGE_BYTES: usize = 1024;
// Web sits behind load balancers that drop idle connections after 60s by default
// (AWS ALB). Evicting pooled connections first keeps the resolver from sending on a
// socket the balancer is closing, which would fail without a retry.
const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(50);
const TCP_KEEPALIVE: Duration = Duration::from_secs(30);

#[derive(Clone, Copy)]
struct RequestAuth<'a> {
    gateway_key: &'a str,
    timestamp: u64,
    request_id: &'a str,
}

#[derive(Clone, Copy)]
struct ControlPlaneLimits {
    timeout: Duration,
    max_response_bytes: usize,
}

/// Operator-supplied Web base URL and the existing gateway/Web service key.
pub struct ControlPlaneConfig {
    web_url: Url,
    plain_http: bool,
    service_key: SecretString,
    hop_token: Box<str>,
    mcp_session_key: [u8; 32],
    resolve_limits: ControlPlaneLimits,
    models_limits: ControlPlaneLimits,
    spend_usage_limits: ControlPlaneLimits,
}

impl ControlPlaneConfig {
    /// Configure resolution against a trusted Web base URL, including any deployment prefix.
    ///
    /// # Errors
    /// Returns [`ResolutionError::Configuration`] for a blank service key or an invalid
    /// base URL. URLs require HTTPS (HTTP is allowed on loopback), with no userinfo,
    /// query, or fragment.
    pub fn new(web_url: &str, service_key: &str) -> Result<Self, ResolutionError> {
        Self::from_parts(web_url, service_key, false)
    }

    /// Like [`Self::new`], but also accepts plain HTTP on any host.
    ///
    /// Only for internal traffic, such as Web's in-cluster Kubernetes Service or another
    /// private network. Never use it for a URL that crosses the public internet: resolve
    /// responses carry provider API keys, and requests carry the service key and
    /// ingestion tokens, all unencrypted over HTTP.
    ///
    /// # Errors
    /// Returns [`ResolutionError::Configuration`] for a blank service key or an invalid
    /// base URL. URLs require HTTP or HTTPS, with no userinfo, query, or fragment.
    pub fn with_plain_http(web_url: &str, service_key: &str) -> Result<Self, ResolutionError> {
        Self::from_parts(web_url, service_key, true)
    }

    fn from_parts(
        web_url: &str,
        service_key: &str,
        allow_plain_http: bool,
    ) -> Result<Self, ResolutionError> {
        let url = Url::parse(web_url).map_err(|_| ResolutionError::Configuration)?;
        let loopback = url.host_str().is_some_and(|host| {
            host == "localhost"
                || host
                    .trim_matches(['[', ']'])
                    .parse::<IpAddr>()
                    .is_ok_and(|ip| ip.is_loopback())
        });
        let plain_http = url.scheme() == "http" && !loopback;
        if !(url.scheme() == "https" || (url.scheme() == "http" && (loopback || allow_plain_http)))
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || service_key.trim().is_empty()
        {
            return Err(ResolutionError::Configuration);
        }
        Ok(Self {
            web_url: url,
            plain_http,
            hop_token: signing::hop_token(service_key).into_boxed_str(),
            mcp_session_key: signing::mcp_session_key(service_key),
            service_key: service_key.into(),
            resolve_limits: ControlPlaneLimits {
                timeout: Duration::from_secs(5),
                max_response_bytes: 256 * 1024,
            },
            // Model catalogs are unpaginated and can require cold provider discovery.
            models_limits: ControlPlaneLimits {
                timeout: Duration::from_secs(30),
                max_response_bytes: 10 * 1024 * 1024,
            },
            // Per attempt. Sums every gateway event since a total limit started
            // counting, which takes longer than resolving; it runs about once per idle limit.
            spend_usage_limits: ControlPlaneLimits {
                timeout: Duration::from_secs(10),
                max_response_bytes: 1024,
            },
        })
    }

    pub(crate) fn endpoint(&self, path: &str) -> Url {
        let mut url = self.web_url.clone();
        url.set_path(&format!("{}{path}", url.path().trim_end_matches('/')));
        url
    }

    /// Whether the Web URL uses HTTPS.
    #[must_use]
    pub fn is_https(&self) -> bool {
        self.web_url.scheme() == "https"
    }

    /// Whether the Web URL is plain HTTP off loopback, so provider API keys, the service
    /// key and ingestion tokens travel unencrypted.
    #[must_use]
    pub fn is_plain_http(&self) -> bool {
        self.plain_http
    }

    pub(crate) fn service_key(&self) -> &SecretString {
        &self.service_key
    }

    pub(crate) fn hop_token(&self) -> &str {
        &self.hop_token
    }

    pub(crate) fn mcp_session_key(&self) -> &[u8; 32] {
        &self.mcp_session_key
    }
}

/// Reuses the HTTP connection pool; credentials belong exclusively to each request.
pub struct ControlPlaneClient {
    client: ClientWithMiddleware,
    config: ControlPlaneConfig,
}

impl ControlPlaneClient {
    /// Build a resolver with a reusable HTTP connection pool.
    ///
    /// # Errors
    /// Returns [`ResolutionError::Configuration`] if the HTTP client cannot be initialized.
    pub fn new(config: ControlPlaneConfig) -> Result<Self, ResolutionError> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .no_gzip()
            .no_brotli()
            .no_zstd()
            .no_deflate()
            .pool_idle_timeout(POOL_IDLE_TIMEOUT)
            .tcp_keepalive(TCP_KEEPALIVE)
            .build()
            .map_err(|_| ResolutionError::Configuration)?;
        Ok(Self {
            client: crate::observability::instrument_client(client, "resolver"),
            config,
        })
    }

    pub(crate) fn hop_token(&self) -> &str {
        self.config.hop_token()
    }

    pub(crate) fn mcp_session_key(&self) -> &[u8; 32] {
        self.config.mcp_session_key()
    }

    /// Open a pooled connection to Web so the first resolution skips connection setup.
    /// Returns whether Web answered.
    pub(crate) async fn open_connection(&self) -> bool {
        open_connection(&self.client, self.config.endpoint(HEALTH_PATH)).await
    }

    /// Resolve a gateway credential and API format into a validated execution contract.
    /// `request_bytes` is the client body size, counted against the organization's byte
    /// rate limit. `request_id` is the gateway request ID, sent so Web logs carry it.
    ///
    /// # Errors
    /// Returns a sanitized [`ResolutionError`] for invalid credentials, authentication or
    /// authorization failures, organization rate limits, missing routes, unavailable Web
    /// or system time, request construction or transport failures, timeouts, or oversized
    /// or invalid responses.
    pub async fn resolve(
        &self,
        gateway_key: &str,
        api_format: ApiFormat,
        model: &str,
        request_bytes: usize,
        request_id: &str,
    ) -> Result<ResolvedRequestContext, ResolutionError> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ResolutionError::Unavailable)?;
        self.resolve_at(
            gateway_key,
            api_format,
            model,
            request_bytes,
            timestamp,
            request_id,
        )
        .await
    }

    /// Fetch the caller-visible model catalog from trusted Web. `reserve` is called
    /// with the buffer's new capacity before the buffer grows to it.
    ///
    /// # Errors
    /// Returns the same sanitized errors as [`Self::resolve`], or the error `reserve`
    /// returns.
    pub async fn models(
        &self,
        gateway_key: &str,
        api_format: ApiFormat,
        request_id: &str,
        reserve: &mut (dyn FnMut(usize) -> Result<(), ResolutionError> + Send),
    ) -> Result<Vec<u8>, ResolutionError> {
        self.models_with_hop(gateway_key, api_format, None, request_id, reserve)
            .await
    }

    pub(crate) async fn models_with_hop(
        &self,
        gateway_key: &str,
        api_format: ApiFormat,
        incoming_hops: Option<&str>,
        request_id: &str,
        reserve: &mut (dyn FnMut(usize) -> Result<(), ResolutionError> + Send),
    ) -> Result<Vec<u8>, ResolutionError> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ResolutionError::Unavailable)?;
        let mut endpoint = self.config.endpoint(MODELS_PATH);
        endpoint
            .query_pairs_mut()
            .append_pair("api_format", api_format.as_str());
        let mut request = self.authenticated_request(
            Method::GET,
            MODELS_PATH,
            endpoint,
            &[],
            RequestAuth {
                gateway_key,
                timestamp: timestamp.as_secs(),
                request_id,
            },
        )?;
        if let Some(hops) = incoming_hops {
            request = request.header(crate::http::GATEWAY_HOP_HEADER, hops);
        }
        self.execute(request, self.config.models_limits, reserve)
            .await
    }

    /// Tell Web the gateway key reached spend limits, so it emails the key's owner and
    /// the organization's owners once, listing them. Web sends one email per limit
    /// counting start and window, however often a limit is reported.
    ///
    /// # Errors
    /// Returns the same sanitized errors as [`Self::resolve`].
    pub(crate) async fn report_spend_limits_reached(
        &self,
        gateway_key: &str,
        limits: &[ReachedSpendLimit<'_>],
        request_id: &str,
    ) -> Result<(), ResolutionError> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ResolutionError::Unavailable)?;
        let body = serde_json::to_vec(&serde_json::json!({ "limits": limits }))
            .map_err(|_| ResolutionError::Configuration)?;
        let request = self.authenticated_json_post(
            SPEND_LIMIT_ALERTS_PATH,
            body,
            RequestAuth {
                gateway_key,
                timestamp: timestamp.as_secs(),
                request_id,
            },
        )?;
        self.execute_retrying_once(request, self.config.resolve_limits)
            .await
            .map(drop)
    }

    /// The USD Langfuse recorded against one of the gateway key's total limits since its
    /// counting start, to restore the limit's counter after it expired. Retried once. `api_format`
    /// is the request's, so Web reads the key's limits as resolve returned them.
    ///
    /// # Errors
    /// Returns the same sanitized errors as [`Self::resolve`].
    pub(crate) async fn spend_limit_usage(
        &self,
        gateway_key: &str,
        api_format: ApiFormat,
        limit_id: &str,
        counting_started_at: i64,
        request_id: &str,
    ) -> Result<f64, ResolutionError> {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Usage {
            spent_usd: f64,
        }
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ResolutionError::Unavailable)?;
        let body = serde_json::to_vec(&serde_json::json!({
            "apiFormat": api_format,
            "limitId": limit_id,
            "countingStartedAt": counting_started_at,
        }))
        .map_err(|_| ResolutionError::Configuration)?;
        let request = self.authenticated_json_post(
            SPEND_LIMIT_USAGE_PATH,
            body,
            RequestAuth {
                gateway_key,
                timestamp: timestamp.as_secs(),
                request_id,
            },
        )?;
        let retry = request.try_clone();
        let limits = self.config.spend_usage_limits;
        // Only reads, so a timed-out or failed attempt is retried once, unlike resolve.
        let body = match (self.execute(request, limits, &mut |_| Ok(())).await, retry) {
            (
                Err(
                    ResolutionError::Timeout
                    | ResolutionError::Transport
                    | ResolutionError::Unavailable,
                ),
                Some(retry),
            ) => self.execute(retry, limits, &mut |_| Ok(())).await,
            (result, _) => result,
        }?;
        serde_json::from_slice::<Usage>(&body)
            .ok()
            .map(|usage| usage.spent_usd)
            .filter(|usd| usd.is_finite() && *usd >= 0.0)
            .ok_or(ResolutionError::InvalidResponse)
    }

    /// Resolve an MCP server name and gateway key through trusted Web.
    ///
    /// # Errors
    /// Returns a sanitized [`ResolutionError`].
    pub(crate) async fn resolve_mcp(
        &self,
        gateway_key: &str,
        server_name: &str,
        request_bytes: usize,
        request_id: &str,
    ) -> Result<McpResolvedContext, ResolutionError> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ResolutionError::Unavailable)?;
        let started = Instant::now();
        let body = serde_json::to_vec(&serde_json::json!({
            "serverName": server_name,
            "requestBytes": request_bytes,
        }))
        .map_err(|_| ResolutionError::Configuration)?;
        let request = self.authenticated_json_post(
            MCP_RESOLVE_PATH,
            body,
            RequestAuth {
                gateway_key,
                timestamp: timestamp.as_secs(),
                request_id,
            },
        )?;
        let body = self
            .execute_retrying_once(request, self.config.resolve_limits)
            .await?;
        mcp_contracts::decode_mcp(&body, timestamp.saturating_add(started.elapsed()).as_secs())
    }

    async fn resolve_at(
        &self,
        gateway_key: &str,
        api_format: ApiFormat,
        model: &str,
        request_bytes: usize,
        timestamp: Duration,
        request_id: &str,
    ) -> Result<ResolvedRequestContext, ResolutionError> {
        let started = Instant::now();
        let body = serde_json::to_vec(&serde_json::json!({
            "apiFormat": api_format,
            "model": model,
            "requestBytes": request_bytes,
        }))
        .map_err(|_| ResolutionError::Configuration)?;
        let request = self
            .authenticated_json_post(
                RESOLVE_PATH,
                body,
                RequestAuth {
                    gateway_key,
                    timestamp: timestamp.as_secs(),
                    request_id,
                },
            )?
            .header(RESOLVE_VERSION_HEADER, RESOLVE_PROTOCOL_VERSION);
        let body = self
            .execute_retrying_once(request, self.config.resolve_limits)
            .await?;
        contracts::decode(
            &body,
            api_format,
            timestamp.saturating_add(started.elapsed()).as_secs(),
        )
    }

    fn authenticated_json_post(
        &self,
        route_path: &str,
        body: Vec<u8>,
        auth: RequestAuth<'_>,
    ) -> Result<RequestBuilder, ResolutionError> {
        let request = self.authenticated_request(
            Method::POST,
            route_path,
            self.config.endpoint(route_path),
            &body,
            auth,
        )?;
        Ok(request.header(CONTENT_TYPE, "application/json").body(body))
    }

    fn authenticated_request(
        &self,
        method: Method,
        route_path: &str,
        endpoint: Url,
        body: &[u8],
        auth: RequestAuth<'_>,
    ) -> Result<RequestBuilder, ResolutionError> {
        if auth.gateway_key.len() > 8192 || !valid_token(auth.gateway_key) {
            return Err(ResolutionError::InvalidCredential);
        }
        let mut credential = HeaderValue::try_from(format!("Bearer {}", auth.gateway_key))
            .map_err(|_| ResolutionError::InvalidCredential)?;
        credential.set_sensitive(true);
        let signature = signing::authorization_header(
            self.config.service_key.expose_secret(),
            &signing::RequestSignatureInput {
                method: &method,
                path: route_path,
                query: endpoint.query(),
                credential: auth.gateway_key,
                body,
                timestamp: auth.timestamp,
            },
        )
        .map_err(|_| ResolutionError::Configuration)?;
        Ok(self
            .client
            .request(method, endpoint)
            .header(AUTHORIZATION, credential)
            .header("langfuse-gateway-authorization", signature)
            .header(REQUEST_ID_HEADER, auth.request_id))
    }

    async fn execute(
        &self,
        request: RequestBuilder,
        limits: ControlPlaneLimits,
        reserve: &mut (dyn FnMut(usize) -> Result<(), ResolutionError> + Send),
    ) -> Result<Vec<u8>, ResolutionError> {
        tokio::time::timeout(limits.timeout, async {
            let response = request
                .send()
                .await
                .map_err(|_| ResolutionError::Transport)?;
            read_response(response, limits.max_response_bytes, reserve).await
        })
        .await
        .map_err(|_| ResolutionError::Timeout)?
    }

    /// Like [`Self::execute`], but resends once, immediately, when no usable response
    /// arrived. A duplicate only writes rate-limit counters on Web, so at worst it counts
    /// one request twice. Both attempts share one deadline, so a timeout is never retried.
    async fn execute_retrying_once(
        &self,
        request: RequestBuilder,
        limits: ControlPlaneLimits,
    ) -> Result<Vec<u8>, ResolutionError> {
        tokio::time::timeout(limits.timeout, async {
            let retry = request.try_clone();
            let mut sent = request.send().await;
            if let Some(retry) = retry
                && let Some(reason) = retry_reason(&sent)
            {
                tracing::warn!(reason, "gateway resolution retrying once");
                tracing::Span::current().record("gateway.resolution.retry", reason);
                sent = retry.send().await;
            }
            let response = sent.map_err(|_| ResolutionError::Transport)?;
            read_response(response, limits.max_response_bytes, &mut |_| Ok(())).await
        })
        .await
        .map_err(|_| ResolutionError::Timeout)?
    }
}

/// Send one GET and read its body, so the connection returns to `client`'s pool.
pub(crate) async fn open_connection(client: &ClientWithMiddleware, endpoint: Url) -> bool {
    match client.get(endpoint).send().await {
        Ok(response) => response.bytes().await.is_ok(),
        Err(_) => false,
    }
}

/// Retry only failures where Web never answered: connect and send errors (including a
/// connection closed or reset under the request, or an HTTP/2 GOAWAY or refused stream),
/// and 502, which Web never returns itself, so it comes from the load balancer. Web's
/// 503 asks callers to back off, and 504 or a timeout has already spent the budget.
fn retry_reason(
    sent: &Result<reqwest::Response, reqwest_middleware::Error>,
) -> Option<&'static str> {
    match sent {
        Ok(response) if response.status() == reqwest::StatusCode::BAD_GATEWAY => {
            Some("bad_gateway")
        }
        Err(reqwest_middleware::Error::Reqwest(error)) if !error.is_timeout() => {
            if error.is_connect() {
                Some("connect")
            } else if error.is_request() {
                Some("send")
            } else {
                None
            }
        }
        _ => None,
    }
}

async fn read_response(
    response: reqwest::Response,
    limit: usize,
    reserve: &mut (dyn FnMut(usize) -> Result<(), ResolutionError> + Send),
) -> Result<Vec<u8>, ResolutionError> {
    match response.status().as_u16() {
        200 => {}
        400 => return Err(ResolutionError::InvalidRequest),
        // Web rejected the gateway's own signature: a service-key mismatch, not the caller.
        401 if response
            .headers()
            .get(ERROR_CODE_HEADER)
            .is_some_and(|value| value == "invalid_gateway_authorization") =>
        {
            return Err(ResolutionError::Configuration);
        }
        401 => return Err(ResolutionError::Authentication),
        403 if response
            .headers()
            .get(ERROR_CODE_HEADER)
            .is_some_and(|value| value == "model_not_allowed") =>
        {
            return Err(ResolutionError::ModelNotAllowed);
        }
        403 if response
            .headers()
            .get(ERROR_CODE_HEADER)
            .is_some_and(|value| value == MCP_SERVER_NOT_ALLOWED_ERROR_CODE) =>
        {
            return Err(ResolutionError::McpServerNotAllowed);
        }
        403 => return Err(ResolutionError::Forbidden),
        404 if response
            .headers()
            .get(ERROR_CODE_HEADER)
            .is_some_and(|value| value == MCP_SERVER_NOT_FOUND_ERROR_CODE) =>
        {
            return Err(ResolutionError::McpServerNotFound);
        }
        404 => return Err(ResolutionError::NoRoute),
        429 if response
            .headers()
            .get(ERROR_CODE_HEADER)
            .is_some_and(|value| value == RATE_LIMIT_ERROR_CODE) =>
        {
            return Err(ResolutionError::RateLimited(Box::new(
                RateLimit::from_response(response, limit).await,
            )));
        }
        503 if response
            .headers()
            .get(ERROR_CODE_HEADER)
            .is_some_and(|value| value == MODEL_DISCOVERY_UNAVAILABLE_ERROR_CODE) =>
        {
            return Err(ResolutionError::ModelDiscoveryUnavailable);
        }
        429 | 500..=599 => return Err(ResolutionError::Unavailable),
        _ => return Err(ResolutionError::InvalidResponse),
    }
    read_body(response, limit, reserve).await
}

/// Reads at most `limit` bytes, asking `reserve` for memory before each growth.
pub(crate) async fn read_body(
    mut response: reqwest::Response,
    limit: usize,
    reserve: &mut (dyn FnMut(usize) -> Result<(), ResolutionError> + Send),
) -> Result<Vec<u8>, ResolutionError> {
    let declared = response
        .content_length()
        .map(|size| usize::try_from(size).unwrap_or(usize::MAX));
    if declared.is_some_and(|size| size > limit) {
        return Err(ResolutionError::ResponseTooLarge);
    }
    let capacity_limit = declared.unwrap_or(limit);
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| ResolutionError::Transport)?
    {
        if chunk.len() > limit - bytes.len() {
            return Err(ResolutionError::ResponseTooLarge);
        }
        let total = bytes.len() + chunk.len();
        if total > bytes.capacity() {
            let capacity = bytes
                .capacity()
                .saturating_mul(2)
                .clamp(total, capacity_limit.max(total));
            reserve(capacity)?;
            bytes.reserve_exact(capacity - bytes.len());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

/// Which of the organization's per-minute limits Web enforced.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RateLimitKind {
    Requests,
    Bytes,
}

impl RateLimitKind {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Requests => "requests",
            Self::Bytes => "bytes",
        }
    }
}

/// Web rejected the request because the organization exceeded a plan rate limit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RateLimit {
    kind: RateLimitKind,
    retry_after_secs: u64,
    message: Box<str>,
    organization_id: Option<Box<str>>,
}

impl RateLimit {
    /// Web writes the caller-facing message, so the gateway relays it unchanged.
    async fn from_response(response: reqwest::Response, limit: usize) -> Self {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Body {
            error: String,
            limit: RateLimitKind,
            organization_id: Option<String>,
        }
        let retry_after_secs = response
            .headers()
            .get(RETRY_AFTER)
            .and_then(|value| value.to_str().ok()?.trim().parse::<u64>().ok())
            .unwrap_or(1)
            .clamp(1, 60 * 60);
        let body = read_body(response, limit, &mut |_| Ok(()))
            .await
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Body>(&bytes).ok())
            .filter(|body| {
                !body.error.is_empty() && body.error.len() <= MAX_RATE_LIMIT_MESSAGE_BYTES
            });
        let Some(body) = body else {
            return Self {
                kind: RateLimitKind::Requests,
                retry_after_secs,
                message: RATE_LIMIT_FALLBACK_MESSAGE.into(),
                organization_id: None,
            };
        };
        Self {
            kind: body.limit,
            retry_after_secs,
            message: body.error.into_boxed_str(),
            organization_id: body
                .organization_id
                .filter(|id| valid_token(id) && id.len() <= 256)
                .map(String::into_boxed_str),
        }
    }

    #[must_use]
    pub fn kind(&self) -> RateLimitKind {
        self.kind
    }

    #[must_use]
    pub fn retry_after_secs(&self) -> u64 {
        self.retry_after_secs
    }

    #[must_use]
    pub fn message(&self) -> &str {
        &self.message
    }

    #[must_use]
    pub fn organization_id(&self) -> Option<&str> {
        self.organization_id.as_deref()
    }
}

/// A key spent its limit for the current window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpendLimitExceeded {
    message: Box<str>,
    /// Until the window ends; a total limit never refreshes.
    retry_after_secs: Option<u64>,
}

impl SpendLimitExceeded {
    pub(crate) fn new(message: String, retry_after_secs: Option<u64>) -> Self {
        Self {
            message: message.into_boxed_str(),
            retry_after_secs,
        }
    }

    #[must_use]
    pub fn message(&self) -> &str {
        &self.message
    }

    #[must_use]
    pub fn retry_after_secs(&self) -> Option<u64> {
        self.retry_after_secs
    }
}

/// A customer-configured gateway rate limit rule rejected the request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GatewayRateLimitExceeded {
    policy_id: Box<str>,
    message: Box<str>,
    organization_id: Box<str>,
    retry_after_secs: u64,
    limit: u32,
}

impl GatewayRateLimitExceeded {
    pub(crate) fn new(
        policy_id: String,
        message: String,
        organization_id: String,
        retry_after_secs: u64,
        limit: u32,
    ) -> Self {
        Self {
            policy_id: policy_id.into_boxed_str(),
            message: message.into_boxed_str(),
            organization_id: organization_id.into_boxed_str(),
            retry_after_secs,
            limit,
        }
    }

    #[must_use]
    pub fn policy_id(&self) -> &str {
        &self.policy_id
    }

    #[must_use]
    pub fn message(&self) -> &str {
        &self.message
    }

    #[must_use]
    pub fn organization_id(&self) -> &str {
        &self.organization_id
    }

    #[must_use]
    pub fn retry_after_secs(&self) -> u64 {
        self.retry_after_secs
    }

    #[must_use]
    pub fn limit(&self) -> u32 {
        self.limit
    }
}

pub(crate) fn valid_token(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_graphic())
}

/// Sanitized failure categories. Upstream bodies and transport errors are never retained,
/// except the caller-facing message of a Web rate-limit rejection.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ResolutionError {
    #[error("invalid resolver configuration")]
    Configuration,
    #[error("invalid gateway credential")]
    InvalidCredential,
    #[error("invalid gateway request")]
    InvalidRequest,
    #[error("gateway authentication failed")]
    Authentication,
    #[error("gateway access forbidden")]
    Forbidden,
    #[error("model is not allowed")]
    ModelNotAllowed,
    #[error("reasoning level is not allowed")]
    ReasoningLevelNotAllowed,
    #[error("fast mode is not allowed")]
    FastModeNotAllowed,
    #[error("no eligible connection")]
    NoRoute,
    #[error("MCP server is not allowed")]
    McpServerNotAllowed,
    #[error("MCP server not found")]
    McpServerNotFound,
    #[error("organization rate limit exceeded")]
    RateLimited(Box<RateLimit>),
    #[error("gateway rate limit exceeded")]
    GatewayRateLimited(Box<GatewayRateLimitExceeded>),
    #[error("key spend limit exceeded")]
    SpendLimitExceeded(Box<SpendLimitExceeded>),
    /// The key has spend limits, but its spend cannot be read.
    #[error("spend limit unavailable")]
    SpendLimitUnavailable,
    /// The key has spend limits, but Langfuse has no price for the model.
    #[error("spend limit cannot price the model")]
    SpendLimitUnpricedModel,
    /// The key has spend limits, but a background response reports no usage to charge.
    #[error("spend limit cannot charge a background response")]
    SpendLimitBackgroundRequest,
    /// A guardrail blocked or could not evaluate the request.
    #[error("rejected by a guardrail")]
    GuardrailBlocked(crate::guardrails::GuardrailRejection),
    /// The gateway's memory budget cannot cover another request.
    #[error("gateway at capacity")]
    Busy,
    /// All enabled provider connections failed upstream model discovery.
    #[error("provider model discovery unavailable")]
    ModelDiscoveryUnavailable,
    #[error("resolution unavailable")]
    Unavailable,
    #[error("resolution deadline exceeded")]
    Timeout,
    #[error("resolution transport failed")]
    Transport,
    #[error("invalid resolution response")]
    InvalidResponse,
    #[error("resolution response too large")]
    ResponseTooLarge,
}

#[cfg(test)]
mod tests;
