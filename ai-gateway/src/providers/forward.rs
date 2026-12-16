//! Unified upstream request forwarding for both direct and virtual-model routes.
//!
//! Direct requests execute as a single `CandidateTarget::Direct` attempt;
//! virtual-model requests iterate through the ordered fallback plan built from
//! `routing_plan`. Both share zero-copy `(prefix, model, suffix)` body slicing,
//! per-attempt `SigV4` signing, detached billing on caller disconnect, and
//! unified response guardrail/relay handling.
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
    http::{HeaderMap, HeaderName, HeaderValue, Response, header},
};
use reqwest_middleware::ClientWithMiddleware;
use reqwest_tracing::DisableOtelPropagation;
use secrecy::ExposeSecret;
use serde::Deserialize;
use serde_json::{Map, Value};
use tokio::time::Instant;

use super::{
    DestinationClients, ForwardError, ForwardRequest, InFlight, ProviderError, ProviderTransport,
    RequestBody, Route, StreamOptions, apply_connection_auth, chat_completions,
    extra_connection_headers, finish_forward_response, request_params, routing_policy,
    spawn_detached,
};
use crate::{
    capture::{self, RelayOutcome},
    correlation::{GenerationIds, RequestCorrelation, UpstreamTarget},
    cpu::{CpuClass, CpuJob},
    observability::{RequestObservation, Wait},
    resolution::{
        ModelPricing, ProviderConnection, ResolutionError, ResolvedRequestContext,
        TargetRequestConfig,
    },
    transport,
};

/// Same per-member parse budget `capture` uses so adversarial JSON in
/// `client_metadata` cannot allocate unbounded `Value` trees outside admission.
const MAX_CLIENT_METADATA_BYTES: usize = 64 * 1024;
/// Base backoff for the first same-target retry (`250ms`, `500ms`, `1000ms`).
const RETRY_BASE_DELAY_MS: u64 = 250;
/// Short cap for both exponential backoff and `Retry-After` waits so retries do
/// not stall failover indefinitely.
const MAX_RETRY_DELAY_MS: u64 = 5_000;

#[derive(Clone, Copy)]
enum CandidateTarget {
    Direct,
    Routed {
        step_index: usize,
        target_index: usize,
    },
}

struct AttemptMeta {
    upstream: Option<UpstreamTarget>,
    generation_ids: Option<GenerationIds>,
}

type SendResult =
    Result<(reqwest::Response, InFlight, AttemptMeta), (ForwardError, Box<AttemptMeta>)>;

/// Zero-copy `(prefix, suffix, base)` views over the prepared caller body so
/// targets without parameter edits stream `[prefix, model, suffix]` directly and
/// targets with edits borrow top-level slices from `base`.
pub(super) struct PreparedBody {
    pub(super) prefix: Bytes,
    pub(super) suffix: Bytes,
    base: Bytes,
}

pub(super) async fn forward(
    transport: &ProviderTransport,
    input: ForwardRequest<'_>,
    correlation: &mut RequestCorrelation,
) -> Result<Response<Body>, ForwardError> {
    let ForwardRequest {
        mut permit,
        context,
        headers,
        request,
        route,
        guardrails,
    } = input;
    let RequestBody {
        bytes: body,
        model_range,
        stream_options,
        streaming,
        reservation,
        parse_growth,
    } = request;
    let api_format = route.api_format();
    // For single-target direct calls, validate destination and extra headers once
    // before recording a generation and reuse the resolved values on send.
    let pre_resolved_direct = pre_resolve_direct(transport, route, &context)?;
    let redactions = std::mem::take(&mut permit.redactions);
    let (mut capture, reservation) = transport
        .start_capture(
            route,
            &context,
            headers,
            &body,
            &redactions,
            reservation,
            permit.charges_spend(),
            streaming,
            correlation,
        )
        .await?;
    let candidates = prepare_candidates(
        transport,
        &context,
        route,
        headers,
        &body,
        &capture,
        correlation.id(),
    )
    .await;
    // Capture the caller's body shape, then slice around `model` once for upstream delivery.
    let body = split_upstream_body(
        route,
        body,
        model_range,
        streaming,
        &stream_options,
        redactions,
    )?;
    capture.charge_on_finish(permit.spend_limits.take(), parse_growth);
    capture.record_guardrails(&permit.guardrails);

    let attempts = ForwardAttempts {
        destinations: transport.destinations.clone(),
        cpu: transport.cpu().clone(),
        route,
        base_headers: transport::request_headers(headers, api_format),
        next_hop: crate::http::next_gateway_hop_header(headers, &transport.hop_token),
        body,
        streaming,
        pre_resolved_direct,
    };
    let started = Instant::now();
    let observation = correlation.observation().clone();
    let execution = InFlight {
        permit,
        context,
        reservation,
        capture,
        api_format,
        stall_timeout: transport.stall_timeout(),
    };
    let (response, execution) = dispatch_attempts(
        execution,
        attempts,
        candidates,
        &observation,
        started,
        correlation,
    )
    .await?;
    finish_forward_response(
        response,
        execution,
        api_format,
        route,
        headers,
        guardrails,
        &observation,
    )
    .await
}

