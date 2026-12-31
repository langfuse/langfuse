use std::{ops::Range, sync::Arc, time::Instant};

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{Request, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{any, get, post},
};
use http_body_util::BodyExt;
use serde::Serialize;
use serde_json::value::RawValue;
use tower_http::timeout::{RequestBodyDeadlineLayer, TimeoutError};
use tracing::Instrument;

use crate::{
    capture::{GatewayRejection, MAX_OUTPUT_CAPTURE_BYTES, MAX_RESPONSE_PARSE_BYTES},
    correlation::{RequestCorrelation, assign_request_id},
    guardrails::ScannedMembers,
    inference::{
        InferenceService, MemoryReservation, provider_origin, rate_limited_reason,
        resolution_origin,
    },
    observability::{ErrorOrigin, Wait},
    providers::{
        ForwardError, ProviderError, RequestBody, Route, StreamOptions,
        model_list::codex::CodexListRequest,
    },
    resolution::{ApiFormat, GatewayRateLimitExceeded, ResolutionError, SpendLimitExceeded},
    server::GatewayLifecycleState,
};

const MAX_GATEWAY_KEY_BYTES: usize = 8192;
pub(crate) const GATEWAY_HOP_HEADER: &str = "langfuse-gateway-hop";
/// Maximum number of distinct prior gateway deployments allowed in a hop chain.
const MAX_GATEWAY_HOPS: usize = 2;

/// Validates the incoming `langfuse-gateway-hop` chain against this deployment's
/// `own_token`. Self-loops (same deployment token) reject on hop 1, while chains
/// across distinct deployments pass up to `MAX_GATEWAY_HOPS`.
pub(crate) fn validate_gateway_hops(
    headers: &HeaderMap,
    own_token: &str,
) -> Result<Option<String>, InferenceHttpError> {
    let mut values = headers.get_all(GATEWAY_HOP_HEADER).iter();
    let Some(first) = values.next() else {
        return Ok(None);
    };
    if values.next().is_some() {
        return Err(InferenceHttpError::LoopDetected);
    }
    let raw = first
        .to_str()
        .map_err(|_| InferenceHttpError::LoopDetected)?;
    let mut tokens = Vec::new();
    for part in raw.split(',') {
        let token = part.trim();
        if token.len() != 16
            || !token
                .bytes()
                .all(|byte| byte.is_ascii_digit() || matches!(byte, b'a'..=b'f'))
            || token == own_token
            || tokens.contains(&token)
        {
            return Err(InferenceHttpError::LoopDetected);
        }
        tokens.push(token);
        if tokens.len() > MAX_GATEWAY_HOPS {
            return Err(InferenceHttpError::LoopDetected);
        }
    }
    if tokens.is_empty() {
        return Err(InferenceHttpError::LoopDetected);
    }
    Ok(Some(tokens.join(",")))
}

pub(crate) fn next_gateway_hop_header(headers: &HeaderMap, own_token: &str) -> header::HeaderValue {
    let next = match validate_gateway_hops(headers, own_token) {
        Ok(Some(existing)) => format!("{existing},{own_token}"),
        Ok(None) | Err(_) => own_token.to_owned(),
    };
    #[expect(
        clippy::expect_used,
        reason = "hex deployment tokens and commas are always valid HTTP header bytes"
    )]
    header::HeaderValue::from_str(&next).expect("valid hop header")
}

#[derive(Clone)]
pub(crate) struct InferenceRouteState {
    inference: Option<Arc<InferenceService>>,
    lifecycle: GatewayLifecycleState,
}

impl InferenceRouteState {
    pub(crate) fn ready_inference(&self) -> Option<Arc<InferenceService>> {
        self.inference
            .as_ref()
            .filter(|_| self.lifecycle.is_ready())
            .cloned()
    }
}

/// Build inference routes. An unconfigured or draining service returns 503.
pub fn router(inference: Option<InferenceService>, lifecycle: GatewayLifecycleState) -> Router {
    let body_deadline = inference
        .as_ref()
        .map(InferenceService::request_read_timeout);
    let router = Router::new()
        .route("/openai/v1/responses", post(handle_responses))
        .route(
            "/openai/v1/responses/compact",
            post(handle_responses_compact),
        )
        .route("/openai/v1/chat/completions", post(handle_chat_completions))
        .route("/openai/v1/decisions", post(handle_decisions))
        .route("/openai/v1/embeddings", post(handle_embeddings))
        .route("/openai/v1/models", get(handle_openai_models))
        .route("/anthropic/v1/messages", post(handle_messages))
        .route(
            "/anthropic/v1/messages/count_tokens",
            post(handle_count_tokens),
        )
        .route("/anthropic/v1/models", get(handle_anthropic_models))
        .route("/mcp/{server_name}", any(crate::mcp::handle_mcp))
        .with_state(InferenceRouteState {
            inference: inference.map(Arc::new),
            lifecycle,
        });
    let router = match body_deadline {
        Some(deadline) => router.layer(RequestBodyDeadlineLayer::new(deadline)),
        None => router,
    };
    router.layer(axum::middleware::from_fn(assign_request_id))
}

async fn handle_responses(State(state): State<InferenceRouteState>, request: Request) -> Response {
    handle_inference(state, request, Route::OpenAiResponses).await
}

async fn handle_responses_compact(
    State(state): State<InferenceRouteState>,
    request: Request,
) -> Response {
    handle_inference(state, request, Route::OpenAiResponsesCompact).await
}

