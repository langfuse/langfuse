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
    capture::{self, RelayOutcome, TtftProbe},
    correlation::{GenerationIds, RequestCorrelation, UpstreamTarget},
    cpu::{CpuClass, CpuJob},
    observability::{RequestObservation, Wait},
    resolution::{
        ApiFormat, ModelPricing, ProviderConnection, ResolvedRequestContext, TargetRequestConfig,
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
/// Bounds SSE preamble buffering during streaming TTFT gating before committing
/// the response to the caller.
const MAX_TTFT_PREFIX_BYTES: usize = 256 * 1024;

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

struct ForwardedUpstream {
    response: reqwest::Response,
    prefix: Vec<Bytes>,
    execution: InFlight,
}

type SendResult = Result<(ForwardedUpstream, AttemptMeta), (ProviderError, Box<AttemptMeta>)>;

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
    .await?;
    // Capture the caller's body shape, then slice around `model` once for upstream delivery.
    let (body_prefix, body_suffix, base_body) = split_upstream_body(
        route,
        body,
        model_range,
        streaming,
        &stream_options,
        redactions,
    )?;
    capture.charge_on_finish(permit.spend_limits.take(), parse_growth);
    capture.record_guardrails(&permit.guardrails);

    let forwarded_header_names = context
        .routing_plan()
        .map(crate::resolution::RoutingPlan::forwarded_header_names)
        .unwrap_or_default();
    let caller_headers = (!forwarded_header_names.is_empty())
        .then(|| transport::prefilter_forwarded_headers(headers, &forwarded_header_names));
    let attempts = ForwardAttempts {
        destinations: transport.destinations.clone(),
        cpu: transport.cpu().clone(),
        route,
        base_headers: transport::request_headers(headers, api_format),
        caller_headers,
        base_body,
        body_prefix,
        body_suffix,
        streaming,
        candidates,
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
    let ForwardedUpstream {
        response,
        prefix,
        execution,
    } = dispatch_attempts(execution, attempts, &observation, started, correlation).await?;
    finish_forward_response(
        response,
        prefix,
        execution,
        api_format,
        route,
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
    observation: &RequestObservation,
    started: Instant,
    correlation: &mut RequestCorrelation,
) -> Result<ForwardedUpstream, ForwardError> {
    let sent = if attempts.streaming
        || !attempts.route.captures_generation()
        || !execution.capture.records_on_finish()
    {
        send_attempts(execution, attempts, observation, started, None).await
    } else {
        send_attempts_detached(execution, attempts, observation.clone(), started).await
    };
    match sent {
        Ok((result, meta)) => {
            record_attempt_meta(meta, correlation);
            Ok(result)
        }
        Err((error, meta)) => {
            record_attempt_meta(*meta, correlation);
            Err(error.into())
        }
    }
}

/// Lazy per-step candidate cursor: picks one target per step when execution
/// enters that step, and on failure advances directly to the next fallback step.
enum CandidateCursor {
    Direct {
        done: bool,
    },
    Routed {
        routing_key: String,
        next_step_index: usize,
    },
}

impl CandidateCursor {
    fn next_candidate(
        &mut self,
        context: &ResolvedRequestContext,
    ) -> Option<(CandidateTarget, bool)> {
        match self {
            Self::Direct { done } => {
                if *done {
                    return None;
                }
                *done = true;
                Some((CandidateTarget::Direct, true))
            }
            Self::Routed {
                routing_key,
                next_step_index,
            } => {
                let plan = context.routing_plan()?;
                while *next_step_index < plan.step_count() {
                    let step_index = *next_step_index;
                    *next_step_index += 1;
                    if let Some(target_index) =
                        routing_policy::pick_step_target(plan, step_index, routing_key)
                    {
                        let has_more = plan.has_non_empty_step_from(*next_step_index);
                        return Some((
                            CandidateTarget::Routed {
                                step_index,
                                target_index,
                            },
                            !has_more,
                        ));
                    }
                }
                None
            }
        }
    }
}

async fn prepare_candidates(
    transport: &ProviderTransport,
    context: &ResolvedRequestContext,
    route: Route,
    headers: &HeaderMap,
    body: &Bytes,
    capture: &capture::ExecutionCapture,
    correlation_id: &str,
) -> Result<CandidateCursor, ProviderError> {
    let Some(plan) = context.routing_plan() else {
        return Ok(CandidateCursor::Direct { done: false });
    };
    let needs_weighted_key = plan.has_weighted_step();
    let routing_key = if needs_weighted_key {
        if let Some(session_id) = capture.session_id() {
            session_id.to_owned()
        } else if capture.body_was_parsed() {
            // Capture already parsed the body and ran session extraction via delivery;
            // if delivery was inactive (e.g. IngestionMode::None), check headers/captured metadata once.
            routing_policy::routing_key(headers, capture.client_metadata(), correlation_id)
        } else if let Some(session_id) = crate::telemetry::session_id_from_request(headers, None) {
            session_id
        } else if matches!(route, Route::OpenAiResponses) {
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
            routing_policy::routing_key(headers, extracted.as_ref(), correlation_id)
        } else {
            correlation_id.to_owned()
        }
    } else {
        String::new()
    };
    Ok(CandidateCursor::Routed {
        routing_key,
        next_step_index: 0,
    })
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

/// Holds the zero-copy `(body_prefix, body_suffix)` slices around the `model`
/// JSON member (plus `base_body`, sharing the same underlying `Bytes` buffer) so
/// targets without parameter edits stream `[prefix, model, suffix]` zero-copy and
/// targets with edits emit zero-copy `Bytes::slice` chunks for untouched large fields.
struct ForwardAttempts {
    destinations: DestinationClients,
    cpu: crate::cpu::CpuWork,
    route: Route,
    base_headers: HeaderMap,
    caller_headers: Option<HeaderMap>,
    base_body: Bytes,
    body_prefix: Bytes,
    body_suffix: Bytes,
    streaming: bool,
    candidates: CandidateCursor,
    pre_resolved_direct: Option<PreparedDestination>,
}

impl ForwardAttempts {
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
        let Some(config) = request_config.filter(|config| config.has_param_edits()) else {
            return Ok(None);
        };
        let base_body = self.base_body.clone();
        let body_len = base_body.len();
        let provider_model = connection.provider_model().to_owned();
        let owned_config = config.clone();
        let edited = self
            .cpu
            .run(
                CpuJob::ParseRequest,
                CpuClass::for_context(context),
                body_len,
                move || {
                    request_params::apply_param_edits(&base_body, &provider_model, &owned_config)
                },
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
        if let Some(header_config) = request_config.and_then(|config| config.headers.as_ref())
            && let Some(caller_headers) = &self.caller_headers
        {
            transport::forward_allowlisted_headers(
                caller_headers,
                &header_config.forward,
                &mut upstream_headers,
            );
        }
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

        if let Some(mutated) = edited_body {
            upstream_headers.insert(
                header::CONTENT_LENGTH,
                HeaderValue::from(mutated.content_length),
            );
            let slices: Vec<&[u8]> = mutated.chunks.iter().map(Bytes::as_ref).collect();
            apply_connection_auth(&mut upstream_headers, &url, &slices, connection)?;
            let stream = futures_util::stream::iter(
                mutated
                    .chunks
                    .clone()
                    .into_iter()
                    .map(Ok::<Bytes, std::io::Error>),
            );
            return Ok(client
                .post(url)
                .with_extension(DisableOtelPropagation)
                .headers(upstream_headers)
                .body(reqwest::Body::wrap_stream(stream)));
        }

        let model_bytes = Bytes::from(
            serde_json::to_vec(connection.provider_model())
                .map_err(|_| ProviderError::Configuration)?,
        );
        let content_length = self
            .body_prefix
            .len()
            .checked_add(model_bytes.len())
            .and_then(|len| len.checked_add(self.body_suffix.len()))
            .ok_or(ProviderError::Configuration)?;
        upstream_headers.insert(header::CONTENT_LENGTH, HeaderValue::from(content_length));
        apply_connection_auth(
            &mut upstream_headers,
            &url,
            &[
                self.body_prefix.as_ref(),
                model_bytes.as_ref(),
                self.body_suffix.as_ref(),
            ],
            connection,
        )?;
        let stream = futures_util::stream::iter([
            Ok::<Bytes, std::io::Error>(self.body_prefix.clone()),
            Ok(model_bytes),
            Ok(self.body_suffix.clone()),
        ]);
        Ok(client
            .post(url)
            .with_extension(DisableOtelPropagation)
            .headers(upstream_headers)
            .body(reqwest::Body::wrap_stream(stream)))
    }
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
        let parsed_value =
            HeaderValue::from_str(value).map_err(|_| ProviderError::Configuration)?;
        headers.insert(parsed_name, parsed_value);
    }
    Ok(())
}

enum AttemptOutcome {
    Done {
        response: reqwest::Response,
        prefix: Vec<Bytes>,
    },
    RetrySameTarget {
        delay: Duration,
    },
    NextCandidate,
    Fatal(ProviderError),
}

async fn send_attempts(
    mut execution: InFlight,
    mut attempts: ForwardAttempts,
    observation: &RequestObservation,
    started: Instant,
    disconnected: Option<Arc<AtomicBool>>,
) -> SendResult {
    let mut last_prepare_error: Option<ProviderError> = None;
    let mut last_upstream: Option<UpstreamTarget> = None;
    let mut attempt_index = 0usize;
    while let Some((candidate, is_last_candidate)) =
        attempts.candidates.next_candidate(&execution.context)
    {
        let Some((connection, _, request_config)) =
            resolve_candidate(&execution.context, candidate)
        else {
            continue;
        };
        let max_retries = usize::from(request_config.and_then(|c| c.retries).unwrap_or(0));
        let edited_body = match attempts
            .prepare_edited_body(&execution.context, connection, request_config)
            .await
        {
            Ok(body) => body,
            Err(error) => {
                last_prepare_error = Some(error);
                if !is_last_candidate {
                    continue;
                }
                return Err((
                    error,
                    Box::new(current_attempt_meta(last_upstream, &execution)),
                ));
            }
        };

        for retry_index in 0..=max_retries {
            let index = attempt_index;
            attempt_index += 1;
            let has_next_retry = retry_index < max_retries;

            // Never start a fresh retry/fallback call after the caller hung up;
            // an attempt already in flight still finishes via `Handoff` for spend billing.
            if index > 0 && is_disconnected(disconnected.as_ref()) {
                execution.capture.record_client_disconnect();
                let meta = current_attempt_meta(last_upstream, &execution);
                execution.capture.finish(RelayOutcome::Cancelled);
                return Err((ProviderError::Transport, Box::new(meta)));
            }

            match execute_single_attempt(
                &mut execution,
                &mut attempts,
                candidate,
                edited_body.as_ref(),
                index,
                retry_index,
                has_next_retry,
                is_last_candidate,
                disconnected.as_ref(),
                &mut last_prepare_error,
                &mut last_upstream,
            )
            .await
            {
                AttemptOutcome::Done { response, prefix } => {
                    observation.record_wait(Wait::ProviderHeaders, started.elapsed());
                    let meta = current_attempt_meta(last_upstream, &execution);
                    return Ok((
                        ForwardedUpstream {
                            response,
                            prefix,
                            execution,
                        },
                        meta,
                    ));
                }
                AttemptOutcome::RetrySameTarget { delay } => {
                    if !delay.is_zero() {
                        tokio::time::sleep(delay).await;
                    }
                }
                AttemptOutcome::NextCandidate => break,
                AttemptOutcome::Fatal(error) => {
                    observation.record_wait(Wait::ProviderHeaders, started.elapsed());
                    let meta = current_attempt_meta(last_upstream, &execution);
                    return Err((error, Box::new(meta)));
                }
            }
        }
    }
    Err((
        last_prepare_error.unwrap_or(ProviderError::Configuration),
        Box::new(current_attempt_meta(last_upstream, &execution)),
    ))
}

#[expect(
    clippy::too_many_arguments,
    reason = "coordinates per-attempt preparation, capture update, TTFT gate, and fallback classification"
)]
async fn execute_single_attempt(
    execution: &mut InFlight,
    attempts: &mut ForwardAttempts,
    candidate: CandidateTarget,
    edited_body: Option<&request_params::EditedBody>,
    attempt_index: usize,
    retry_index: usize,
    has_next_retry: bool,
    is_last_candidate: bool,
    disconnected: Option<&Arc<AtomicBool>>,
    last_prepare_error: &mut Option<ProviderError>,
    last_upstream: &mut Option<UpstreamTarget>,
) -> AttemptOutcome {
    let Some((connection, pricing, request_config)) =
        resolve_candidate(&execution.context, candidate)
    else {
        return AttemptOutcome::NextCandidate;
    };
    let has_next_attempt = !is_last_candidate || has_next_retry;
    let upstream =
        match attempts.build_request(connection, request_config, edited_body, !has_next_attempt) {
            Ok(upstream) => upstream,
            Err(error) => {
                *last_prepare_error = Some(error);
                return if is_last_candidate {
                    AttemptOutcome::Fatal(error)
                } else {
                    AttemptOutcome::NextCandidate
                };
            }
        };
    match candidate {
        CandidateTarget::Direct => {
            execution
                .capture
                .set_provider_model(connection.provider_model());
        }
        CandidateTarget::Routed { .. } => {
            execution
                .capture
                .begin_attempt(connection, attempt_index + 1);
            if retry_index == 0 {
                execution
                    .capture
                    .update_spend_target(connection.provider(), pricing);
                execution.capture.apply_target_params(request_config);
            }
        }
    }
    *last_upstream = Some(UpstreamTarget::for_connection(
        connection,
        Some(connection.provider_model().to_owned()),
    ));

    let fallback_status_codes =
        request_config.and_then(|config| config.fallback_status_codes.as_deref());
    let attempt_started = Instant::now();
    let default_deadline = default_attempt_headers_deadline(attempts, execution, attempt_started);
    let timeout_deadline =
        attempt_headers_deadline(default_deadline, request_config, attempt_started);
    // Final fallback attempt keeps the full timeout (never cut off by TTFT).
    // TTFT is clamped by the gateway's already-configured deadline so a virtual
    // model can only tighten timeouts, never extend them.
    let ttft_deadline = (attempts.streaming && has_next_attempt)
        .then(|| request_config.and_then(|config| config.ttft_timeout_ms))
        .flatten()
        .map(|ms| default_deadline.min(attempt_started + Duration::from_millis(ms)));
    let headers_deadline =
        ttft_deadline.map_or(timeout_deadline, |ttft| timeout_deadline.min(ttft));

    match send_one_attempt(upstream, headers_deadline).await {
        Ok(response) => {
            handle_attempt_response(
                &mut execution.capture,
                execution.api_format,
                response,
                fallback_status_codes,
                ttft_deadline,
                retry_index,
                has_next_retry,
                is_last_candidate,
                execution.permit.deadline,
                disconnected,
            )
            .await
        }
        Err(error) => {
            let outcome = if matches!(error, ProviderError::Timeout) {
                RelayOutcome::Timeout
            } else {
                RelayOutcome::TransportError
            };
            if let Some(next) = next_after_failure(
                retry_index,
                None,
                has_next_retry,
                is_last_candidate,
                execution.permit.deadline,
                disconnected,
            ) {
                execution
                    .capture
                    .emit_failed_attempt(outcome, None, None, None);
                return next;
            }
            execution.capture.finish(outcome);
            AttemptOutcome::Fatal(error)
        }
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "evaluates status fallback, TTFT gate, and retry/fallback scheduling on an upstream response"
)]
async fn handle_attempt_response(
    execution_capture: &mut capture::ExecutionCapture,
    api_format: ApiFormat,
    response: reqwest::Response,
    fallback_status_codes: Option<&[u16]>,
    ttft_deadline: Option<Instant>,
    retry_index: usize,
    has_next_retry: bool,
    is_last_candidate: bool,
    deadline: Instant,
    disconnected: Option<&Arc<AtomicBool>>,
) -> AttemptOutcome {
    if routing_policy::should_fallback_status_for_target(response.status(), fallback_status_codes) {
        let retry_after_ms = capture::retry_after_ms(response.headers());
        if let Some(next) = next_after_failure(
            retry_index,
            retry_after_ms,
            has_next_retry,
            is_last_candidate,
            deadline,
            disconnected,
        ) {
            execution_capture.emit_failed_attempt(
                RelayOutcome::Eof,
                Some(response.status().as_u16()),
                Some(response.headers()),
                None,
            );
            return next;
        }
    }

    if let Some(ttft_deadline) = ttft_deadline
        && response.status().is_success()
        && is_sse_response(response.headers())
    {
        return match await_first_token(response, api_format, ttft_deadline).await {
            Ok((response, prefix)) => AttemptOutcome::Done { response, prefix },
            Err((ttft_error, status_code, response_headers)) => {
                let (outcome, reason, provider_error) = match ttft_error {
                    TtftWaitError::Timeout => (
                        RelayOutcome::Timeout,
                        "attempt_ttft_timeout",
                        ProviderError::Timeout,
                    ),
                    TtftWaitError::Transport => (
                        RelayOutcome::TransportError,
                        "attempt_transport_error",
                        ProviderError::Transport,
                    ),
                };
                if let Some(next) = next_after_failure(
                    retry_index,
                    None,
                    has_next_retry,
                    is_last_candidate,
                    deadline,
                    disconnected,
                ) {
                    execution_capture.emit_failed_attempt(
                        outcome,
                        Some(status_code),
                        Some(&response_headers),
                        Some(reason),
                    );
                    return next;
                }
                execution_capture.finish(outcome);
                AttemptOutcome::Fatal(provider_error)
            }
        };
    }

    AttemptOutcome::Done {
        response,
        prefix: Vec::new(),
    }
}