fn pre_resolve_direct(
    transport: &ProviderTransport,
    route: Route,
    context: &ResolvedRequestContext,
) -> Result<Option<PreparedDestination>, ProviderError> {
    if context.routing_plan().is_some() {
        return Ok(None);
    }
    let (client, url) = transport
        .destinations
        .resolve(route, context.connection())?;
    let extra_headers = extra_connection_headers(context.connection())?;
    Ok(Some(PreparedDestination {
        client: client.clone(),
        url,
        extra_headers,
    }))
}

async fn dispatch_attempts(
    execution: InFlight,
    attempts: ForwardAttempts,
    candidates: CandidatePlan,
    observation: &RequestObservation,
    started: Instant,
    correlation: &mut RequestCorrelation,
) -> Result<(reqwest::Response, InFlight), ForwardError> {
    let sent = if !attempts.is_non_streamed_generation() || !execution.capture.records_on_finish() {
        AttemptRunner::new(execution, attempts, None)
            .run(candidates, observation, started)
            .await
    } else {
        send_attempts_detached(
            execution,
            attempts,
            candidates,
            observation.clone(),
            started,
        )
        .await
    };
    match sent {
        Ok((response, execution, meta)) => {
            record_attempt_meta(meta, correlation);
            Ok((response, execution))
        }
        Err((error, meta)) => {
            record_attempt_meta(*meta, correlation);
            Err(error)
        }
    }
}

/// Pre-filtered ordered candidates for a request (1 for direct, up to 5 steps
/// for virtual models). Policy-violating targets are excluded before weighted
/// selection so compliant siblings serve restricted keys and `is_last_candidate`
/// is exact even when a later fallback step is filtered out.
struct CandidatePlan {
    targets: Vec<CandidateTarget>,
    last_policy_error: Option<ResolutionError>,
}

async fn prepare_candidates(
    transport: &ProviderTransport,
    context: &ResolvedRequestContext,
    route: Route,
    headers: &HeaderMap,
    body: &Bytes,
    capture: &capture::ExecutionCapture,
    correlation_id: &str,
) -> CandidatePlan {
    let Some(plan) = context.routing_plan() else {
        return CandidatePlan {
            targets: vec![CandidateTarget::Direct],
            last_policy_error: None,
        };
    };
    let routing_key = if plan.has_weighted_step() {
        resolve_routing_key(
            transport,
            context,
            route,
            headers,
            body,
            capture,
            correlation_id,
        )
        .await
    } else {
        String::new()
    };

    let limits = context.request_limits();
    let mut targets = Vec::with_capacity(plan.step_count());
    let mut last_policy_error = None;
    for step_index in 0..plan.step_count() {
        let Some((strategy, mut weights)) = plan.step_strategy_and_weights(step_index) else {
            continue;
        };
        for (target_index, weight) in weights.iter_mut().enumerate() {
            let request_config = plan
                .target(step_index, target_index)
                .and_then(|target| target.request_config.as_ref());
            if let Err(error) = check_target_policy_limits(route, limits, request_config) {
                last_policy_error = Some(error);
                *weight = 0;
            }
        }
        if let Some(target_index) = routing_policy::pick_step_target_from_weights(
            plan,
            step_index,
            &routing_key,
            strategy,
            &weights,
        ) {
            targets.push(CandidateTarget::Routed {
                step_index,
                target_index,
            });
        }
    }

    CandidatePlan {
        targets,
        last_policy_error,
    }
}

