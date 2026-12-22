mod chat_completions;
pub(crate) use chat_completions::StreamOptions;
mod forward;
pub(crate) mod model_list;
mod outbound;
pub(crate) mod request_params;
mod routing_policy;
pub(crate) mod usage;

use std::{
    ops::Range,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use axum::{
    body::{Body, Bytes},
    http::{HeaderMap, HeaderName, HeaderValue, Response, StatusCode, header},
};
use reqwest::Client;
use reqwest_middleware::ClientWithMiddleware;
use tokio::time::Instant;
use tracing::Instrument;

pub use crate::transport::ProviderError;
use crate::{
    capture::{ExecutionCapture, MAX_RESPONSE_PARSE_BYTES, RelayOutcome, RequestInput},
    config::ExecutionLimits,
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuWork},
    guardrails::{
        BlockReason, Guardrail, GuardrailRejection, Guardrails, response::ResponseFormat,
    },
    inference::MemoryReservation,
    observability::{ErrorOrigin, RequestObservation, provider_status_reason},
    resolution::{
        ApiFormat, IngestionMode, ProviderConnection, ProviderCredential, ResolvedRequestContext,
    },
    transport,
};
pub use outbound::OutboundPolicy;
pub(crate) use outbound::PolicyResolver;

/// Largest provider response body buffered for output guardrail evaluation.
const MAX_JSON_RESPONSE_GUARDRAIL_BYTES: usize = MAX_RESPONSE_PARSE_BYTES;
/// Streamed SSE responses carry ~200-260 bytes of JSON framing per token, so
/// give SSE a larger raw buffer cap (still bounded by `memory_budget`) to match
/// the generation lengths allowed for non-streaming JSON responses.
const MAX_SSE_RESPONSE_GUARDRAIL_BYTES: usize = 32 * 1024 * 1024;

/// Failures that can end [`ProviderTransport::forward_route`]
/// before returning a provider response to the caller.
#[derive(Debug)]
pub(crate) enum ForwardError {
    Provider(ProviderError),
    GuardrailBlocked(GuardrailRejection),
    Busy,
}

impl From<ProviderError> for ForwardError {
    fn from(error: ProviderError) -> Self {
        Self::Provider(error)
    }
}

/// Resolved request inputs forwarded to an upstream provider.
pub(crate) struct ForwardRequest<'a> {
    pub(crate) permit: RequestPermit,
    pub(crate) context: ResolvedRequestContext,
    pub(crate) headers: &'a HeaderMap,
    pub(crate) request: RequestBody,
    pub(crate) route: Route,
    pub(crate) guardrails: Option<&'a Guardrails>,
}

#[derive(Clone, Copy)]
pub(crate) enum Route {
    OpenAiResponses,
    OpenAiResponsesCompact,
    OpenAiChatCompletions,
    OpenAiDecisions,
    OpenAiEmbeddings,
    AnthropicMessages,
    AnthropicCountTokens,
}

impl Route {
    pub(crate) fn api_format(self) -> ApiFormat {
        match self {
            Self::OpenAiResponses | Self::OpenAiResponsesCompact => ApiFormat::OpenAiResponses,
            Self::OpenAiChatCompletions => ApiFormat::OpenAiChatCompletions,
            Self::OpenAiDecisions => ApiFormat::OpenAiDecisions,
            Self::OpenAiEmbeddings => ApiFormat::OpenAiEmbeddings,
            Self::AnthropicMessages | Self::AnthropicCountTokens => ApiFormat::AnthropicMessages,
        }
    }

    fn path(self) -> &'static str {
        match self {
            Self::OpenAiResponses => "/responses",
            Self::OpenAiResponsesCompact => "/responses/compact",
            Self::OpenAiChatCompletions => "/chat/completions",
            Self::OpenAiDecisions => "/decisions",
            Self::OpenAiEmbeddings => "/embeddings",
            Self::AnthropicMessages => "/messages",
            Self::AnthropicCountTokens => "/messages/count_tokens",
        }
    }

    pub(crate) fn captures_generation(self) -> bool {
        matches!(
            self,
            Self::OpenAiResponses
                | Self::OpenAiResponsesCompact
                | Self::OpenAiChatCompletions
                | Self::OpenAiDecisions
                | Self::OpenAiEmbeddings
                | Self::AnthropicMessages
        )
    }

    // Decisions only return caller-defined choices/categories; Responses
    // compaction returns opaque encrypted compaction items plus retained user
    // turns; embeddings and count_tokens have no generated model text.
    pub(crate) fn evaluates_response_guardrails(self) -> bool {
        matches!(
            self,
            Self::OpenAiResponses | Self::OpenAiChatCompletions | Self::AnthropicMessages
        )
    }

    // Narrow-schema utility endpoints (`count_tokens`, `responses/compact`)
    // reject extra generation parameters, so target body edits only apply on
    // generation/embedding/decision routes.
    pub(crate) fn supports_param_edits(self) -> bool {
        match self {
            Self::OpenAiResponses
            | Self::OpenAiChatCompletions
            | Self::OpenAiDecisions
            | Self::OpenAiEmbeddings
            | Self::AnthropicMessages => true,
            Self::OpenAiResponsesCompact | Self::AnthropicCountTokens => false,
        }
    }
}

