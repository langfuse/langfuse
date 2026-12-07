//! Virtual model multi-step fallback execution.
//!
//! Keeps virtual model routing, zero-copy body slicing, and per-attempt fallback
//! telemetry isolated from the single-connection forwarding path in `providers`.
use std::ops::Range;

use axum::{
    body::{Body, Bytes},
    http::{HeaderMap, HeaderValue, Response, header},
};
use reqwest_tracing::DisableOtelPropagation;
use tokio::time::Instant;

use super::{
    DestinationClients, ForwardError, ForwardRequest, InFlight, ProviderError, ProviderTransport,
    RequestBody, Route, StreamOptions, apply_connection_auth, chat_completions,
    extra_connection_headers, finish_forward_response, routing, spawn_detached,
};
use crate::{
    capture::RelayOutcome,
    correlation::{RequestCorrelation, UpstreamTarget},
    observability::{RequestObservation, Wait},
    resolution::ProviderConnection,
    transport,
};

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
            correlation,
        )
        .await?;
    let candidate_indices = context
        .routing_plan()
        .map(|plan| {
            routing::plan_candidate_indices(
                plan,
                headers,
                capture.client_metadata(),
                correlation.id(),
            )
        })
        .unwrap_or_default();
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
    let ((response, execution), served_target) =
        if streaming || !route.captures_generation() || !execution.capture.records_on_finish() {
            send_attempts(execution, attempts, &observation, started).await?
        } else {
            send_attempts_detached(execution, attempts, observation.clone(), started).await?
        };
    record_served_metadata(&execution, served_target, correlation);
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

fn record_served_metadata(
    execution: &InFlight,
    served_target: Option<(usize, usize)>,
    correlation: &mut RequestCorrelation,
) {
    if let Some((step_index, target_index)) = served_target
        && let Some(target) = execution.context.routing_target(step_index, target_index)
    {
        correlation.record_upstream(UpstreamTarget::for_connection(
            &target.connection,
            Some(target.connection.provider_model().to_owned()),
        ));
    }
    if let Some(ids) = execution.capture.generation_ids() {
        correlation.record_generation(ids);
    }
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

type RoutedSendResult =
    Result<((reqwest::Response, InFlight), Option<(usize, usize)>), ProviderError>;

async fn send_attempts(
    mut execution: InFlight,
    attempts: RoutedAttempts,
    observation: &RequestObservation,
    started: Instant,
) -> RoutedSendResult {
    let total = attempts.candidate_indices.len();
    let mut last_prepare_error: Option<ProviderError> = None;
    for (index, &(step_index, target_index)) in attempts.candidate_indices.iter().enumerate() {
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
                return Err(error);
            }
        };
        execution
            .capture
            .begin_attempt(&target.connection, index + 1);
        execution
            .capture
            .update_spend_target(target.connection.provider(), target.pricing.as_ref());

        // Bound each non-final attempt by `stall_timeout` (capped by the overall
        // request deadline) so a hanging target falls back instead of exhausting
        // the request budget.
        let attempt_deadline =
            if attempts.streaming || !attempts.route.captures_generation() || !is_last {
                execution
                    .permit
                    .deadline
                    .min(Instant::now() + execution.stall_timeout)
            } else {
                execution.permit.deadline
            };
        let result = tokio::time::timeout_at(attempt_deadline, upstream.send())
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
            });
        match result {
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
                return Ok(((response, execution), Some((step_index, target_index))));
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
                execution.capture.finish(outcome);
                return Err(error);
            }
        }
    }
    Err(last_prepare_error.unwrap_or(ProviderError::Configuration))
}

async fn send_attempts_detached(
    execution: InFlight,
    attempts: RoutedAttempts,
    observation: RequestObservation,
    started: Instant,
) -> RoutedSendResult {
    let (response, execution, served) = spawn_detached(async move {
        let ((response, execution), target) =
            send_attempts(execution, attempts, &observation, started).await?;
        Ok((response, execution, target))
    })
    .await?;
    Ok(((response, execution), served))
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
}