async fn resolve_routing_key(
    transport: &ProviderTransport,
    context: &ResolvedRequestContext,
    route: Route,
    headers: &HeaderMap,
    body: &Bytes,
    capture: &capture::ExecutionCapture,
    correlation_id: &str,
) -> String {
    if let Some(session_id) = capture.session_id() {
        return session_id.to_owned();
    }
    if capture.body_was_parsed() {
        // Capture already parsed the body and ran session extraction via delivery;
        // if delivery was inactive (e.g. IngestionMode::None), check headers/captured metadata once.
        return routing_policy::routing_key(headers, capture.client_metadata(), correlation_id);
    }
    if let Some(session_id) = crate::telemetry::session_id_from_request(headers, None) {
        return session_id;
    }
    if matches!(route, Route::OpenAiResponses) {
        // Capture skipped body parsing (e.g. IngestionMode::None or >5 MiB) and
        // headers carried no session ID; inspect Codex's `client_metadata` once.
        let body_for_parse = body.clone();
        let extracted = transport
            .cpu()
            .run(
                CpuJob::ParseRequest,
                CpuClass::for_context(context),
                body.len(),
                move || extract_client_metadata(&body_for_parse),
            )
            .await
            .flatten();
        return routing_policy::routing_key(headers, extracted.as_ref(), correlation_id);
    }
    correlation_id.to_owned()
}

fn resolve_candidate(
    context: &ResolvedRequestContext,
    candidate: CandidateTarget,
) -> Option<(
    &ProviderConnection,
    Option<&ModelPricing>,
    Option<&TargetRequestConfig>,
)> {
    match candidate {
        CandidateTarget::Direct => Some((context.connection(), context.pricing(), None)),
        CandidateTarget::Routed {
            step_index,
            target_index,
        } => context
            .routing_target(step_index, target_index)
            .map(|target| {
                (
                    &target.connection,
                    target.pricing.as_ref(),
                    target.request_config.as_ref(),
                )
            }),
    }
}

fn record_attempt_meta(meta: AttemptMeta, correlation: &mut RequestCorrelation) {
    if let Some(upstream) = meta.upstream {
        correlation.record_upstream(upstream);
    }
    if let Some(ids) = meta.generation_ids {
        correlation.record_generation(ids);
    }
}

/// Extracts top-level `client_metadata` when capture omitted body parsing
/// so Codex sessions remain pinned in `IngestionMode::None` and for large bodies.
/// Borrows the raw JSON slice first and refuses to build a `Value` tree when
/// `client_metadata` exceeds [`MAX_CLIENT_METADATA_BYTES`].
fn extract_client_metadata(body: &[u8]) -> Option<Map<String, Value>> {
    #[derive(Deserialize)]
    struct ClientMetadataOnly<'a> {
        #[serde(borrow)]
        client_metadata: Option<&'a serde_json::value::RawValue>,
    }
    let raw = serde_json::from_slice::<ClientMetadataOnly<'_>>(body)
        .ok()?
        .client_metadata?;
    if raw.get().len() > MAX_CLIENT_METADATA_BYTES {
        return None;
    }
    serde_json::from_str::<Map<String, Value>>(raw.get()).ok()
}

struct PreparedDestination {
    client: ClientWithMiddleware,
    url: reqwest::Url,
    extra_headers: Vec<(HeaderName, HeaderValue)>,
}

struct ForwardAttempts {
    destinations: DestinationClients,
    cpu: crate::cpu::CpuWork,
    route: Route,
    base_headers: HeaderMap,
    next_hop: HeaderValue,
    body: PreparedBody,
    streaming: bool,
    pre_resolved_direct: Option<PreparedDestination>,
}

impl ForwardAttempts {
    fn is_non_streamed_generation(&self) -> bool {
        !self.streaming && self.route.captures_generation()
    }

    /// Computes zero-copy chunked parameter edits once per candidate on the CPU
    /// pool when `request_config` has parameter edits, so large bodies stay off
    /// async workers, untouched members (`messages`, `input`) stay zero-copy
    /// (~1x memory), and same-target retries reuse the result.
    async fn prepare_edited_body(
        &self,
        context: &ResolvedRequestContext,
        connection: &ProviderConnection,
        request_config: Option<&TargetRequestConfig>,
    ) -> Result<Option<request_params::EditedBody>, ProviderError> {
        if !self.route.supports_param_edits() {
            return Ok(None);
        }
        let Some(config) = request_config.filter(|config| config.has_param_edits()) else {
            return Ok(None);
        };
        let base_body = self.body.base.clone();
        let body_len = base_body.len();
        let provider_model = connection.provider_model().to_owned();
        let edits = request_params::ParamEdits::from_config(config);
        let edited = self
            .cpu
            .run(
                CpuJob::ParseRequest,
                CpuClass::for_context(context),
                body_len,
                move || request_params::apply_param_edits(&base_body, &provider_model, &edits),
            )
            .await
            .ok_or(ProviderError::Configuration)??;
        Ok(Some(edited))
    }