fn is_disconnected(flag: Option<&Arc<AtomicBool>>) -> bool {
    flag.is_some_and(|flag| flag.load(Ordering::Acquire))
}

fn compute_retry_delay(retry_index: usize, retry_after_ms: Option<u64>) -> Duration {
    let shift = u32::try_from(retry_index).unwrap_or(u32::MAX).min(10);
    let backoff_ms = RETRY_BASE_DELAY_MS.saturating_mul(1u64 << shift);
    let delay_ms = retry_after_ms.unwrap_or(backoff_ms).min(MAX_RETRY_DELAY_MS);
    Duration::from_millis(delay_ms)
}

/// Decides whether another retry or fallback step can actually run before
/// dropping the current response or error. Returning `None` keeps the final
/// upstream response (or finishes capture with the real transport/timeout
/// error) instead of falling through to `ProviderError::Configuration`.
fn next_after_failure(
    retry_index: usize,
    retry_after_ms: Option<u64>,
    has_next_retry: bool,
    is_last_candidate: bool,
    deadline: Instant,
    disconnected: Option<&Arc<AtomicBool>>,
) -> Option<AttemptOutcome> {
    if is_disconnected(disconnected) {
        return None;
    }
    let now = Instant::now();
    if has_next_retry {
        let delay = compute_retry_delay(retry_index, retry_after_ms);
        if now.checked_add(delay).is_some_and(|wake| wake < deadline) {
            return Some(AttemptOutcome::RetrySameTarget { delay });
        }
    }
    if !is_last_candidate && now < deadline {
        return Some(AttemptOutcome::NextCandidate);
    }
    None
}