#[derive(Default)]
pub(crate) struct ProviderLimits {
    pub execution: ExecutionLimits,
}

/// An admitted execution: its deadline and in-flight accounting. Memory is reserved
/// separately, before the body is read.
pub struct RequestPermit {
    _active: crate::observability::Active,
    deadline: Instant,
    spend_limits: Option<crate::spend::SpendRecording>,
    /// Matched guardrails recorded on the generation.
    pub(crate) guardrails: Vec<crate::guardrails::Finding>,
    /// JSON string replacements from `redact` guardrails, spliced into the
    /// upstream body in one pass alongside `model` and `stream_options`.
    pub(crate) redactions: Vec<crate::guardrails::redact::BodyEdit>,
    /// Memory budget reserved for expanded redaction replacements, held until
    /// the forwarded request finishes.
    pub(crate) redaction_reservations: Vec<MemoryReservation>,
}

impl RequestPermit {
    /// The execution's cost counts toward spend limits.
    pub(crate) fn charges_spend(&self) -> bool {
        self.spend_limits.is_some()
    }
}

/// The validated caller body and the facts the relay needs about it.
pub(crate) struct RequestBody {
    pub bytes: Bytes,
    pub model_range: Range<usize>,
    /// Where `stream_options` sits, for opting a streamed Chat Completions call into usage.
    pub stream_options: StreamOptions,
    /// The caller asked for a streamed response (`"stream": true`).
    pub streaming: bool,
    /// Capacity held for the body, released with the execution once the response ends.
    pub reservation: Option<BodyReservation>,
    /// Grows the capacity when a response charged to spend limits needs a larger parse.
    pub parse_growth: Option<crate::capture::ResponseParseGrowth>,
}

pub(crate) type BodyReservation = Box<dyn Send + Sync>;

pub struct ProviderTransport {
    pub(super) destinations: DestinationClients,
    limits: ProviderLimits,
    telemetry: Option<crate::telemetry::Telemetry>,
    cpu: CpuWork,
    pub(super) hop_token: Arc<str>,
}

impl ProviderTransport {
    /// # Errors
    /// Returns [`ProviderError::Configuration`] when the HTTPS client cannot be initialized.
    pub fn new(execution: ExecutionLimits, policy: OutboundPolicy) -> Result<Self, ProviderError> {
        Self::with_limits(ProviderLimits { execution }, policy)
    }

    fn with_limits(limits: ProviderLimits, policy: OutboundPolicy) -> Result<Self, ProviderError> {
        let policy = Arc::new(policy);
        let client = provider_client_builder(limits.execution.max_execution_time)
            .build()
            .map_err(|_| ProviderError::Configuration)?;
        let custom_base_url_client = provider_client_builder(limits.execution.max_execution_time)
            .dns_resolver(PolicyResolver(Arc::clone(&policy)))
            .build()
            .map_err(|_| ProviderError::Configuration)?;
        Ok(Self {
            destinations: DestinationClients {
                client: crate::observability::instrument_client(client, "provider.headers"),
                custom_base_url_client: crate::observability::instrument_client(
                    custom_base_url_client,
                    "provider.headers",
                ),
                origin_override: None,
                policy,
            },
            limits,
            telemetry: None,
            cpu: CpuWork::new(),
            hop_token: Arc::from("0000000000000000"),
        })
    }

    pub(crate) fn with_telemetry(mut self, telemetry: crate::telemetry::Telemetry) -> Self {
        self.telemetry = Some(telemetry);
        self
    }

    pub(crate) fn with_cpu(mut self, cpu: CpuWork) -> Self {
        self.cpu = cpu;
        self
    }

    pub(crate) fn with_hop_token(mut self, hop_token: &str) -> Self {
        self.hop_token = Arc::from(hop_token);
        self
    }

    pub(crate) fn mcp_client(&self) -> &ClientWithMiddleware {
        &self.destinations.custom_base_url_client
    }

    pub(crate) fn outbound_policy(&self) -> &OutboundPolicy {
        &self.destinations.policy
    }

    pub(crate) fn execution_limits(&self) -> ExecutionLimits {
        self.limits.execution
    }

    /// Start the execution deadline. The execution's cost counts toward `spend_limits`
    /// once it finishes.
    pub(crate) fn admit(
        &self,
        spend_limits: Option<crate::spend::SpendRecording>,
    ) -> RequestPermit {
        RequestPermit {
            _active: crate::observability::Active::new("execution"),
            deadline: Instant::now() + self.limits.execution.max_execution_time,
            spend_limits,
            guardrails: Vec::new(),
            redactions: Vec::new(),
            redaction_reservations: Vec::new(),
        }
    }