async fn handle_chat_completions(
    State(state): State<InferenceRouteState>,
    request: Request,
) -> Response {
    handle_inference(state, request, Route::OpenAiChatCompletions).await
}

async fn handle_decisions(State(state): State<InferenceRouteState>, request: Request) -> Response {
    handle_inference(state, request, Route::OpenAiDecisions).await
}

async fn handle_embeddings(State(state): State<InferenceRouteState>, request: Request) -> Response {
    handle_inference(state, request, Route::OpenAiEmbeddings).await
}

async fn handle_openai_models(
    State(state): State<InferenceRouteState>,
    request: Request,
) -> Response {
    handle_models(state, request, ApiFormat::OpenAiResponses).await
}

async fn handle_messages(State(state): State<InferenceRouteState>, request: Request) -> Response {
    handle_inference(state, request, Route::AnthropicMessages).await
}

async fn handle_count_tokens(
    State(state): State<InferenceRouteState>,
    request: Request,
) -> Response {
    handle_inference(state, request, Route::AnthropicCountTokens).await
}

async fn handle_anthropic_models(
    State(state): State<InferenceRouteState>,
    request: Request,
) -> Response {
    handle_models(state, request, ApiFormat::AnthropicMessages).await
}

async fn handle_inference(
    state: InferenceRouteState,
    mut request: Request,
    route: Route,
) -> Response {
    let mut correlation = request
        .extensions_mut()
        .remove::<RequestCorrelation>()
        .unwrap_or_default();
    correlation
        .observation()
        .record_provider(route.api_format().provider().as_str());
    let result = match prepare_request(&state, request.headers(), route.api_format()) {
        Ok((inference, gateway_key, _)) => {
            relay(&inference, &gateway_key, request, route, &mut correlation).await
        }
        Err(error) => Err(error),
    };
    finish_response(result, route.api_format(), &correlation)
}

async fn handle_models(
    state: InferenceRouteState,
    mut request: Request,
    api_format: ApiFormat,
) -> Response {
    let correlation = request
        .extensions_mut()
        .remove::<RequestCorrelation>()
        .unwrap_or_default();
    correlation
        .observation()
        .record_provider(api_format.provider().as_str());
    let codex = codex_list_request(request.uri(), request.headers());
    let result = match prepare_request(&state, request.headers(), api_format) {
        Ok((inference, gateway_key, incoming_hops)) => {
            models(
                &inference,
                &gateway_key,
                api_format,
                codex.as_ref(),
                incoming_hops.as_deref(),
                &correlation,
            )
            .await
        }
        Err(error) => Err(error),
    };
    finish_response(result, api_format, &correlation)
}

fn prepare_request(
    state: &InferenceRouteState,
    headers: &HeaderMap,
    api_format: ApiFormat,
) -> Result<(Arc<InferenceService>, String, Option<String>), InferenceHttpError> {
    let inference = state
        .inference
        .as_ref()
        .filter(|_| state.lifecycle.is_ready())
        .cloned()
        .ok_or(InferenceHttpError::Unavailable)?;
    let incoming_hops = validate_gateway_hops(headers, inference.hop_token())?;
    let gateway_key = gateway_key(headers, api_format)?.to_owned();
    Ok((inference, gateway_key, incoming_hops))
}

fn finish_response(
    result: Result<Response, InferenceHttpError>,
    api_format: ApiFormat,
    correlation: &RequestCorrelation,
) -> Response {
    let mut response = match result {
        Ok(response) => response,
        Err(error) => {
            let (origin, reason) = error.origin();
            correlation.observation().record_error(origin, reason);
            error.into_native_response(api_format, correlation)
        }
    };
    correlation.apply_generation_headers(response.headers_mut());
    correlation.apply_resolution_headers(response.headers_mut());
    response
}

/// Only Codex sends `client_version`, and it reads only its own model format. Users opt
/// in to the full list with `catalog=full` in Codex's `model_catalog_url`.
fn codex_list_request(uri: &axum::http::Uri, headers: &HeaderMap) -> Option<CodexListRequest> {
    let query = || url::form_urlencoded::parse(uri.query().unwrap_or_default().as_bytes());
    let (_, client_version) = query().find(|(name, _)| name == "client_version")?;
    // The full list is only sent compressed. Codex accepts that from 0.171.0, while
    // versions before 0.166.0 would drop a list this large.
    let accepts_gzip = headers
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|encoding| encoding.trim() == "gzip");
    Some(CodexListRequest {
        client_version: client_version.into_owned(),
        full: accepts_gzip && query().any(|(name, value)| name == "catalog" && value == "full"),
    })
}

async fn models(
    inference: &InferenceService,
    gateway_key: &str,
    api_format: ApiFormat,
    codex: Option<&CodexListRequest>,
    incoming_hops: Option<&str>,
    correlation: &RequestCorrelation,
) -> Result<Response, InferenceHttpError> {
    let (body, is_gzipped) = inference
        .fetch_model_catalog(gateway_key, api_format, codex, incoming_hops, correlation)
        .await
        .map_err(InferenceHttpError::Resolution)?;
    let mut response = ([(header::CONTENT_TYPE, "application/json")], body).into_response();
    if is_gzipped {
        response.headers_mut().insert(
            header::CONTENT_ENCODING,
            header::HeaderValue::from_static("gzip"),
        );
    }
    Ok(response)
}