    fn build_request(
        &mut self,
        connection: &ProviderConnection,
        request_config: Option<&TargetRequestConfig>,
        edited_body: Option<&request_params::EditedBody>,
        consume_base_headers: bool,
    ) -> Result<reqwest_middleware::RequestBuilder, ProviderError> {
        let (client, url, extra_headers) = if let Some(prepared) = self.pre_resolved_direct.take() {
            (prepared.client, prepared.url, prepared.extra_headers)
        } else {
            let (client, url) = self.destinations.resolve(self.route, connection)?;
            let extra_headers = extra_connection_headers(connection)?;
            (client.clone(), url, extra_headers)
        };

        let mut upstream_headers = if consume_base_headers {
            std::mem::take(&mut self.base_headers)
        } else {
            self.base_headers.clone()
        };
        for (name, value) in extra_headers {
            upstream_headers.insert(name, value);
        }
        if let Some(header_config) = request_config.and_then(|config| config.headers.as_ref()) {
            apply_target_header_overrides(&mut upstream_headers, header_config)?;
        }
        upstream_headers.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("identity"),
        );
        if connection.has_custom_base_url() {
            upstream_headers.insert(
                HeaderName::from_static(crate::http::GATEWAY_HOP_HEADER),
                self.next_hop.clone(),
            );
        }

        if let Some(mutated) = edited_body {
            return build_chunked_post(
                &client,
                url,
                upstream_headers,
                connection,
                mutated.chunks.clone(),
                mutated.content_length,
            );
        }

        let model_bytes = Bytes::from(
            serde_json::to_vec(connection.provider_model())
                .map_err(|_| ProviderError::Configuration)?,
        );
        let content_length = self
            .body
            .prefix
            .len()
            .checked_add(model_bytes.len())
            .and_then(|len| len.checked_add(self.body.suffix.len()))
            .ok_or(ProviderError::Configuration)?;
        build_chunked_post(
            &client,
            url,
            upstream_headers,
            connection,
            [
                self.body.prefix.clone(),
                model_bytes,
                self.body.suffix.clone(),
            ],
            content_length,
        )
    }
}

fn build_chunked_post<C>(
    client: &ClientWithMiddleware,
    url: reqwest::Url,
    mut headers: HeaderMap,
    connection: &ProviderConnection,
    chunks: C,
    content_length: usize,
) -> Result<reqwest_middleware::RequestBuilder, ProviderError>
where
    C: AsRef<[Bytes]> + IntoIterator<Item = Bytes>,
    C::IntoIter: Send + 'static,
{
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(content_length));
    apply_connection_auth(&mut headers, &url, chunks.as_ref(), connection)?;
    let stream = futures_util::stream::iter(chunks.into_iter().map(Ok::<Bytes, std::io::Error>));
    Ok(client
        .post(url)
        .with_extension(DisableOtelPropagation)
        .headers(headers)
        .body(reqwest::Body::wrap_stream(stream)))
}

fn apply_target_header_overrides(
    headers: &mut HeaderMap,
    config: &crate::resolution::TargetHeaderConfig,
) -> Result<(), ProviderError> {
    for name in &config.remove {
        let parsed =
            HeaderName::from_bytes(name.as_bytes()).map_err(|_| ProviderError::Configuration)?;
        headers.remove(&parsed);
    }
    for (name, value) in &config.set {
        let parsed_name =
            HeaderName::from_bytes(name.as_bytes()).map_err(|_| ProviderError::Configuration)?;
        let mut parsed_value = HeaderValue::from_str(value.expose_secret())
            .map_err(|_| ProviderError::Configuration)?;
        parsed_value.set_sensitive(true);
        headers.insert(parsed_name, parsed_value);
    }
    Ok(())
}