    /// Forward as a streamed `OpenAI` Responses call.
    ///
    /// # Errors
    /// See [`Self::forward_route`].
    #[cfg(test)]
    pub async fn forward(
        &self,
        permit: RequestPermit,
        context: ResolvedRequestContext,
        headers: &HeaderMap,
        body: Bytes,
    ) -> Result<Response<Body>, ProviderError> {
        let model_range = model_range(&body)?;
        let stream_options = StreamOptions::from_body(&body);
        self.forward_route(
            ForwardRequest {
                permit,
                context,
                headers,
                request: RequestBody {
                    bytes: body,
                    stream_options,
                    model_range,
                    streaming: true,
                    reservation: None,
                    parse_growth: None,
                },
                route: Route::OpenAiResponses,
                guardrails: None,
            },
            &mut RequestCorrelation::from_headers(headers),
        )
        .await
        .map_err(|error| match error {
            ForwardError::Provider(provider) => provider,
            ForwardError::GuardrailBlocked(_) | ForwardError::Busy => ProviderError::Configuration,
        })
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "forwards execution capture inputs from forward_route"
    )]
    async fn start_capture(
        &self,
        route: Route,
        context: &ResolvedRequestContext,
        headers: &HeaderMap,
        body: &Bytes,
        redactions: &[crate::guardrails::redact::BodyEdit],
        reservation: Option<BodyReservation>,
        charges_spend: bool,
        streaming: bool,
        correlation: &mut RequestCorrelation,
    ) -> Result<(ExecutionCapture, Option<BodyReservation>), ProviderError> {
        if !route.captures_generation() {
            return Ok((ExecutionCapture::unobserved(), reservation));
        }
        let delivery = self
            .telemetry
            .as_ref()
            .filter(|_| context.ingestion_mode() != IngestionMode::None);
        // Spend recording also reads request `model_parameters` (e.g. `service_tier`)
        // to match pricing tiers even when `IngestionMode::None` skips telemetry delivery.
        let (input, reservation) = if delivery.is_some() || charges_spend {
            let capture_body = if redactions.is_empty() {
                body.clone()
            } else {
                let mut edits: Vec<(Range<usize>, &[u8])> = redactions
                    .iter()
                    .map(|edit| (edit.range.clone(), edit.replacement.as_slice()))
                    .collect();
                Bytes::from(
                    crate::guardrails::redact::splice_bytes(body, &mut edits)
                        .ok_or(ProviderError::Configuration)?,
                )
            };
            RequestInput::parse_on_cpu(
                &self.cpu,
                CpuClass::for_context(context),
                capture_body,
                streaming.then(|| route.api_format()),
                reservation,
            )
            .await
            .ok_or(ProviderError::Configuration)?
        } else {
            (RequestInput::omitted(body.len()), reservation)
        };
        let mut capture =
            ExecutionCapture::for_request(route.api_format(), context, headers, input);
        if let Some(telemetry) = delivery {
            capture.deliver_to(telemetry.clone(), context, headers, correlation);
        }
        Ok((capture, reservation))
    }

    pub(crate) async fn forward_route(
        &self,
        input: ForwardRequest<'_>,
        correlation: &mut RequestCorrelation,
    ) -> Result<Response<Body>, ForwardError> {
        Box::pin(forward::forward(self, input, correlation)).await
    }

    pub(super) fn stall_timeout(&self) -> Duration {
        self.limits.execution.stall_timeout
    }

    pub(super) fn cpu(&self) -> &CpuWork {
        &self.cpu
    }

    /// Relay a gateway-built response body under the execution deadlines, holding
    /// `owner` until the client has read it or the relay ends.
    pub(crate) fn relay_buffered<T: Send + 'static>(&self, body: Vec<u8>, owner: T) -> Body {
        transport::relay_buffered(
            body,
            Instant::now() + self.limits.execution.max_execution_time,
            self.limits.execution.stall_timeout,
            owner,
        )
    }

    #[cfg(test)]
    pub(crate) fn for_test(base_url: String, limits: ProviderLimits) -> Self {
        // Test providers listen on loopback, which the default policy blocks.
        let policy = OutboundPolicy {
            whitelisted_ips: vec![std::net::Ipv4Addr::LOCALHOST.into()],
            ..OutboundPolicy::default()
        };
        let mut provider = Self::with_limits(limits, policy).unwrap();
        provider.destinations.origin_override = Some(base_url);
        provider
    }
}

async fn finish_forward_response(
    response: reqwest::Response,
    execution: InFlight,
    api_format: ApiFormat,
    route: Route,
    incoming_headers: &HeaderMap,
    guardrails: Option<&Guardrails>,
    observation: &RequestObservation,
) -> Result<Response<Body>, ForwardError> {
    if let Some(request_id) = transport::provider_request_id(response.headers(), api_format) {
        tracing::Span::current().record("provider_request_id", request_id);
    }
    record_provider_status(observation, response.status());
    let run = execution.into_run(&response);
    if let Some(guardrails) = guardrails
        .filter(|_| has_active_response_guardrails(run.status, route, &run.execution.context))
    {
        observation.record_guardrails_evaluated();
        return Box::pin(run.execute(response, guardrails, incoming_headers)).await;
    }
    Ok(run.relay_passthrough(response))
}