async fn relay(
    inference: &InferenceService,
    gateway_key: &str,
    request: Request,
    route: Route,
    correlation: &mut RequestCorrelation,
) -> Result<Response, InferenceHttpError> {
    // Model extraction and upstream rewriting require an uncompressed JSON body.
    if !crate::transport::identity_encoding(request.headers()) {
        return Err(InferenceHttpError::UnsupportedEncoding);
    }
    // Held with the execution and released once the response ends.
    let reservation = inference
        .try_reserve_memory("request")
        .map_err(InferenceHttpError::Resolution)?;
    let (parts, body) = request.into_parts();
    let started = Instant::now();
    let read = read_request_body(
        body,
        &parts.headers,
        inference.max_request_bytes(),
        reservation,
    )
    .await;
    correlation
        .observation()
        .record_wait(Wait::RequestBody, started.elapsed());
    let (bytes, reservation) = read?;
    let request_bytes = bytes.len();
    correlation
        .observation()
        .record_request_bytes(request_bytes);
    // The reservation travels with the body, so a caller that disconnects mid-parse
    // cannot free budget while the parse still holds the body.
    let (parsed, reservation) = inference
        .run_cpu(
            crate::cpu::CpuJob::ParseRequest,
            crate::cpu::CpuClass::Standard,
            request_bytes,
            move || (parse_request_body(bytes, route.api_format()), reservation),
        )
        .instrument(tracing::info_span!(
            "request.parse",
            otel.kind = "internal",
            http.request.body.size = byte_count(request_bytes)
        ))
        .await
        .map_err(InferenceHttpError::Resolution)?;
    let request_body = parsed?;
    let mut reservation = Some(reservation);
    let (permit, context) = inference
        .resolve_and_admit(
            gateway_key,
            route,
            &parts.headers,
            &request_body,
            &mut reservation,
            correlation,
        )
        .await
        .map_err(InferenceHttpError::Resolution)?;
    let parse_growth = permit
        .charges_spend()
        .then(|| {
            reservation
                .as_ref()
                .map(|r| r.deferred(MAX_RESPONSE_PARSE_BYTES - MAX_OUTPUT_CAPTURE_BYTES))
        })
        .flatten();
    inference
        .forward(
            permit,
            context,
            &parts.headers,
            RequestBody {
                bytes: request_body.bytes,
                model_range: request_body.model_range,
                stream_options: request_body.stream_options,
                streaming: request_body.streaming,
                reservation: reservation
                    .map(|r| -> crate::providers::BodyReservation { Box::new(r) }),
                parse_growth,
            },
            route,
            correlation,
        )
        .await
        .map_err(|error| match error {
            ForwardError::Provider(provider) => InferenceHttpError::Provider(provider),
            ForwardError::GuardrailBlocked(rejection) => {
                InferenceHttpError::Resolution(ResolutionError::GuardrailBlocked(rejection))
            }
            ForwardError::Busy => InferenceHttpError::Resolution(ResolutionError::Busy),
        })
}

/// The caller body, parsed once on arrival.
pub(crate) struct ParsedRequest {
    bytes: Bytes,
    pub(crate) model: String,
    model_range: Range<usize>,
    stream_options: StreamOptions,
    streaming: bool,
    pub(crate) background: BackgroundRequest,
    /// Where the conversation members guardrails scan sit.
    pub(crate) scanned: ScannedMembers,
}

/// Whether a Responses call may run in the background, answering before it has
/// usage. Anything but an absent, `null` or `false` member counts.
#[derive(Clone, Copy, Default)]
pub(crate) struct BackgroundRequest {
    /// Asked for by the `background` member, which a target can override or drop.
    pub(crate) exact: bool,
    /// Asked for by a member that differs only in case. Target edits match
    /// names exactly, so it always reaches the provider.
    pub(crate) case_variant: bool,
}

impl ParsedRequest {
    pub(crate) fn body(&self) -> &Bytes {
        &self.bytes
    }
}

/// The top-level members of a request body, borrowed from it.
struct Members<'a> {
    model: Seen<'a>,
    /// Kept raw so a non-boolean value is left for the provider to reject.
    stream: Seen<'a>,
    stream_options: Seen<'a>,
    background: Seen<'a>,
    background_case_variant: Seen<'a>,
    /// The members guardrails scan, in the order of `MembersSeed::scanned`.
    scanned: Vec<Seen<'a>>,
}

/// How often a member the gateway reads appeared. Parsers disagree on which
/// duplicate wins, so the gateway never picks one.
#[derive(Clone, Copy)]
enum Seen<'a> {
    Absent,
    Once(&'a RawValue),
    Duplicated,
}

impl<'a> Seen<'a> {
    fn record(&mut self, value: &'a RawValue) {
        *self = match self {
            Self::Absent => Self::Once(value),
            Self::Once(_) | Self::Duplicated => Self::Duplicated,
        };
    }

    /// Whether a provider could read the member as an enabled flag.
    fn may_be_enabled(self) -> bool {
        match self {
            Self::Absent => false,
            Self::Once(value) => !matches!(value.get(), "false" | "null"),
            Self::Duplicated => true,
        }
    }

    /// The single value; a duplicate could route one model and send another.
    fn unique(self) -> Result<Option<&'a RawValue>, InferenceHttpError> {
        match self {
            Self::Absent => Ok(None),
            Self::Once(value) => Ok(Some(value)),
            Self::Duplicated => Err(InferenceHttpError::InvalidBody),
        }
    }
}

/// Extracts only the routing/guardrail members without copying every member
/// up front; capture parses the body only when a generation is recorded.
#[derive(Clone, Copy)]
struct MembersSeed {
    /// The members of the request's format that hold the conversation.
    scanned: &'static [&'static str],
}