#[derive(Clone, Copy)]
struct AttemptStep {
    attempt_index: usize,
    retry_index: usize,
    has_next_retry: bool,
    is_last_candidate: bool,
}

enum AttemptOutcome {
    Done(reqwest::Response),
    RetrySameTarget {
        delay: Duration,
    },
    NextCandidate,
    Fatal {
        error: ProviderError,
        outcome: Option<RelayOutcome>,
    },
}

struct AttemptRunner {
    execution: InFlight,
    attempts: ForwardAttempts,
    disconnected: Option<Arc<AtomicBool>>,
    last_prepare_error: Option<ProviderError>,
    last_upstream: Option<UpstreamTarget>,
}

impl AttemptRunner {
    fn new(
        execution: InFlight,
        attempts: ForwardAttempts,
        disconnected: Option<Arc<AtomicBool>>,
    ) -> Self {
        Self {
            execution,
            attempts,
            disconnected,
            last_prepare_error: None,
            last_upstream: None,
        }
    }

    fn current_meta(&self) -> AttemptMeta {
        AttemptMeta {
            upstream: self.last_upstream.clone(),
            generation_ids: self.execution.capture.generation_ids(),
        }
    }

    fn is_disconnected(&self) -> bool {
        self.disconnected
            .as_ref()
            .is_some_and(|flag| flag.load(Ordering::Acquire))
    }

    /// Computes the per-attempt headers deadline: streams and non-generation
    /// routes stall after `stall_timeout`, non-streamed generations use
    /// `permit.deadline`, and `timeout_ms` can only tighten that ceiling.
    fn headers_deadline(
        &self,
        request_config: Option<&TargetRequestConfig>,
        attempt_started: Instant,
    ) -> Instant {
        let default_deadline = if self.attempts.is_non_streamed_generation() {
            self.execution.permit.deadline
        } else {
            self.execution
                .permit
                .deadline
                .min(attempt_started + self.execution.stall_timeout)
        };
        request_config
            .and_then(|config| config.timeout_ms)
            .map_or(default_deadline, |timeout_ms| {
                default_deadline.min(attempt_started + Duration::from_millis(timeout_ms))
            })
    }

    async fn run(
        mut self,
        candidates: CandidatePlan,
        observation: &RequestObservation,
        started: Instant,
    ) -> SendResult {
        let candidate_count = candidates.targets.len();
        let mut attempt_index = 0usize;

        for (candidate_index, candidate) in candidates.targets.into_iter().enumerate() {
            let is_last_candidate = candidate_index + 1 == candidate_count;
            let Some((connection, _, request_config)) =
                resolve_candidate(&self.execution.context, candidate)
            else {
                continue;
            };
            let max_retries = usize::from(request_config.and_then(|c| c.retries).unwrap_or(0));
            let edited_body = match self
                .attempts
                .prepare_edited_body(&self.execution.context, connection, request_config)
                .await
            {
                Ok(body) => body,
                Err(error) => {
                    self.last_prepare_error = Some(error);
                    continue;
                }
            };

            for retry_index in 0..=max_retries {
                let step = AttemptStep {
                    attempt_index,
                    retry_index,
                    has_next_retry: retry_index < max_retries,
                    is_last_candidate,
                };
                attempt_index += 1;

                // Never start a fresh retry/fallback call after the caller hung up;
                // an attempt already in flight still finishes via `Handoff` for spend billing.
                if step.attempt_index > 0 && self.is_disconnected() {
                    self.execution.capture.record_client_disconnect();
                    let meta = self.current_meta();
                    self.execution.capture.finish(RelayOutcome::Cancelled);
                    return Err((
                        ForwardError::Provider(ProviderError::Transport),
                        Box::new(meta),
                    ));
                }

                match self
                    .execute_single_attempt(candidate, edited_body.as_ref(), step)
                    .await
                {
                    AttemptOutcome::Done(response) => {
                        observation.record_wait(Wait::ProviderHeaders, started.elapsed());
                        let meta = self.current_meta();
                        return Ok((response, self.execution, meta));
                    }
                    AttemptOutcome::RetrySameTarget { delay } => {
                        if !delay.is_zero() {
                            tokio::time::sleep(delay).await;
                        }
                    }
                    AttemptOutcome::NextCandidate => break,
                    AttemptOutcome::Fatal { error, outcome } => {
                        observation.record_wait(Wait::ProviderHeaders, started.elapsed());
                        // Read `generation_ids` before `finish` consumes `delivery`
                        // so the final rotated `observation_id` is preserved.
                        let meta = self.current_meta();
                        if let Some(outcome) = outcome {
                            self.execution.capture.finish(outcome);
                        }
                        return Err((ForwardError::Provider(error), Box::new(meta)));
                    }
                }
            }
        }

        let meta = Box::new(self.current_meta());
        if let Some(error) = candidates.last_policy_error
            && self.last_prepare_error.is_none()
        {
            self.execution
                .capture
                .record_rejection(crate::http::resolution_rejection(&error));
            self.execution.capture.finish(RelayOutcome::Eof);
            return Err((ForwardError::PolicyLimit(error), meta));
        }
        Err((
            ForwardError::Provider(
                self.last_prepare_error
                    .unwrap_or(ProviderError::Configuration),
            ),
            meta,
        ))
    }