fn has_active_response_guardrails(
    status: StatusCode,
    route: Route,
    context: &ResolvedRequestContext,
) -> bool {
    status.is_success()
        && route.evaluates_response_guardrails()
        && context
            .response_guardrails()
            .iter()
            .any(Guardrail::is_active)
}

fn build_downstream_response(status: StatusCode, headers: HeaderMap, body: Body) -> Response<Body> {
    let mut downstream = Response::new(body);
    *downstream.status_mut() = status;
    *downstream.headers_mut() = headers;
    downstream
}

fn reject_blocked_response(
    rejection: GuardrailRejection,
    findings: &[crate::guardrails::Finding],
    mut capture: ExecutionCapture,
) -> ForwardError {
    let error = crate::resolution::ResolutionError::GuardrailBlocked(rejection.clone());
    capture.record_guardrails(findings);
    capture.record_rejection(crate::http::resolution_rejection(&error));
    capture.finish(RelayOutcome::Eof);
    ForwardError::GuardrailBlocked(rejection)
}

fn reject_busy_response(mut capture: ExecutionCapture) -> ForwardError {
    capture.record_rejection(crate::http::resolution_rejection(
        &crate::resolution::ResolutionError::Busy,
    ));
    capture.finish(RelayOutcome::Eof);
    ForwardError::Busy
}

#[derive(Clone)]
pub(super) struct DestinationClients {
    client: ClientWithMiddleware,
    custom_base_url_client: ClientWithMiddleware,
    policy: Arc<OutboundPolicy>,
    origin_override: Option<String>,
}

impl DestinationClients {
    pub(super) fn resolve(
        &self,
        route: Route,
        connection: &ProviderConnection,
    ) -> Result<(&ClientWithMiddleware, reqwest::Url), ProviderError> {
        let base = self
            .origin_override
            .as_deref()
            .unwrap_or_else(|| connection.base_url())
            .trim_end_matches('/');
        let mut raw = String::with_capacity(base.len() + route.path().len());
        raw.push_str(base);
        raw.push_str(route.path());
        let url = reqwest::Url::parse(&raw).map_err(|_| ProviderError::Configuration)?;
        if connection.has_custom_base_url() {
            // Literal IP hosts never reach the DNS resolver, so the policy also runs here.
            if let Err(error) = self.policy.check_url(&url) {
                tracing::warn!(%error, "blocked provider destination");
                return Err(ProviderError::Configuration);
            }
            Ok((&self.custom_base_url_client, url))
        } else {
            if let Err(error) = self.policy.check_allowed_host(&url) {
                tracing::warn!(%error, "blocked provider destination");
                return Err(ProviderError::Configuration);
            }
            Ok((&self.client, url))
        }
    }
}

pub(super) fn apply_connection_auth(
    headers: &mut HeaderMap,
    url: &reqwest::Url,
    body_parts: &[impl AsRef<[u8]>],
    connection: &ProviderConnection,
) -> Result<(), ProviderError> {
    match connection.credential() {
        ProviderCredential::Bearer(token) => {
            let mut value = HeaderValue::from_str(&format!("Bearer {token}"))
                .map_err(|_| ProviderError::Configuration)?;
            value.set_sensitive(true);
            headers.insert(header::AUTHORIZATION, value);
        }
        ProviderCredential::XApiKey(key) => {
            let mut value = HeaderValue::from_str(key).map_err(|_| ProviderError::Configuration)?;
            value.set_sensitive(true);
            headers.insert(HeaderName::from_static("x-api-key"), value);
        }
        ProviderCredential::AwsSigV4(credentials) => {
            crate::aws_sigv4::sign_post_parts(url, headers, body_parts, credentials)
                .map_err(|_| ProviderError::Configuration)?;
        }
    }
    Ok(())
}

pub(super) struct InFlight {
    pub(super) permit: RequestPermit,
    pub(super) context: ResolvedRequestContext,
    pub(super) reservation: Option<BodyReservation>,
    pub(super) capture: ExecutionCapture,
    pub(super) api_format: ApiFormat,
    pub(super) stall_timeout: Duration,
}

impl InFlight {
    fn into_run(mut self, response: &reqwest::Response) -> ResponseGuardrailRun {
        let status = response.status();
        self.capture
            .record_response(status.as_u16(), response.headers());
        ResponseGuardrailRun {
            status,
            headers: transport::response_headers(response.headers(), self.api_format),
            execution: self,
        }
    }

    /// The caller hung up before the response arrived. The provider still bills
    /// it, so the response is read to its end to record its usage and spend.
    async fn finish_without_caller(mut self, response: reqwest::Response) {
        self.capture.record_client_disconnect();
        // Response guardrails never ran on this output, so it is not recorded.
        if self
            .context
            .response_guardrails()
            .iter()
            .any(Guardrail::is_active)
        {
            self.capture.suppress_output();
        }
        let body = self.into_run(&response).relay_passthrough(response);
        let mut body = body.into_body().into_data_stream();
        while futures_util::StreamExt::next(&mut body).await.is_some() {}
    }
}

type Sent<T, E> = Result<(reqwest::Response, InFlight, T), E>;