impl<'de> serde::de::DeserializeSeed<'de> for MembersSeed {
    type Value = Members<'de>;

    fn deserialize<D: serde::Deserializer<'de>>(
        self,
        deserializer: D,
    ) -> Result<Self::Value, D::Error> {
        deserializer.deserialize_map(self)
    }
}

impl<'de> serde::de::Visitor<'de> for MembersSeed {
    type Value = Members<'de>;

    fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("a JSON object")
    }

    fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
        let mut members = Members {
            model: Seen::Absent,
            stream: Seen::Absent,
            stream_options: Seen::Absent,
            background: Seen::Absent,
            background_case_variant: Seen::Absent,
            scanned: vec![Seen::Absent; self.scanned.len()],
        };
        while let Some(key) = map.next_key::<std::borrow::Cow<'de, str>>()? {
            let value: &'de RawValue = map.next_value()?;
            match key.as_ref() {
                "model" => members.model.record(value),
                "stream" => members.stream.record(value),
                "stream_options" => members.stream_options.record(value),
                other if other.eq_ignore_ascii_case("stream_options") => {
                    members.stream_options = Seen::Duplicated;
                }
                "background" => members.background.record(value),
                other if other.eq_ignore_ascii_case("background") => {
                    members.background_case_variant.record(value);
                }
                _ => {}
            }
            if let Some(seen) = self
                .scanned
                .iter()
                .position(|name| *name == key)
                .and_then(|index| members.scanned.get_mut(index))
            {
                seen.record(value);
            }
        }
        Ok(members)
    }
}

/// Validates the JSON body and locates the model, stream flag, `stream_options`,
/// and conversation members scanned by guardrails.
fn parse_request_body(
    bytes: Bytes,
    api_format: ApiFormat,
) -> Result<ParsedRequest, InferenceHttpError> {
    let seed = MembersSeed {
        scanned: crate::capture::request_spec(api_format).members,
    };
    let mut deserializer = serde_json::Deserializer::from_slice(&bytes);
    let members = serde::de::DeserializeSeed::deserialize(seed, &mut deserializer)
        .and_then(|members| deserializer.end().map(|()| members))
        .map_err(|_| InferenceHttpError::InvalidBody)?;
    let raw_model = members
        .model
        .unique()?
        .ok_or(InferenceHttpError::InvalidBody)?;
    let model = serde_json::from_str::<String>(raw_model.get())
        .map_err(|_| InferenceHttpError::InvalidBody)?;
    if model.is_empty() {
        return Err(InferenceHttpError::InvalidBody);
    }
    let model_range = value_range(&bytes, raw_model).ok_or(InferenceHttpError::InvalidBody)?;
    let streaming = members
        .stream
        .unique()?
        .is_some_and(|stream| stream.get() == "true");
    let stream_options = if api_format == ApiFormat::OpenAiChatCompletions && streaming {
        let raw = members.stream_options.unique()?;
        StreamOptions::plan(&bytes, raw).ok_or(InferenceHttpError::InvalidBody)?
    } else {
        StreamOptions::Unchanged
    };
    let background = if api_format == ApiFormat::OpenAiResponses {
        BackgroundRequest {
            exact: members.background.may_be_enabled(),
            case_variant: members.background_case_variant.may_be_enabled(),
        }
    } else {
        BackgroundRequest::default()
    };
    let mut scanned = ScannedMembers::new(seed.scanned);
    for (name, seen) in seed.scanned.iter().zip(members.scanned) {
        match seen {
            Seen::Absent => {}
            Seen::Once(raw) => {
                scanned.push(
                    name,
                    value_range(&bytes, raw).ok_or(InferenceHttpError::InvalidBody)?,
                );
            }
            Seen::Duplicated => scanned.mark_duplicated(),
        }
    }
    Ok(ParsedRequest {
        bytes,
        model,
        model_range,
        stream_options,
        streaming,
        background,
        scanned,
    })
}

/// The byte range of a value borrowed from `body`.
pub(crate) fn value_range(body: &[u8], value: &RawValue) -> Option<Range<usize>> {
    let start = value
        .get()
        .as_ptr()
        .addr()
        .checked_sub(body.as_ptr().addr())?;
    let end = start
        .checked_add(value.get().len())
        .filter(|end| *end <= body.len())?;
    Some(start..end)
}

/// Buffer the client body, reserving its allocation from the memory budget as bytes
/// arrive. A declared length is checked before reading and caps buffer growth, but is
/// not reserved up front, so a client that declares a large body and stalls holds only
/// what it actually sent. The router's body deadline bounds the read. The wait is mostly
/// the caller's upload, so it gets its own span and the measured size lands on the server
/// span for aggregation.
pub(crate) async fn read_request_body(
    body: Body,
    headers: &HeaderMap,
    max_bytes: usize,
    mut reservation: MemoryReservation,
) -> Result<(Bytes, MemoryReservation), InferenceHttpError> {
    let server = tracing::Span::current();
    let span = tracing::info_span!(
        "request.body",
        otel.kind = "internal",
        http.request.body.size = tracing::field::Empty
    );
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok()?.parse::<u64>().ok())
        .map(|length| usize::try_from(length).unwrap_or(usize::MAX));
    let bytes = async {
        if declared.is_some_and(|declared| declared > max_bytes) {
            return Err(InferenceHttpError::TooLarge);
        }
        let capacity_limit = declared.unwrap_or(max_bytes);
        let mut body = body;
        let mut buffer = Vec::new();
        while let Some(frame) = body.frame().await {
            let Ok(data) = frame.map_err(body_error)?.into_data() else {
                continue;
            };
            let total = buffer.len() + data.len();
            if total > max_bytes {
                return Err(InferenceHttpError::TooLarge);
            }
            if total > buffer.capacity() {
                let capacity = buffer
                    .capacity()
                    .saturating_mul(2)
                    .clamp(total, capacity_limit.max(total));
                reservation
                    .try_reserve_body(capacity, "request_body")
                    .map_err(InferenceHttpError::Resolution)?;
                buffer.reserve_exact(capacity - buffer.len());
            }
            buffer.extend_from_slice(&data);
        }
        let bytes = Bytes::from(buffer);
        tracing::Span::current().record("http.request.body.size", byte_count(bytes.len()));
        Ok::<_, InferenceHttpError>(bytes)
    }
    .instrument(span)
    .await?;
    server.record("http.request.body.size", byte_count(bytes.len()));
    Ok((bytes, reservation))
}