    async fn execute_single_attempt(
        &mut self,
        candidate: CandidateTarget,
        edited_body: Option<&request_params::EditedBody>,
        step: AttemptStep,
    ) -> AttemptOutcome {
        let Some((connection, pricing, request_config)) =
            resolve_candidate(&self.execution.context, candidate)
        else {
            return AttemptOutcome::NextCandidate;
        };
        let has_next_attempt = !step.is_last_candidate || step.has_next_retry;
        let upstream = match self.attempts.build_request(
            connection,
            request_config,
            edited_body,
            !has_next_attempt,
        ) {
            Ok(upstream) => upstream,
            Err(error) => {
                self.last_prepare_error = Some(error);
                return if step.is_last_candidate {
                    AttemptOutcome::Fatal {
                        error,
                        outcome: None,
                    }
                } else {
                    AttemptOutcome::NextCandidate
                };
            }
        };
        match candidate {
            CandidateTarget::Direct => {
                self.execution
                    .capture
                    .set_provider_model(connection.provider_model());
            }
            CandidateTarget::Routed { .. } => {
                self.execution
                    .capture
                    .begin_attempt(connection, step.attempt_index + 1);
                if step.retry_index == 0 {
                    self.execution
                        .capture
                        .update_spend_target(connection.provider(), pricing);
                    self.execution.capture.apply_target_params(
                        self.attempts
                            .route
                            .supports_param_edits()
                            .then_some(request_config)
                            .flatten(),
                    );
                }
            }
        }
        self.last_upstream = Some(UpstreamTarget::for_connection(
            connection,
            Some(connection.provider_model().to_owned()),
        ));

        let headers_deadline = self.headers_deadline(request_config, Instant::now());
        match send_one_attempt(upstream, headers_deadline).await {
            Ok(response) => self.handle_attempt_response(response, step),
            Err(error) => {
                let outcome = if matches!(error, ProviderError::Timeout) {
                    RelayOutcome::Timeout
                } else {
                    RelayOutcome::TransportError
                };
                // For non-streamed generations, `timeout_ms` caps the entire
                // generation and the provider bills timed-out calls; skip same-target
                // retries so a slow generation is not sent up to 4 times uncharged.
                let can_retry_same_target = step.has_next_retry
                    && !(matches!(error, ProviderError::Timeout)
                        && self.attempts.is_non_streamed_generation());
                if let Some(next) = self.next_after_failure(step, can_retry_same_target, None) {
                    self.execution
                        .capture
                        .emit_failed_attempt(outcome, None, None);
                    return next;
                }
                AttemptOutcome::Fatal {
                    error,
                    outcome: Some(outcome),
                }
            }
        }
    }

    fn handle_attempt_response(
        &mut self,
        response: reqwest::Response,
        step: AttemptStep,
    ) -> AttemptOutcome {
        if routing_policy::should_fallback_status(response.status()) {
            let can_retry_same_target = step.has_next_retry
                && routing_policy::should_retry_same_target_status(response.status());
            let retry_after_ms = can_retry_same_target
                .then(|| capture::retry_after_ms(response.headers()))
                .flatten();
            if let Some(next) = self.next_after_failure(step, can_retry_same_target, retry_after_ms)
            {
                self.execution.capture.emit_failed_attempt(
                    RelayOutcome::Eof,
                    Some(response.status().as_u16()),
                    Some(response.headers()),
                );
                return next;
            }
        }
        AttemptOutcome::Done(response)
    }