pub(super) async fn spawn_detached<T, E, F, MakeFuture, OnJoinError>(
    make_future: MakeFuture,
    on_join_error: OnJoinError,
) -> Sent<T, E>
where
    T: Send + 'static,
    E: Send + 'static,
    F: Future<Output = Sent<T, E>> + Send + 'static,
    MakeFuture: FnOnce(Arc<AtomicBool>) -> F,
    OnJoinError: FnOnce() -> E,
{
    let disconnected = Arc::new(AtomicBool::new(false));
    let future = make_future(Arc::clone(&disconnected));
    let (sender, receiver) = tokio::sync::oneshot::channel();
    tokio::spawn(
        async move {
            let sent = future.await;
            if let Err(Ok((response, execution, _))) = sender.send(sent) {
                execution.finish_without_caller(response).await;
            }
        }
        .instrument(tracing::Span::current()),
    );
    let mut handoff = Handoff {
        receiver,
        disconnected,
    };
    // The task only ends without answering if it panicked.
    (&mut handoff.receiver)
        .await
        .unwrap_or_else(|_| Err(on_join_error()))
}

/// The caller's end of a detached execution. Marks the caller disconnected so
/// multi-attempt loops do not start fresh fallback calls, while still finishing
/// any response already received just before hang-up.
struct Handoff<T, E> {
    receiver: tokio::sync::oneshot::Receiver<Sent<T, E>>,
    disconnected: Arc<AtomicBool>,
}

impl<T, E> Drop for Handoff<T, E> {
    fn drop(&mut self) {
        self.disconnected.store(true, Ordering::Release);
        self.receiver.close();
        if let Ok(Ok((response, execution, _))) = self.receiver.try_recv()
            && let Ok(runtime) = tokio::runtime::Handle::try_current()
        {
            runtime.spawn(
                execution
                    .finish_without_caller(response)
                    .instrument(tracing::Span::current()),
            );
        }
    }
}

struct ResponseGuardrailRun {
    status: StatusCode,
    headers: HeaderMap,
    execution: InFlight,
}

impl ResponseGuardrailRun {
    fn relay_passthrough(self, response: reqwest::Response) -> Response<Body> {
        self.relay_stream(Vec::new(), response, None)
    }

    fn relay_stream(
        self,
        prefix: Vec<Bytes>,
        response: reqwest::Response,
        reservation: Option<MemoryReservation>,
    ) -> Response<Body> {
        let provider = self.execution.api_format.provider().as_str();
        let deadline = self.execution.permit.deadline;
        let owner = (
            self.execution.permit,
            self.execution.context,
            self.execution.reservation,
            reservation,
        );
        let body = transport::relay_with_prefix(
            prefix,
            response,
            provider,
            deadline,
            self.execution.stall_timeout,
            owner,
            self.execution.capture,
        );
        build_downstream_response(self.status, self.headers, body)
    }

    async fn execute(
        self,
        response: reqwest::Response,
        guardrails: &Guardrails,
        incoming_headers: &HeaderMap,
    ) -> Result<Response<Body>, ForwardError> {
        let format = ResponseFormat::from_headers(response.headers());
        let max_bytes = match format {
            Some(ResponseFormat::Sse) => MAX_SSE_RESPONSE_GUARDRAIL_BYTES,
            Some(ResponseFormat::Json) | None => MAX_JSON_RESPONSE_GUARDRAIL_BYTES,
        };
        let params = GuardedStreamParams {
            format,
            max_bytes,
            response_guardrails: self.execution.context.response_guardrails(),
            memory_budget: guardrails.memory_budget(),
            deadline: self.execution.permit.deadline,
            stall_timeout: self.execution.stall_timeout,
        };
        let api_format = self.execution.api_format;
        let context = &self.execution.context;
        let outcome = buffer_and_check_response(response, params, |format, raw_bytes| {
            guardrails.check_response(api_format, format, context, raw_bytes, incoming_headers)
        })
        .await;
        self.finish_outcome(outcome)
    }

    fn finish_outcome(
        mut self,
        outcome: GuardedStreamOutcome,
    ) -> Result<Response<Body>, ForwardError> {
        let provider = self.execution.api_format.provider().as_str();
        match outcome {
            GuardedStreamOutcome::Allowed {
                chunks,
                findings,
                body_reservation,
                guardrail_reservations,
            } => {
                if body_reservation.is_none() {
                    self.headers.remove(header::CONTENT_LENGTH);
                }
                for chunk in &chunks {
                    self.execution.capture.push_bytes(chunk);
                }
                self.execution.capture.end_body();
                self.execution.capture.record_guardrails(&findings);
                Ok(build_downstream_response(
                    self.status,
                    self.headers,
                    transport::relay_buffered_observed(
                        chunks,
                        provider,
                        self.execution.permit.deadline,
                        self.execution.stall_timeout,
                        (
                            self.execution.permit,
                            self.execution.context,
                            self.execution.reservation,
                            body_reservation,
                            guardrail_reservations,
                        ),
                        self.execution.capture,
                    ),
                ))
            }
            GuardedStreamOutcome::Passthrough {
                prefix,
                response,
                reservation,
                findings,
            } => {
                self.execution.capture.record_guardrails(&findings);
                Ok(self.relay_stream(prefix, response, reservation))
            }
            GuardedStreamOutcome::Failed {
                cause,
                findings,
                partial,
            } => {
                capture_usage_without_output(&mut self.execution.capture, &partial);
                match cause {
                    GuardedStreamFailure::Rejected(rejection) => Err(reject_blocked_response(
                        rejection,
                        &findings,
                        self.execution.capture,
                    )),
                    GuardedStreamFailure::Busy => Err(reject_busy_response(self.execution.capture)),
                    GuardedStreamFailure::UpstreamError(error) => {
                        if !findings.is_empty() {
                            self.execution.capture.record_guardrails(&findings);
                        }
                        self.execution
                            .capture
                            .finish(if matches!(error, ProviderError::Timeout) {
                                RelayOutcome::Timeout
                            } else {
                                RelayOutcome::TransportError
                            });
                        Err(error.into())
                    }
                }
            }
        }
    }
}

