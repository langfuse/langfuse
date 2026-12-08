//! Virtual model multi-step fallback execution.
//!
//! Keeps virtual model routing, zero-copy body slicing, and per-attempt fallback
//! telemetry isolated from the single-connection forwarding path in `providers`.
use std::{
    ops::Range,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use axum::{
    body::{Body, Bytes},
    http::{HeaderMap, HeaderValue, Response, header},
};
use reqwest_tracing::DisableOtelPropagation;
use serde::Deserialize;
use serde_json::{Map, Value};
use tokio::time::Instant;

use super::{
    DestinationClients, ForwardError, ForwardRequest, InFlight, ProviderError, ProviderTransport,
    RequestBody, Route, StreamOptions, apply_connection_auth, chat_completions,
    extra_connection_headers, finish_forward_response, routing, spawn_detached,
};
use crate::{
    capture::RelayOutcome,
    correlation::{GenerationIds, RequestCorrelation, UpstreamTarget},
    observability::{RequestObservation, Wait},
    resolution::ProviderConnection,
    transport,
};

struct AttemptMeta {
    upstream: Option<UpstreamTarget>,
    generation_ids: Option<GenerationIds>,
}

type RoutedSendResult =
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
    let candidate_indices = plan_routed_candidates(
        &context,
        route,
        headers,
        &body,
        capture.client_metadata(),
        correlation.id(),
    );
    if candidate_indices.is_empty() {
        return Err(ProviderError::Configuration.into());
    }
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

    let attempts = RoutedAttempts {
        destinations: transport.destination_clients(),
        route,
        base_headers: transport::request_headers(headers, api_format),
        body_prefix,
        body_suffix,
        streaming,
        candidate_indices,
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
    let sent =
        if streaming || !route.captures_generation() || !execution.capture.records_on_finish() {
            send_attempts(execution, attempts, &observation, started, None).await
        } else {
            send_attempts_detached(execution, attempts, observation.clone(), started).await
        };
    let (response, execution) = match sent {
        Ok(((response, execution), meta)) => {
            record_attempt_meta(meta, correlation);
            (response, execution)
        }
        Err((error, meta)) => {
            record_attempt_meta(*meta, correlation);
            return Err(error.into());
        }
    };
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

fn plan_routed_candidates(
    context: &crate::resolution::ResolvedRequestContext,
    route: Route,
    headers: &HeaderMap,
    body: &[u8],
    captured_client_metadata: Option<&Map<String, Value>>,
    correlation_id: &str,
) -> Vec<(usize, usize)> {
    // When capture skipped body parsing (e.g. IngestionMode::None or >5 MiB),
    // still inspect Codex's `client_metadata` on Responses routes if headers
    // carried no session ID so weighted routing stays session-pinned.
    let extracted_client_metadata = if captured_client_metadata.is_none()
        && matches!(route, Route::OpenAiResponses)
        && crate::telemetry::session_id_from_request(headers, None).is_none()
    {
        extract_client_metadata(body)
    } else {
        None
    };
    let client_metadata = captured_client_metadata.or(extracted_client_metadata.as_ref());
    context
        .routing_plan()
        .map(|plan| routing::plan_candidate_indices(plan, headers, client_metadata, correlation_id))
        .unwrap_or_default()
}

fn record_attempt_meta(meta: AttemptMeta, correlation: &mut RequestCorrelation) {
    if let Some(upstream) = meta.upstream {
        correlation.record_upstream(upstream);
    }
    if let Some(ids) = meta.generation_ids {
        correlation.record_generation(ids);
    }
}

/// Extracts only top-level `client_metadata` when capture omitted body parsing
/// so Codex sessions remain pinned in `IngestionMode::None` and for large bodies.
fn extract_client_metadata(body: &[u8]) -> Option<Map<String, Value>> {
    #[derive(Deserialize)]
    struct ClientMetadataOnly {
        client_metadata: Option<Map<String, Value>>,
    }
    serde_json::from_slice::<ClientMetadataOnly>(body)
        .ok()
        .and_then(|parsed| parsed.client_metadata)
}

/// Holds the zero-copy `(body_prefix, body_suffix)` slices around the `model`
/// JSON member so every virtual model attempt streams `[prefix, model, suffix]`
/// without copying the body and signs `SigV4` payloads right before each send.
struct RoutedAttempts {
    destinations: DestinationClients,
    route: Route,
    base_headers: HeaderMap,
    body_prefix: Bytes,
    body_suffix: Bytes,
    streaming: bool,
    candidate_indices: Vec<(usize, usize)>,
}

impl RoutedAttempts {
    fn build_request(
        &self,
        connection: &ProviderConnection,
    ) -> Result<reqwest_middleware::RequestBuilder, ProviderError> {
        let (client, url) = self
            .destinations
            .resolve_destination(self.route, connection)?;
        let extra_headers = extra_connection_headers(connection)?;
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

        let mut upstream_headers = self.base_headers.clone();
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
    attempts: RoutedAttempts,
    observation: &RequestObservation,
    started: Instant,
    disconnected: Option<Arc<AtomicBool>>,
) -> RoutedSendResult {
    let total = attempts.candidate_indices.len();
    let mut last_prepare_error: Option<ProviderError> = None;
    let mut last_upstream: Option<UpstreamTarget> = None;
    for (index, &(step_index, target_index)) in attempts.candidate_indices.iter().enumerate() {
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

        let is_last = index + 1 == total;
        let Some(target) = execution.context.routing_target(step_index, target_index) else {
            continue;
        };
        let upstream = match attempts.build_request(&target.connection) {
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
        execution
            .capture
            .begin_attempt(&target.connection, index + 1);
        execution
            .capture
            .update_spend_target(target.connection.provider(), target.pricing.as_ref());
        last_upstream = Some(UpstreamTarget::for_connection(
            &target.connection,
            Some(target.connection.provider_model().to_owned()),
        ));

        let attempt_deadline = attempt_headers_deadline(&attempts, &execution);
        match send_one_attempt(upstream, attempt_deadline).await {
            Ok(response) => {
                if !is_last && routing::should_fallback_status(response.status()) {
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

/// Match `ProviderTransport::headers_deadline`: cap streaming and non-generating
/// calls per attempt at `stall_timeout`, while letting non-streamed generations
/// use the remaining `permit.deadline` so long reasoning responses are not cut off.
fn attempt_headers_deadline(attempts: &RoutedAttempts, execution: &InFlight) -> Instant {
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

async fn send_attempts_detached(
    execution: InFlight,
    attempts: RoutedAttempts,
    observation: RequestObservation,
    started: Instant,
) -> RoutedSendResult {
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
fn split_upstream_body(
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
        let raw = Bytes::from_static(br#"{"model":"router/coding","input":"hi"}"#);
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
        let text = r#"{"before":"SECRET","model":"router/coding","after":"SECRET2"}"#;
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
            br#"{"model":"router/coding","client_metadata":{"thread_id":"t-99"},"input":"hi"}"#;
        let metadata = extract_client_metadata(body).expect("client_metadata parsed");
        assert_eq!(
            metadata.get("thread_id"),
            Some(&Value::String("t-99".into()))
        );
    }
}
