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
    extra_connection_headers, finish_forward_response, routing_policy, spawn_detached,
};
use crate::{
    capture::RelayOutcome,
    correlation::{GenerationIds, RequestCorrelation, UpstreamTarget},
    cpu::{CpuClass, CpuJob},
    observability::{RequestObservation, Wait},
    resolution::{ModelPricing, ProviderConnection, ResolvedRequestContext},
    transport,
};

/// Same per-member parse budget `capture` uses so adversarial JSON in
/// `client_metadata` cannot allocate unbounded `Value` trees outside admission.
const MAX_CLIENT_METADATA_BYTES: usize = 64 * 1024;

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
    Result<((reqwest::Response, InFlight), AttemptMeta), (ProviderError, Box<AttemptMeta>)>;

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
    let pre_resolved_direct = if context.routing_plan().is_none() {
        let (client, url) = transport
            .destinations
            .resolve(route, context.connection())?;
        let extra_headers = extra_connection_headers(context.connection())?;
        Some(PreparedDestination {
            client: client.clone(),
            url,
            extra_headers,
        })
    } else {
        None
    };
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
    let (body_prefix, body_suffix) = split_upstream_body(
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
        route,
        base_headers: transport::request_headers(headers, api_format),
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
    let (response, execution) =
        dispatch_attempts(execution, attempts, &observation, started, correlation).await?;
    finish_forward_response(
        response,
        execution,
        api_format,
        route,
        guardrails,
        &observation,
    )
    .await
}

async fn dispatch_attempts(
    execution: InFlight,
    attempts: ForwardAttempts,
    observation: &RequestObservation,
    started: Instant,
    correlation: &mut RequestCorrelation,
) -> Result<(reqwest::Response, InFlight), ForwardError> {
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

/// Lazy per-step candidate cursor: each routing step's weighted target order is
/// computed only when execution actually enters that step.
enum CandidateCursor {
    Direct {
        done: bool,
    },
    Routed {
        routing_key: String,
        next_step_index: usize,
        current_step_index: usize,
        current_step_targets: std::vec::IntoIter<usize>,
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
                current_step_index,
                current_step_targets,
            } => {
                let plan = context.routing_plan()?;
                let target_index = loop {
                    if let Some(target_index) = current_step_targets.next() {
                        break target_index;
                    }
                    let step_index = *next_step_index;
                    if step_index >= plan.steps.len() {
                        return None;
                    }
                    *next_step_index += 1;
                    *current_step_index = step_index;
                    *current_step_targets =
                        routing_policy::order_step_targets(plan, step_index, routing_key)
                            .into_iter();
                };
                let has_more = current_step_targets.len() > 0
                    || plan
                        .steps
                        .get(*next_step_index..)
                        .is_some_and(|rest| rest.iter().any(|step| !step.targets.is_empty()));
                Some((
                    CandidateTarget::Routed {
                        step_index: *current_step_index,
                        target_index,
                    },
                    !has_more,
                ))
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
    capture: &crate::capture::ExecutionCapture,
    correlation_id: &str,
) -> Result<CandidateCursor, ProviderError> {
    let Some(plan) = context.routing_plan() else {
        return Ok(CandidateCursor::Direct { done: false });
    };
    if !plan.steps.iter().any(|step| !step.targets.is_empty()) {
        return Err(ProviderError::Configuration);
    }
    let needs_weighted_key = plan.steps.iter().any(|step| step.targets.len() > 1);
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
        current_step_index: 0,
        current_step_targets: Vec::new().into_iter(),
    })
}