/// The router's body deadline surfaces as a body error.
fn body_error(error: axum::Error) -> InferenceHttpError {
    if error.into_inner().is::<TimeoutError>() {
        InferenceHttpError::RequestTimeout
    } else {
        InferenceHttpError::InvalidBody
    }
}

fn byte_count(len: usize) -> i64 {
    i64::try_from(len).unwrap_or(i64::MAX)
}

fn gateway_key(headers: &HeaderMap, api_format: ApiFormat) -> Result<&str, InferenceHttpError> {
    extract_gateway_key(headers, api_format == ApiFormat::AnthropicMessages)
}

pub(crate) fn extract_gateway_key(
    headers: &HeaderMap,
    allow_x_api_key: bool,
) -> Result<&str, InferenceHttpError> {
    let bearer = single_header(headers, header::AUTHORIZATION.as_str())?
        .map(extract_bearer_token)
        .transpose()?
        .flatten();
    let api_key = if allow_x_api_key {
        single_header(headers, "x-api-key")?.filter(|value| !value.trim().is_empty())
    } else {
        None
    };
    let key = match (api_key, bearer) {
        (Some(api_key), Some(bearer)) if api_key != bearer => {
            return Err(InferenceHttpError::AmbiguousCredential);
        }
        (Some(key), _) | (None, Some(key)) => key,
        (None, None) => return Err(InferenceHttpError::MissingCredential),
    };
    if key.len() > MAX_GATEWAY_KEY_BYTES
        || !key
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && byte != b',')
    {
        return Err(InferenceHttpError::Credential);
    }
    Ok(key)
}

fn extract_bearer_token(value: &str) -> Result<Option<&str>, InferenceHttpError> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("Bearer") {
        return Ok(None);
    }
    value
        .split_once(' ')
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("Bearer"))
        .map(|(_, token)| Some(token))
        .ok_or(InferenceHttpError::Credential)
}

fn single_header<'a>(
    headers: &'a HeaderMap,
    name: &str,
) -> Result<Option<&'a str>, InferenceHttpError> {
    let mut values = headers.get_all(name).iter();
    let Some(value) = values.next() else {
        return Ok(None);
    };
    if values.next().is_some() {
        return Err(InferenceHttpError::Credential);
    }
    value
        .to_str()
        .map(Some)
        .map_err(|_| InferenceHttpError::Credential)
}

pub(crate) enum InferenceHttpError {
    Unavailable,
    LoopDetected,
    MissingCredential,
    Credential,
    AmbiguousCredential,
    TooLarge,
    RequestTimeout,
    UnsupportedEncoding,
    InvalidBody,
    Resolution(ResolutionError),
    Provider(ProviderError),
}

#[derive(Serialize)]
struct OpenAiErrorResponse<'a> {
    error: OpenAiErrorDetail<'a>,
    request_id: &'a str,
}
#[derive(Serialize)]
struct OpenAiErrorDetail<'a> {
    message: &'a str,
    #[serde(rename = "type")]
    kind: &'static str,
    param: Option<&'static str>,
    code: &'static str,
}

#[derive(Serialize)]
struct AnthropicErrorResponse<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    error: AnthropicErrorDetail<'a>,
    request_id: &'a str,
}
#[derive(Serialize)]
struct AnthropicErrorDetail<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    message: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<AnthropicErrorDetails>,
}
#[derive(Serialize)]
struct AnthropicErrorDetails {
    error_code: &'static str,
}

/// Tells Claude Code that a guardrail rejection is final. It resends a 400 it does not recognize
/// in several variants, also on older models. Anthropic does not document this value.
const ANTHROPIC_FINAL_REJECTION_ERROR_CODE: &str = "dlp_request_denied";