fn capture_usage_without_output(capture: &mut ExecutionCapture, chunks: &[Bytes]) {
    for chunk in chunks {
        capture.push_bytes(chunk);
    }
    capture.end_body();
    capture.suppress_output();
}

pub(crate) struct GuardedStreamParams<'a> {
    pub(crate) format: Option<ResponseFormat>,
    pub(crate) max_bytes: usize,
    pub(crate) response_guardrails: &'a [Guardrail],
    pub(crate) memory_budget: &'a Arc<tokio::sync::Semaphore>,
    pub(crate) deadline: Instant,
    pub(crate) stall_timeout: Duration,
}

pub(crate) enum GuardedStreamFailure {
    Rejected(GuardrailRejection),
    Busy,
    UpstreamError(ProviderError),
}

pub(crate) enum GuardedStreamOutcome {
    Allowed {
        chunks: Vec<Bytes>,
        findings: Vec<crate::guardrails::Finding>,
        body_reservation: Option<MemoryReservation>,
        guardrail_reservations: Vec<MemoryReservation>,
    },
    Passthrough {
        prefix: Vec<Bytes>,
        response: reqwest::Response,
        reservation: Option<MemoryReservation>,
        findings: Vec<crate::guardrails::Finding>,
    },
    Failed {
        cause: GuardedStreamFailure,
        findings: Vec<crate::guardrails::Finding>,
        partial: Vec<Bytes>,
    },
}

fn fail_closed_stream(
    guardrails: &[Guardrail],
    prefix: Vec<Bytes>,
    response: reqwest::Response,
    reservation: Option<MemoryReservation>,
    reason: BlockReason,
) -> GuardedStreamOutcome {
    let outcome = crate::guardrails::fail_closed_response_outcome(guardrails, reason);
    if let Some(rejection) = outcome.rejection() {
        GuardedStreamOutcome::Failed {
            cause: GuardedStreamFailure::Rejected(rejection),
            findings: outcome.into_findings(),
            partial: prefix,
        }
    } else {
        GuardedStreamOutcome::Passthrough {
            prefix,
            response,
            reservation,
            findings: outcome.into_findings(),
        }
    }
}

/// Buffers a streaming response up to `params.max_bytes`, runs `evaluate`
/// within `params.deadline`, applies fail-closed response guardrails when the
/// body is unreadable or oversized, and releases the read buffer reservation
/// immediately if a guardrail rewrites the response.
pub(crate) async fn buffer_and_check_response<F, Fut>(
    response: reqwest::Response,
    params: GuardedStreamParams<'_>,
    evaluate: F,
) -> GuardedStreamOutcome
where
    F: FnOnce(ResponseFormat, Vec<Bytes>) -> Fut,
    Fut: Future<Output = Result<crate::guardrails::Outcome, crate::resolution::ResolutionError>>,
{
    let fail = |cause, findings, partial| GuardedStreamOutcome::Failed {
        cause,
        findings,
        partial,
    };

    let Some(format) = params.format else {
        return fail_closed_stream(
            params.response_guardrails,
            Vec::new(),
            response,
            None,
            BlockReason::Unreadable,
        );
    };

    let (raw_bytes, buf_reservation) = match read_bounded_response(
        response,
        params.max_bytes,
        params.memory_budget,
        params.deadline,
        params.stall_timeout,
    )
    .await
    {
        BufferedResponse::Complete(bytes, reservation) => (bytes, reservation),
        BufferedResponse::TooLarge {
            prefix,
            response,
            reservation,
        } => {
            return fail_closed_stream(
                params.response_guardrails,
                prefix,
                response,
                reservation,
                BlockReason::InputTooLarge,
            );
        }
        BufferedResponse::Busy(partial) => {
            return fail(GuardedStreamFailure::Busy, Vec::new(), partial);
        }
        BufferedResponse::UpstreamError(error, partial) => {
            return fail(
                GuardedStreamFailure::UpstreamError(error),
                Vec::new(),
                partial,
            );
        }
    };

    let outcome =
        match tokio::time::timeout_at(params.deadline, evaluate(format, raw_bytes.clone())).await {
            Ok(Ok(outcome)) => outcome,
            Err(_) => {
                return fail(
                    GuardedStreamFailure::UpstreamError(ProviderError::Timeout),
                    Vec::new(),
                    raw_bytes,
                );
            }
            Ok(Err(crate::resolution::ResolutionError::Busy)) => {
                return fail(GuardedStreamFailure::Busy, Vec::new(), raw_bytes);
            }
            Ok(Err(_)) => crate::guardrails::fail_closed_response_outcome(
                params.response_guardrails,
                BlockReason::Unreadable,
            ),
        };

    if let Some(rejection) = outcome.rejection() {
        return fail(
            GuardedStreamFailure::Rejected(rejection),
            outcome.into_findings(),
            raw_bytes,
        );
    }

    if Instant::now() >= params.deadline {
        return fail(
            GuardedStreamFailure::UpstreamError(ProviderError::Timeout),
            outcome.into_findings(),
            raw_bytes,
        );
    }

    let (findings, rewritten, guardrail_reservations) = outcome.into_response_parts();
    let (chunks, body_reservation) = match rewritten {
        Some(rewritten) => {
            drop(raw_bytes);
            drop(buf_reservation);
            (vec![rewritten], None)
        }
        None => (raw_bytes, Some(buf_reservation)),
    };

    GuardedStreamOutcome::Allowed {
        chunks,
        findings,
        body_reservation,
        guardrail_reservations,
    }
}