    /// Decides whether another retry or fallback step can actually run before
    /// dropping the current response or error. Returning `None` keeps the final
    /// upstream response (or finishes capture with the real transport/timeout
    /// error) instead of falling through to `ProviderError::Configuration`.
    fn next_after_failure(
        &self,
        step: AttemptStep,
        can_retry_same_target: bool,
        retry_after_ms: Option<u64>,
    ) -> Option<AttemptOutcome> {
        if self.is_disconnected() {
            return None;
        }
        let now = Instant::now();
        let deadline = self.execution.permit.deadline;
        if can_retry_same_target {
            let delay = compute_retry_delay(step.retry_index, retry_after_ms);
            if now.checked_add(delay).is_some_and(|wake| wake < deadline) {
                return Some(AttemptOutcome::RetrySameTarget { delay });
            }
        }
        if !step.is_last_candidate && now < deadline {
            return Some(AttemptOutcome::NextCandidate);
        }
        None
    }
}

fn check_target_policy_limits(
    route: Route,
    limits: crate::resolution::RequestPolicyLimits,
    request_config: Option<&TargetRequestConfig>,
) -> Result<(), ResolutionError> {
    if !route.supports_param_edits() {
        return Ok(());
    }
    let Some(config) = request_config else {
        return Ok(());
    };
    let Some(overrides) = &config.override_params else {
        return Ok(());
    };
    crate::policy_limits::check_override_params(route, limits, overrides, &config.drop_params)
}

fn compute_retry_delay(retry_index: usize, retry_after_ms: Option<u64>) -> Duration {
    let shift = u32::try_from(retry_index).unwrap_or(u32::MAX).min(10);
    let backoff_ms = RETRY_BASE_DELAY_MS.saturating_mul(1u64 << shift);
    let delay_ms = retry_after_ms.unwrap_or(backoff_ms).min(MAX_RETRY_DELAY_MS);
    Duration::from_millis(delay_ms)
}

async fn send_one_attempt(
    upstream: reqwest_middleware::RequestBuilder,
    deadline: Instant,
) -> Result<reqwest::Response, ProviderError> {
    tokio::time::timeout_at(deadline, upstream.send())
        .await
        .map_err(|_| ProviderError::Timeout)
        .and_then(|res| {
            res.map_err(|error| {
                if error.is_timeout() {
                    ProviderError::Timeout
                } else {
                    ProviderError::Transport
                }
            })
        })
}

/// The provider generates and bills a non-streamed response even when the
/// caller hangs up before it arrives, so the call runs in its own task. Without
/// a caller, that task reads the response to its end, still holding the
/// admission, memory and deadline, to record its usage and spend.
async fn send_attempts_detached(
    execution: InFlight,
    attempts: ForwardAttempts,
    candidates: CandidatePlan,
    observation: RequestObservation,
    started: Instant,
) -> SendResult {
    spawn_detached(
        |disconnected| async move {
            AttemptRunner::new(execution, attempts, Some(disconnected))
                .run(candidates, &observation, started)
                .await
        },
        || {
            (
                ForwardError::Provider(ProviderError::Transport),
                Box::new(AttemptMeta {
                    upstream: None,
                    generation_ids: None,
                }),
            )
        },
    )
    .await
}