impl InferenceHttpError {
    fn category(&self) -> (&'static str, &'static str) {
        use ResolutionError as R;
        match self {
            Self::Unavailable => ("admission", "unavailable"),
            Self::LoopDetected => ("request", "loop_detected"),
            Self::MissingCredential => ("authentication", "missing_credential"),
            Self::Credential => ("authentication", "invalid_credential"),
            Self::AmbiguousCredential => ("authentication", "ambiguous_credential"),
            Self::TooLarge => ("request", "body_too_large"),
            Self::RequestTimeout => ("request", "body_timeout"),
            Self::UnsupportedEncoding => ("request", "unsupported_content_encoding"),
            Self::InvalidBody => ("request", "invalid_body"),
            Self::Resolution(error) => (
                "resolution",
                match error {
                    R::InvalidCredential | R::Authentication => "authentication",
                    R::InvalidRequest => "invalid_request",
                    R::Forbidden => "forbidden",
                    R::ModelNotAllowed => "model_not_allowed",
                    R::ReasoningLevelNotAllowed => "reasoning_level_not_allowed",
                    R::FastModeNotAllowed => "fast_mode_not_allowed",
                    R::NoRoute => "no_route",
                    R::McpServerNotAllowed => "mcp_server_not_allowed",
                    R::McpServerNotFound => "mcp_server_not_found",
                    R::RateLimited(limit) => rate_limited_reason(limit.kind()),
                    R::GatewayRateLimited(_) => "gateway_rate_limited",
                    R::SpendLimitExceeded(_) => "spend_limit_exceeded",
                    R::SpendLimitUnavailable => "spend_limit_unavailable",
                    R::SpendLimitUnpricedModel => "spend_limit_unpriced_model",
                    R::SpendLimitBackgroundRequest => "spend_limit_background_request",
                    R::GuardrailBlocked(rejection) => rejection.error_code(),
                    R::Busy => "capacity",
                    R::ModelDiscoveryUnavailable => "model_discovery_unavailable",
                    R::Timeout => "timeout",
                    R::Unavailable => "unavailable",
                    R::Configuration => "configuration",
                    R::Transport => "transport",
                    R::InvalidResponse => "invalid_response",
                    R::ResponseTooLarge => "response_too_large",
                },
            ),
            Self::Provider(error) => (
                "provider",
                match error {
                    ProviderError::Timeout => "timeout",
                    ProviderError::Transport => "transport",
                    ProviderError::Configuration => "configuration",
                },
            ),
        }
    }

    pub(crate) fn classify(&self) -> Classification {
        match self {
            Self::LoopDetected => (
                StatusCode::BAD_REQUEST,
                "Request looped back into Langfuse AI Gateway",
                "invalid_request_error",
                "loop_detected",
            ),
            Self::MissingCredential => (
                StatusCode::UNAUTHORIZED,
                "No gateway credential was sent. Set your Langfuse gateway key as the API key.",
                "authentication_error",
                "missing_api_key",
            ),
            Self::Credential => (
                StatusCode::UNAUTHORIZED,
                "Invalid gateway credential",
                "authentication_error",
                "invalid_api_key",
            ),
            Self::AmbiguousCredential => (
                StatusCode::UNAUTHORIZED,
                "Conflicting gateway credentials in the Authorization and x-api-key headers",
                "authentication_error",
                "ambiguous_api_key",
            ),
            Self::TooLarge => (
                StatusCode::PAYLOAD_TOO_LARGE,
                "Request body exceeds gateway limit",
                "invalid_request_error",
                "request_too_large",
            ),
            Self::RequestTimeout => (
                StatusCode::REQUEST_TIMEOUT,
                "Request body read deadline exceeded",
                "invalid_request_error",
                "request_timeout",
            ),
            Self::UnsupportedEncoding => (
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "Unsupported request Content-Encoding",
                "invalid_request_error",
                "unsupported_content_encoding",
            ),
            Self::InvalidBody => (
                StatusCode::BAD_REQUEST,
                "Invalid request body",
                "invalid_request_error",
                "invalid_body",
            ),
            Self::Unavailable | Self::Provider(ProviderError::Configuration) => (
                StatusCode::SERVICE_UNAVAILABLE,
                "Gateway temporarily unavailable",
                "server_error",
                "gateway_unavailable",
            ),
            Self::Provider(ProviderError::Timeout) => (
                StatusCode::GATEWAY_TIMEOUT,
                "Upstream deadline exceeded",
                "server_error",
                "upstream_timeout",
            ),
            Self::Provider(ProviderError::Transport) => (
                StatusCode::BAD_GATEWAY,
                "Upstream request failed",
                "server_error",
                "upstream_error",
            ),
            Self::Resolution(error) => classify_resolution(error),
        }
    }

    pub(crate) fn origin(&self) -> (ErrorOrigin, &'static str) {
        match self {
            Self::Unavailable => (ErrorOrigin::Gateway, "unavailable"),
            Self::LoopDetected => (ErrorOrigin::Client, "loop_detected"),
            Self::MissingCredential => (ErrorOrigin::Client, "missing_credential"),
            Self::Credential => (ErrorOrigin::Client, "invalid_credential"),
            Self::AmbiguousCredential => (ErrorOrigin::Client, "ambiguous_credential"),
            Self::TooLarge => (ErrorOrigin::Client, "body_too_large"),
            Self::RequestTimeout => (ErrorOrigin::Client, "body_timeout"),
            Self::UnsupportedEncoding => (ErrorOrigin::Client, "unsupported_content_encoding"),
            Self::InvalidBody => (ErrorOrigin::Client, "invalid_body"),
            Self::Resolution(error) => resolution_origin(error),
            Self::Provider(error) => provider_origin(*error),
        }
    }

    fn gateway_rate_limit(&self) -> Option<&GatewayRateLimitExceeded> {
        match self {
            Self::Resolution(ResolutionError::GatewayRateLimited(limit)) => Some(limit.as_ref()),
            _ => None,
        }
    }

    fn spend_limit(&self) -> Option<&SpendLimitExceeded> {
        match self {
            Self::Resolution(ResolutionError::SpendLimitExceeded(limit)) => Some(limit.as_ref()),
            _ => None,
        }
    }