fn is_sse_response(headers: &HeaderMap) -> bool {
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .split(';')
        .next()
        .unwrap_or("")
        .trim();
    content_type.eq_ignore_ascii_case("text/event-stream") && transport::identity_encoding(headers)
}

enum TtftWaitError {
    Timeout,
    Transport,
}

async fn await_first_token(
    mut response: reqwest::Response,
    api_format: ApiFormat,
    deadline: Instant,
) -> Result<(reqwest::Response, Vec<Bytes>), (TtftWaitError, u16, HeaderMap)> {
    let mut probe = TtftProbe::new(api_format, response.headers());
    let mut prefix: Vec<Bytes> = Vec::new();
    let mut total_bytes = 0usize;
    loop {
        let next = match tokio::time::timeout_at(deadline, response.chunk()).await {
            Ok(Ok(next)) => next,
            Ok(Err(error)) => {
                let kind = if error.is_timeout() {
                    TtftWaitError::Timeout
                } else {
                    TtftWaitError::Transport
                };
                let status = response.status().as_u16();
                let headers = std::mem::take(response.headers_mut());
                return Err((kind, status, headers));
            }
            Err(_) => {
                let status = response.status().as_u16();
                let headers = std::mem::take(response.headers_mut());
                return Err((TtftWaitError::Timeout, status, headers));
            }
        };
        let Some(chunk) = next else {
            return Ok((response, prefix));
        };
        total_bytes = total_bytes.saturating_add(chunk.len());
        let got_token = probe.push_bytes(&chunk);
        prefix.push(chunk);
        if got_token || total_bytes >= MAX_TTFT_PREFIX_BYTES {
            return Ok((response, prefix));
        }
    }
}