fn resolve_candidate(
    context: &ResolvedRequestContext,
    candidate: CandidateTarget,
) -> Option<(&ProviderConnection, Option<&ModelPricing>)> {
    match candidate {
        CandidateTarget::Direct => Some((context.connection(), context.pricing())),
        CandidateTarget::Routed {
            step_index,
            target_index,
        } => context
            .routing_target(step_index, target_index)
            .map(|target| (&target.connection, target.pricing.as_ref())),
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
/// JSON member so every attempt streams `[prefix, model, suffix]` without
/// copying the body and signs `SigV4` payloads right before each send.
struct ForwardAttempts {
    destinations: DestinationClients,
    route: Route,
    base_headers: HeaderMap,
    body_prefix: Bytes,
    body_suffix: Bytes,
    streaming: bool,
    candidates: CandidateCursor,
    pre_resolved_direct: Option<PreparedDestination>,
}

impl ForwardAttempts {
    fn build_request(
        &mut self,
        connection: &ProviderConnection,
        is_last: bool,
    ) -> Result<reqwest_middleware::RequestBuilder, ProviderError> {
        let (client, url, extra_headers) = if let Some(prepared) = self.pre_resolved_direct.take() {
            (prepared.client, prepared.url, prepared.extra_headers)
        } else {
            let (client, url) = self.destinations.resolve(self.route, connection)?;
            let extra_headers = extra_connection_headers(connection)?;
            (client.clone(), url, extra_headers)
        };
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

        let mut upstream_headers = if is_last {
            std::mem::take(&mut self.base_headers)
        } else {
            self.base_headers.clone()
        };
        upstream_headers.insert(
            header::ACCEPT_ENCODING,
            HeaderValue::from_static("identity"),
        );
        upstream_headers.insert(header::CONTENT_LENGTH, HeaderValue::from(content_length));
        for (name, value) in extra_headers {
            upstream_headers.insert(name, value);
        }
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
    while let Some((candidate, is_last)) = attempts.candidates.next_candidate(&execution.context) {
        let index = attempt_index;
        attempt_index += 1;
        // Never start a fresh fallback call after the caller hung up; an attempt
        // already in flight still finishes via `Handoff` for spend billing.
        if index > 0
            && disconnected
                .as_ref()
                .is_some_and(|flag| flag.load(Ordering::Acquire))
        {
            execution.capture.record_client_disconnect();
            let meta = current_attempt_meta(last_upstream, &execution);
            execution.capture.finish(RelayOutcome::Cancelled);
            return Err((ProviderError::Transport, Box::new(meta)));
        }

        let Some((connection, pricing)) = resolve_candidate(&execution.context, candidate) else {
            continue;
        };
        let upstream = match attempts.build_request(connection, is_last) {
            Ok(upstream) => upstream,
            Err(error) => {
                last_prepare_error = Some(error);
                if !is_last {
                    continue;
                }
                return Err((
                    error,
                    Box::new(current_attempt_meta(last_upstream, &execution)),
                ));
            }
        };
        match candidate {
            CandidateTarget::Direct => {
                execution
                    .capture
                    .set_provider_model(connection.provider_model());
            }
            CandidateTarget::Routed { .. } => {
                execution.capture.begin_attempt(connection, index + 1);
                execution
                    .capture
                    .update_spend_target(connection.provider(), pricing);
            }
        }
        last_upstream = Some(UpstreamTarget::for_connection(
            connection,
            Some(connection.provider_model().to_owned()),
        ));

        let attempt_deadline = attempt_headers_deadline(&attempts, &execution);
        match send_one_attempt(upstream, attempt_deadline).await {
            Ok(response) => {
                if !is_last && routing_policy::should_fallback_status(response.status()) {
                    execution.capture.emit_failed_attempt(
                        RelayOutcome::Eof,
                        Some(response.status().as_u16()),
                        Some(response.headers()),
                    );
                    continue;
                }
                observation.record_wait(Wait::ProviderHeaders, started.elapsed());
                let meta = current_attempt_meta(last_upstream, &execution);
                return Ok(((response, execution), meta));
            }
            Err(error) => {
                let outcome = if matches!(error, ProviderError::Timeout) {
                    RelayOutcome::Timeout
                } else {
                    RelayOutcome::TransportError
                };
                if !is_last && Instant::now() < execution.permit.deadline {
                    execution.capture.emit_failed_attempt(outcome, None, None);
                    continue;
                }
                observation.record_wait(Wait::ProviderHeaders, started.elapsed());
                let meta = current_attempt_meta(last_upstream, &execution);
                execution.capture.finish(outcome);
                return Err((error, Box::new(meta)));
            }
        }
    }
    Err((
        last_prepare_error.unwrap_or(ProviderError::Configuration),
        Box::new(current_attempt_meta(last_upstream, &execution)),
    ))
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
fn attempt_headers_deadline(attempts: &ForwardAttempts, execution: &InFlight) -> Instant {
    if attempts.streaming || !attempts.route.captures_generation() {
        execution
            .permit
            .deadline
            .min(Instant::now() + execution.stall_timeout)
    } else {
        execution.permit.deadline
    }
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
            let ((response, execution), meta) = send_attempts(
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
    Ok(((response, execution), meta))
}

/// Applies `stream_options` and guardrail `redactions` once and returns zero-copy
/// `(prefix, suffix)` slices bracketing the `model` JSON member. When no edits
/// apply, slices directly into `body` with zero allocation.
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
) -> Result<(Bytes, Bytes), ProviderError> {
    if model_range.start > model_range.end || model_range.end > body.len() {
        return Err(ProviderError::Configuration);
    }
    let extra = (matches!(route, Route::OpenAiChatCompletions) && streaming)
        .then(|| chat_completions::stream_usage_edit(&body, stream_options))
        .flatten();
    if extra.is_none() && redactions.is_empty() {
        let prefix = body.slice(..model_range.start);
        let suffix = body.slice(model_range.end..);
        return Ok((prefix, suffix));
    }

    let mut edits: Vec<(Range<usize>, &[u8])> =
        Vec::with_capacity(1 + usize::from(extra.is_some()) + redactions.len());
    edits.push((model_range.clone(), &[]));
    if let Some((range, replacement)) = &extra {
        edits.push((range.clone(), replacement.as_slice()));
    }
    edits.extend(
        redactions
            .iter()
            .map(|edit| (edit.range.clone(), edit.replacement.as_slice())),
    );

    let mut split_offset = model_range.start;
    for (range, replacement) in &edits {
        if range.end <= model_range.start && *range != model_range {
            split_offset = split_offset
                .checked_add(replacement.len())
                .and_then(|value| value.checked_sub(range.len()))
                .ok_or(ProviderError::Configuration)?;
        }
    }

    let spliced = Bytes::from(
        crate::guardrails::redact::splice_bytes(&body, &mut edits)
            .ok_or(ProviderError::Configuration)?,
    );
    if split_offset > spliced.len() {
        return Err(ProviderError::Configuration);
    }
    Ok((spliced.slice(..split_offset), spliced.slice(split_offset..)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_upstream_body_slices_zero_copy_when_no_edits_apply() {
        let raw = Bytes::from_static(br#"{"model":"router:coding","input":"hi"}"#);
        let range = super::super::model_range(&raw).unwrap();
        let (prefix, suffix) = split_upstream_body(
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
    }

    #[test]
    fn split_upstream_body_tracks_split_offset_across_redactions_before_and_after_model() {
        let text = r#"{"before":"SECRET","model":"router:coding","after":"SECRET2"}"#;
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
        let (prefix, suffix) = split_upstream_body(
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
    }

    #[test]
    fn extract_client_metadata_reads_codex_thread_id_without_full_capture() {
        let body =
            br#"{"model":"router:coding","client_metadata":{"thread_id":"t-99"},"input":"hi"}"#;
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
            format!(r#"{{"model":"router:coding","client_metadata":{{"thread_id":"{padding}"}}}}"#);
        assert!(extract_client_metadata(body.as_bytes()).is_none());
    }
}