    /// Rate and spend limits name the exhausted limit, and guardrails the matching
    /// guardrail, instead of the generic `message`.
    fn message<'a>(&'a self, message: &'a str) -> &'a str {
        match self {
            Self::Resolution(ResolutionError::RateLimited(limit)) => limit.message(),
            Self::Resolution(ResolutionError::GatewayRateLimited(limit)) => limit.message(),
            Self::Resolution(ResolutionError::GuardrailBlocked(rejection)) => rejection.message(),
            _ => self
                .spend_limit()
                .map_or(message, SpendLimitExceeded::message),
        }
    }

    fn rejection(&self) -> GatewayRejection {
        let (status, message, _, _) = self.classify();
        let (origin, reason) = self.origin();
        GatewayRejection {
            status: status.as_u16(),
            origin,
            reason,
            message: self.message(message).to_owned(),
        }
    }

    fn is_final_guardrail_rejection(&self) -> bool {
        matches!(
            self,
            Self::Resolution(ResolutionError::GuardrailBlocked(rejection))
                if rejection.is_final()
        )
    }

    fn into_native_response(
        self,
        api_format: ApiFormat,
        correlation: &RequestCorrelation,
    ) -> Response {
        let (phase, reason) = self.category();
        let (origin, _) = self.origin();
        let (status, message, kind, code) = self.classify();
        let rate_limit = match &self {
            Self::Resolution(ResolutionError::RateLimited(limit)) => Some(limit.as_ref()),
            _ => None,
        };
        let gateway_rate_limit = self.gateway_rate_limit();
        // Caller mistakes are routine; only failures that need an operator warn.
        log_rejection(
            phase,
            reason,
            origin,
            status,
            rate_limit,
            gateway_rate_limit,
        );
        let request_id = correlation.id();
        let spend_limit = self.spend_limit();
        let message = self.message(message);
        let mut response = match api_format {
            ApiFormat::OpenAiResponses
            | ApiFormat::OpenAiChatCompletions
            | ApiFormat::OpenAiDecisions
            | ApiFormat::OpenAiEmbeddings => (
                status,
                Json(OpenAiErrorResponse {
                    error: OpenAiErrorDetail {
                        message,
                        kind,
                        param: None,
                        code,
                    },
                    request_id,
                }),
            )
                .into_response(),
            ApiFormat::AnthropicMessages => (
                status,
                Json(AnthropicErrorResponse {
                    kind: "error",
                    error: AnthropicErrorDetail {
                        kind: anthropic_error_type(status),
                        message,
                        details: self.is_final_guardrail_rejection().then_some(
                            AnthropicErrorDetails {
                                error_code: ANTHROPIC_FINAL_REJECTION_ERROR_CODE,
                            },
                        ),
                    },
                    request_id,
                }),
            )
                .into_response(),
        };
        if let Some(limit) = rate_limit {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, limit.retry_after_secs().into());
        }
        if let Some(limit) = gateway_rate_limit {
            apply_gateway_rate_limit_headers(response.headers_mut(), limit);
        }
        if let Some(retry_after_secs) = spend_limit.and_then(SpendLimitExceeded::retry_after_secs) {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, retry_after_secs.into());
        }
        if matches!(
            &self,
            Self::Resolution(ResolutionError::GuardrailBlocked(rejection))
                if rejection.disable_retry()
        ) {
            response.headers_mut().insert(
                header::HeaderName::from_static("x-should-retry"),
                header::HeaderValue::from_static("false"),
            );
        }
        response
    }
}

fn log_rejection(
    phase: &'static str,
    reason: &'static str,
    origin: ErrorOrigin,
    status: StatusCode,
    rate_limit: Option<&crate::resolution::RateLimit>,
    gateway_rate_limit: Option<&GatewayRateLimitExceeded>,
) {
    if let Some(limit) = rate_limit {
        tracing::warn!(
            phase,
            reason,
            error.origin = origin.as_str(),
            status = status.as_u16(),
            rate_limit = limit.kind().as_str(),
            retry_after_secs = limit.retry_after_secs(),
            organization_id = limit.organization_id(),
            "gateway request rate limited"
        );
    } else if let Some(limit) = gateway_rate_limit {
        tracing::debug!(
            phase,
            reason,
            error.origin = origin.as_str(),
            status = status.as_u16(),
            policy_id = limit.policy_id(),
            retry_after_secs = limit.retry_after_secs(),
            organization_id = limit.organization_id(),
            "gateway request rate limited by rule"
        );
    } else if status.is_server_error() {
        tracing::warn!(
            phase,
            reason,
            error.origin = origin.as_str(),
            status = status.as_u16(),
            "gateway request rejected"
        );
    } else {
        tracing::debug!(
            phase,
            reason,
            error.origin = origin.as_str(),
            status = status.as_u16(),
            "gateway request rejected"
        );
    }
}

fn apply_gateway_rate_limit_headers(headers: &mut HeaderMap, limit: &GatewayRateLimitExceeded) {
    headers.insert(header::RETRY_AFTER, limit.retry_after_secs().into());
    headers.insert(
        header::HeaderName::from_static("x-ratelimit-limit-requests"),
        limit.limit().into(),
    );
    headers.insert(
        header::HeaderName::from_static("x-ratelimit-remaining-requests"),
        header::HeaderValue::from_static("0"),
    );
    if let Ok(reset_value) =
        header::HeaderValue::from_str(&format!("{}s", limit.retry_after_secs()))
    {
        headers.insert(
            header::HeaderName::from_static("x-ratelimit-reset-requests"),
            reset_value,
        );
    }
}