fn current_attempt_meta(upstream: Option<UpstreamTarget>, execution: &InFlight) -> AttemptMeta {
    AttemptMeta {
        upstream,
        generation_ids: execution.capture.generation_ids(),
    }
}

/// A stream, or a call that does not generate, that goes quiet before its
/// headers is stalled. A non-streamed generation sends nothing until the whole
/// response is generated, so it uses the remaining `permit.deadline`.
fn default_attempt_headers_deadline(
    attempts: &ForwardAttempts,
    execution: &InFlight,
    attempt_started: Instant,
) -> Instant {
    if attempts.streaming || !attempts.route.captures_generation() {
        execution
            .permit
            .deadline
            .min(attempt_started + execution.stall_timeout)
    } else {
        execution.permit.deadline
    }
}

/// Target `timeout_ms` can only tighten the attempt deadline below the
/// gateway's already-configured `stall_timeout` / `max_execution_time`.
fn attempt_headers_deadline(
    default_deadline: Instant,
    request_config: Option<&TargetRequestConfig>,
    attempt_started: Instant,
) -> Instant {
    request_config
        .and_then(|config| config.timeout_ms)
        .map_or(default_deadline, |timeout_ms| {
            default_deadline.min(attempt_started + Duration::from_millis(timeout_ms))
        })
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
    observation: RequestObservation,
    started: Instant,
) -> SendResult {
    let (response, execution, meta) = spawn_detached(
        |disconnected| async move {
            let (
                ForwardedUpstream {
                    response,
                    execution,
                    ..
                },
                meta,
            ) = send_attempts(
                execution,
                attempts,
                &observation,
                started,
                Some(disconnected),
            )
            .await?;
            Ok((response, execution, meta))
        },
        || {
            (
                ProviderError::Transport,
                Box::new(AttemptMeta {
                    upstream: None,
                    generation_ids: None,
                }),
            )
        },
    )
    .await?;
    Ok((
        ForwardedUpstream {
            response,
            prefix: Vec::new(),
            execution,
        },
        meta,
    ))
}