enum BufferedResponse {
    Complete(Vec<Bytes>, MemoryReservation),
    TooLarge {
        prefix: Vec<Bytes>,
        response: reqwest::Response,
        reservation: Option<MemoryReservation>,
    },
    Busy(Vec<Bytes>),
    UpstreamError(ProviderError, Vec<Bytes>),
}

/// Whether the gateway itself, not the provider, ended the body for lack of capacity.
fn is_gateway_busy(error: &reqwest::Error) -> bool {
    std::iter::successors(std::error::Error::source(error), |error| error.source()).any(|error| {
        matches!(
            error.downcast_ref(),
            Some(crate::resolution::ResolutionError::Busy)
        )
    })
}

/// Largest buffer one buffered response body is copied into; a body grows by
/// whole segments, so it is never copied again or over-allocated by more than one.
const RESPONSE_SEGMENT_BYTES: usize = 64 * 1024;

/// Buffers a provider response body up to `max_bytes`, copying it into segments
/// the gateway owns so hyper can reuse its read buffer, reserving their capacity
/// from the shared memory budget and honoring both the execution deadline and
/// per-chunk stall timeout.
async fn read_bounded_response(
    mut response: reqwest::Response,
    max_bytes: usize,
    budget: &Arc<tokio::sync::Semaphore>,
    deadline: Instant,
    stall_timeout: Duration,
) -> BufferedResponse {
    let declared = response
        .content_length()
        .map(|length| usize::try_from(length).unwrap_or(usize::MAX));
    if declared.is_some_and(|declared| declared > max_bytes) {
        return BufferedResponse::TooLarge {
            prefix: Vec::new(),
            response,
            reservation: None,
        };
    }
    let Ok(mut reservation) = MemoryReservation::from_budget(budget, 0, "guardrails") else {
        return BufferedResponse::Busy(Vec::new());
    };
    let mut segments: Vec<Bytes> = Vec::new();
    let mut segment: Vec<u8> = Vec::new();
    let mut total = 0usize;
    let take = |mut segments: Vec<Bytes>, segment: Vec<u8>| {
        if !segment.is_empty() {
            segments.push(Bytes::from(segment));
        }
        segments
    };
    loop {
        let chunk_deadline = deadline.min(Instant::now() + stall_timeout);
        let next = match tokio::time::timeout_at(chunk_deadline, response.chunk()).await {
            Ok(Ok(next)) => next,
            Ok(Err(error)) if is_gateway_busy(&error) => {
                return BufferedResponse::Busy(take(segments, segment));
            }
            Ok(Err(error)) => {
                return BufferedResponse::UpstreamError(
                    transport::map_reqwest_error(&error),
                    take(segments, segment),
                );
            }
            Err(_) => {
                return BufferedResponse::UpstreamError(
                    ProviderError::Timeout,
                    take(segments, segment),
                );
            }
        };
        let Some(chunk) = next else {
            return BufferedResponse::Complete(take(segments, segment), reservation);
        };
        total = total.saturating_add(chunk.len());
        if total > max_bytes {
            let mut prefix = take(segments, segment);
            prefix.push(chunk);
            return BufferedResponse::TooLarge {
                prefix,
                response,
                reservation: Some(reservation),
            };
        }
        let mut rest = &chunk[..];
        while !rest.is_empty() {
            if segment.len() == RESPONSE_SEGMENT_BYTES {
                segments.push(Bytes::from(std::mem::take(&mut segment)));
            }
            let (now, later) =
                rest.split_at(rest.len().min(RESPONSE_SEGMENT_BYTES - segment.len()));
            if segment.len() + now.len() > segment.capacity() {
                let capacity = (segment.capacity() * 2)
                    .clamp(segment.len() + now.len(), RESPONSE_SEGMENT_BYTES)
                    .min(
                        declared
                            .unwrap_or(usize::MAX)
                            .max(segment.len() + now.len()),
                    );
                let held = segments.len() * RESPONSE_SEGMENT_BYTES
                    + capacity
                    + (segments.len() + 1) * size_of::<Bytes>();
                if reservation.try_reserve_body(held, "guardrails").is_err() {
                    let mut partial = take(segments, segment);
                    partial.push(chunk.slice(chunk.len() - rest.len()..));
                    return BufferedResponse::Busy(partial);
                }
                segment.reserve_exact(capacity - segment.len());
            }
            segment.extend_from_slice(now);
            rest = later;
        }
    }
}