/// The status and message a refused resolution returns, for its generation.
pub(crate) fn resolution_rejection(error: &ResolutionError) -> GatewayRejection {
    InferenceHttpError::Resolution(error.clone()).rejection()
}

/// Status, message, error type and error code of a rejection.
type Classification = (StatusCode, &'static str, &'static str, &'static str);

const MCP_SERVER_NOT_ALLOWED: Classification = (
    StatusCode::FORBIDDEN,
    "MCP server is not allowed by your access policy",
    "permission_error",
    "mcp_server_not_allowed",
);

const MCP_SERVER_NOT_FOUND: Classification = (
    StatusCode::NOT_FOUND,
    "MCP server not found",
    "invalid_request_error",
    "mcp_server_not_found",
);

fn classify_resolution(error: &ResolutionError) -> Classification {
    use ResolutionError as R;
    match error {
        R::InvalidCredential | R::Authentication => (
            StatusCode::UNAUTHORIZED,
            "Invalid gateway credential",
            "authentication_error",
            "invalid_api_key",
        ),
        R::Forbidden => (
            StatusCode::FORBIDDEN,
            "Gateway access forbidden",
            "permission_error",
            "permission_denied",
        ),
        R::ModelNotAllowed => (
            StatusCode::FORBIDDEN,
            "Model is not allowed for this provider connection",
            "permission_error",
            "model_not_allowed",
        ),
        R::ReasoningLevelNotAllowed => (
            StatusCode::BAD_REQUEST,
            "Reasoning level is not allowed by model access policy",
            "invalid_request_error",
            "reasoning_level_not_allowed",
        ),
        R::FastModeNotAllowed => (
            StatusCode::BAD_REQUEST,
            "Fast mode is not allowed by model access policy",
            "invalid_request_error",
            "fast_mode_not_allowed",
        ),
        // OpenAI's own rate-limit type and code, so SDKs treat it as a 429 to back off.
        R::RateLimited(_) | R::GatewayRateLimited(_) => (
            StatusCode::TOO_MANY_REQUESTS,
            "Langfuse AI Gateway rate limit exceeded",
            "requests",
            "rate_limit_exceeded",
        ),
        R::SpendLimitExceeded(_) => SPEND_LIMIT_EXCEEDED,
        R::NoRoute => (
            StatusCode::NOT_FOUND,
            "No eligible provider connection",
            "invalid_request_error",
            "no_route",
        ),
        R::McpServerNotAllowed => MCP_SERVER_NOT_ALLOWED,
        R::McpServerNotFound => MCP_SERVER_NOT_FOUND,
        R::SpendLimitUnpricedModel => SPEND_LIMIT_UNPRICED_MODEL,
        R::SpendLimitBackgroundRequest => SPEND_LIMIT_BACKGROUND_REQUEST,
        R::GuardrailBlocked(rejection) => (
            rejection.http_status(),
            "Request blocked by a guardrail",
            rejection.error_type(),
            rejection.error_code(),
        ),
        R::InvalidRequest => (
            StatusCode::BAD_REQUEST,
            "Invalid gateway model",
            "invalid_request_error",
            "invalid_model",
        ),
        R::ModelDiscoveryUnavailable => (
            StatusCode::SERVICE_UNAVAILABLE,
            "Gateway model discovery is temporarily unavailable",
            "server_error",
            "model_discovery_unavailable",
        ),
        R::Unavailable | R::Configuration | R::Busy | R::SpendLimitUnavailable => (
            StatusCode::SERVICE_UNAVAILABLE,
            "Gateway temporarily unavailable",
            "server_error",
            "gateway_unavailable",
        ),
        R::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "Upstream deadline exceeded",
            "server_error",
            "upstream_timeout",
        ),
        R::Transport | R::InvalidResponse | R::ResponseTooLarge => (
            StatusCode::BAD_GATEWAY,
            "Upstream request failed",
            "server_error",
            "upstream_error",
        ),
    }
}

/// `OpenAI`'s type for an exhausted budget; the message names the limit.
const SPEND_LIMIT_EXCEEDED: Classification = (
    StatusCode::TOO_MANY_REQUESTS,
    "Budget exceeded",
    "insufficient_quota",
    "spend_limit_exceeded",
);
const SPEND_LIMIT_UNPRICED_MODEL: Classification = (
    StatusCode::BAD_REQUEST,
    "A budget applies to this API key, and Langfuse has no price for this model. Add a model price in Langfuse to use the model with this key.",
    "invalid_request_error",
    "spend_limit_unpriced_model",
);
const SPEND_LIMIT_BACKGROUND_REQUEST: Classification = (
    StatusCode::BAD_REQUEST,
    "A budget applies to this API key, and the cost of a background response cannot be counted toward it. Send the request without `background`, or use a key without a budget.",
    "invalid_request_error",
    "spend_limit_background_request",
);

fn anthropic_error_type(status: StatusCode) -> &'static str {
    match status {
        StatusCode::UNAUTHORIZED => "authentication_error",
        StatusCode::FORBIDDEN => "permission_error",
        StatusCode::NOT_FOUND => "not_found_error",
        StatusCode::TOO_MANY_REQUESTS => "rate_limit_error",
        StatusCode::PAYLOAD_TOO_LARGE => "request_too_large",
        StatusCode::SERVICE_UNAVAILABLE => "overloaded_error",
        status if status.is_client_error() => "invalid_request_error",
        _ => "api_error",
    }
}

#[cfg(test)]
mod tests;