/// Applies `stream_options` and guardrail `redactions` once and returns zero-copy
/// `(prefix, suffix, full)` slices sharing the same `Bytes` allocation. When no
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
) -> Result<(Bytes, Bytes, Bytes), ProviderError> {
    if model_range.start > model_range.end || model_range.end > body.len() {
        return Err(ProviderError::Configuration);
    }
    let extra = (matches!(route, Route::OpenAiChatCompletions) && streaming)
        .then(|| chat_completions::stream_usage_edit(&body, stream_options))
        .flatten();
    if extra.is_none() && redactions.is_empty() {
        let prefix = body.slice(..model_range.start);
        let suffix = body.slice(model_range.end..);
        return Ok((prefix, suffix, body));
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
    let mut model_end = model_range.end;
    for (range, replacement) in &edits {
        if range.end <= model_range.start {
            model_start = model_start
                .checked_add(replacement.len())
                .and_then(|value| value.checked_sub(range.len()))
                .ok_or(ProviderError::Configuration)?;
            model_end = model_end
                .checked_add(replacement.len())
                .and_then(|value| value.checked_sub(range.len()))
                .ok_or(ProviderError::Configuration)?;
        } else if range.start < model_range.end {
            // An edit overlapping the `model` value itself is invalid.
            return Err(ProviderError::Configuration);
        }
    }

    let spliced = Bytes::from(
        crate::guardrails::redact::splice_bytes(&body, &mut edits)
            .ok_or(ProviderError::Configuration)?,
    );
    if model_end > spliced.len() {
        return Err(ProviderError::Configuration);
    }
    Ok((
        spliced.slice(..model_start),
        spliced.slice(model_end..),
        spliced,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_upstream_body_slices_zero_copy_when_no_edits_apply() {
        let raw = Bytes::from_static(br#"{"model":"route:coding","input":"hi"}"#);
        let range = super::super::model_range(&raw).unwrap();
        let (prefix, suffix, full) = split_upstream_body(
            Route::OpenAiResponses,
            raw,
            range,
            false,
            &StreamOptions::default(),
            Vec::new(),
        )
        .unwrap();
        assert_eq!(prefix.as_ref(), br#"{"model":"#);
        assert_eq!(suffix.as_ref(), br#","input":"hi"}"#);
        assert_eq!(full.as_ref(), br#"{"model":"route:coding","input":"hi"}"#);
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
        let (prefix, suffix, full) = split_upstream_body(
            Route::OpenAiResponses,
            raw,
            range,
            false,
            &StreamOptions::default(),
            redactions,
        )
        .unwrap();
        let reassembled = [prefix.as_ref(), br#""gpt-5""#, suffix.as_ref()].concat();
        assert_eq!(
            reassembled,
            br#"{"before":"[REDACTED]","model":"gpt-5","after":"X"}"#
        );
        assert_eq!(
            full.as_ref(),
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