/// Provider error statuses are relayed unchanged, so the handler's rejection log
/// and error classification never see them.
pub(crate) fn record_provider_status(observation: &RequestObservation, status: StatusCode) {
    if !(status.is_client_error() || status.is_server_error()) {
        return;
    }
    let reason = provider_status_reason(status.as_u16());
    observation.record_error(ErrorOrigin::Provider, reason);
    if status.is_server_error() {
        tracing::warn!(
            reason,
            status = status.as_u16(),
            "provider returned an error status"
        );
    } else {
        tracing::info!(
            reason,
            status = status.as_u16(),
            "provider returned an error status"
        );
    }
}

#[cfg(test)]
pub(crate) fn model_range(body: &[u8]) -> Result<Range<usize>, ProviderError> {
    #[derive(serde::Deserialize)]
    struct ModelMember<'a> {
        #[serde(borrow)]
        model: &'a serde_json::value::RawValue,
    }

    let request = serde_json::from_slice::<ModelMember<'_>>(body)
        .map_err(|_| ProviderError::Configuration)?;
    let model = request.model.get();
    let start = model
        .as_ptr()
        .addr()
        .checked_sub(body.as_ptr().addr())
        .ok_or(ProviderError::Configuration)?;
    let end = start
        .checked_add(model.len())
        .filter(|end| *end <= body.len())
        .ok_or(ProviderError::Configuration)?;
    Ok(start..end)
}

const PROVIDER_TCP_KEEPALIVE_IDLE: Duration = Duration::from_secs(30);
const PROVIDER_TCP_KEEPALIVE_INTERVAL: Duration = Duration::from_secs(15);
// Linux rejects `TCP_KEEPCNT` outside `1..=MAX_TCP_KEEPCNT` (127).
const MAX_TCP_KEEPALIVE_RETRIES: u32 = 127;

fn provider_client_builder(max_execution_time: Duration) -> reqwest::ClientBuilder {
    let builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .no_proxy()
        .no_gzip()
        .no_brotli()
        .no_deflate()
        .no_zstd()
        // No client read timeout: it would also cut a non-streaming call while the
        // provider generates before sending headers. The relay bounds stalls instead.
        // Match TCP keepalive and `TCP_USER_TIMEOUT` to `max_execution_time` (the
        // longest wait the relay allows for non-streaming headers) so reqwest's 30 s
        // default does not abort a silent upstream connection early.
        .connect_timeout(Duration::from_secs(5))
        .tcp_keepalive(PROVIDER_TCP_KEEPALIVE_IDLE)
        .tcp_keepalive_interval(PROVIDER_TCP_KEEPALIVE_INTERVAL)
        .tcp_keepalive_retries(tcp_keepalive_retries(max_execution_time))
        .pool_max_idle_per_host(16)
        // reqwest's http2 feature is for Web-bound clients (resolver, telemetry); provider calls stay on HTTP/1.1.
        .http1_only();
    #[cfg(any(target_os = "android", target_os = "fuchsia", target_os = "linux"))]
    let builder = builder.tcp_user_timeout(max_execution_time);
    builder
}

fn tcp_keepalive_retries(timeout: Duration) -> u32 {
    let probe_window = timeout
        .saturating_sub(PROVIDER_TCP_KEEPALIVE_IDLE)
        .as_secs();
    let retries = probe_window.div_ceil(PROVIDER_TCP_KEEPALIVE_INTERVAL.as_secs());
    u32::try_from(retries)
        .unwrap_or(MAX_TCP_KEEPALIVE_RETRIES)
        .clamp(1, MAX_TCP_KEEPALIVE_RETRIES)
}

/// The connection's extra headers. Resolution already rejected malformed and
/// reserved extra headers, so none can replace the credential.
fn extra_connection_headers(
    connection: &ProviderConnection,
) -> Result<Vec<(HeaderName, HeaderValue)>, ProviderError> {
    connection
        .extra_headers()
        .map(|(name, value)| {
            let name = HeaderName::from_bytes(name.as_bytes())
                .map_err(|_| ProviderError::Configuration)?;
            let mut value =
                HeaderValue::from_str(value).map_err(|_| ProviderError::Configuration)?;
            value.set_sensitive(true);
            Ok((name, value))
        })
        .collect()
}

#[cfg(test)]
mod tests;