/// Applies `stream_options` and guardrail `redactions` once and returns zero-copy
/// `(prefix, suffix, base)` slices sharing the same `Bytes` allocation. When no
/// edits apply, slices directly into `body` with zero allocation.
#[expect(
    clippy::needless_pass_by_value,
    reason = "ownership releases the caller body when edits produce a single spliced buffer"
)]
pub(super) fn split_upstream_body(
    route: Route,
    body: Bytes,
    model_range: Range<usize>,
    streaming: bool,
    stream_options: &StreamOptions,
    redactions: Vec<crate::guardrails::redact::BodyEdit>,
) -> Result<PreparedBody, ProviderError> {
    if model_range.start > model_range.end || model_range.end > body.len() {
        return Err(ProviderError::Configuration);
    }
    let extra = (matches!(route, Route::OpenAiChatCompletions) && streaming)
        .then(|| chat_completions::stream_usage_edit(&body, stream_options))
        .flatten();
    if extra.is_none() && redactions.is_empty() {
        let prefix = body.slice(..model_range.start);
        let suffix = body.slice(model_range.end..);
        return Ok(PreparedBody {
            prefix,
            suffix,
            base: body,
        });
    }

    let mut edits: Vec<(Range<usize>, &[u8])> =
        Vec::with_capacity(usize::from(extra.is_some()) + redactions.len());
    if let Some((range, replacement)) = &extra {
        edits.push((range.clone(), replacement.as_slice()));
    }
    edits.extend(
        redactions
            .iter()
            .map(|edit| (edit.range.clone(), edit.replacement.as_slice())),
    );

    let mut model_start = model_range.start;
    for (range, replacement) in &edits {
        if range.end <= model_range.start {
            model_start = model_start
                .checked_add(replacement.len())
                .and_then(|value| value.checked_sub(range.len()))
                .ok_or(ProviderError::Configuration)?;
        } else if range.start < model_range.end {
            // An edit overlapping the `model` value itself is invalid.
            return Err(ProviderError::Configuration);
        }
    }
    let model_end = model_start
        .checked_add(model_range.len())
        .ok_or(ProviderError::Configuration)?;

    let spliced = Bytes::from(
        crate::guardrails::redact::splice_bytes(&body, &mut edits)
            .ok_or(ProviderError::Configuration)?,
    );
    if model_end > spliced.len() {
        return Err(ProviderError::Configuration);
    }
    Ok(PreparedBody {
        prefix: spliced.slice(..model_start),
        suffix: spliced.slice(model_end..),
        base: spliced,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_upstream_body_slices_zero_copy_when_no_edits_apply() {
        let raw = Bytes::from_static(br#"{"model":"route:coding","input":"hi"}"#);
        let range = super::super::model_range(&raw).unwrap();
        let prepared = split_upstream_body(
            Route::OpenAiResponses,
            raw,
            range,
            false,
            &StreamOptions::default(),
            Vec::new(),
        )
        .unwrap();
        assert_eq!(prepared.prefix.as_ref(), br#"{"model":"#);
        assert_eq!(prepared.suffix.as_ref(), br#","input":"hi"}"#);
        assert_eq!(
            prepared.base.as_ref(),
            br#"{"model":"route:coding","input":"hi"}"#
        );
    }

    #[test]
    fn split_upstream_body_tracks_split_offset_across_redactions_before_and_after_model() {
        let text = r#"{"before":"SECRET","model":"route:coding","after":"SECRET2"}"#;
        let raw = Bytes::from_static(text.as_bytes());
        let range = super::super::model_range(&raw).unwrap();
        let before_start = text.find(r#""SECRET""#).unwrap();
        let after_start = text.find(r#""SECRET2""#).unwrap();
        let redactions = vec![
            crate::guardrails::redact::BodyEdit {
                range: before_start..before_start + r#""SECRET""#.len(),
                replacement: br#""[REDACTED]""#.to_vec(),
            },
            crate::guardrails::redact::BodyEdit {
                range: after_start..after_start + r#""SECRET2""#.len(),
                replacement: br#""X""#.to_vec(),
            },
        ];
        let prepared = split_upstream_body(
            Route::OpenAiResponses,
            raw,
            range,
            false,
            &StreamOptions::default(),
            redactions,
        )
        .unwrap();
        let reassembled = [
            prepared.prefix.as_ref(),
            br#""gpt-5""#,
            prepared.suffix.as_ref(),
        ]
        .concat();
        assert_eq!(
            reassembled,
            br#"{"before":"[REDACTED]","model":"gpt-5","after":"X"}"#
        );
        assert_eq!(
            prepared.base.as_ref(),
            br#"{"before":"[REDACTED]","model":"route:coding","after":"X"}"#
        );
    }

    #[test]
    fn extract_client_metadata_reads_codex_thread_id_without_full_capture() {
        let body =
            br#"{"model":"route:coding","client_metadata":{"thread_id":"t-99"},"input":"hi"}"#;
        let metadata = extract_client_metadata(body).expect("client_metadata parsed");
        assert_eq!(
            metadata.get("thread_id"),
            Some(&Value::String("t-99".into()))
        );
    }

    #[test]
    fn extract_client_metadata_ignores_oversized_member() {
        let padding = "x".repeat(MAX_CLIENT_METADATA_BYTES + 1);
        let body =
            format!(r#"{{"model":"route:coding","client_metadata":{{"thread_id":"{padding}"}}}}"#);
        assert!(extract_client_metadata(body.as_bytes()).is_none());
    }
}
