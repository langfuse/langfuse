//! Relays an SSE response whose tool result is guarded. What the server sends before
//! the result, such as progress and questions to the client, passes through live and
//! unchecked; only the result is held for the response guardrails. A server that waits
//! for an answer never sends its result, so holding the question would stall the call.

use std::{pin::Pin, sync::Arc, time::Duration};

use axum::{
    BoxError,
    body::Bytes,
    http::{HeaderMap, Response},
};
use futures_util::{Stream, StreamExt, stream};
use serde_json::Value;
use tokio::{sync::Semaphore, time::Instant};

use crate::{
    capture::sse::SseDecoder,
    correlation::RequestCorrelation,
    cpu::{CpuClass, CpuJob, CpuWork},
    guardrails::{Guardrail, Guardrails, response::ResponseFormat, spec},
    inference::MemoryReservation,
    observability::ErrorOrigin,
    providers::{
        GuardedStreamFailure, GuardedStreamOutcome, GuardedStreamParams, buffer_and_check_response,
    },
    resolution::ResolutionError,
    transport::{ProviderError, identity_encoding},
};

use super::{
    errors::JSONRPC_INTERNAL_ERROR,
    guardrails::{mcp_response_spec, rejection_error},
    protocol::{is_server_message_payload, jsonrpc_error},
    proxy::MAX_MCP_RESPONSE_BYTES,
    sse::{end_after_json_rpc_response, upstream_sse_chunks},
    telemetry::GuardrailRecord,
};

/// Bounds the extra copy held to tell a server message from the result. A larger
/// event is held and checked like a result.
const MAX_LIVE_MESSAGE_BYTES: usize = 1024 * 1024;

type SseChunks = Pin<Box<dyn Stream<Item = Result<Bytes, ProviderError>> + Send>>;

/// The upstream body up to the first event that is not a server message.
struct ServerMessages {
    upstream: reqwest::Response,
    decoder: SseDecoder,
    cpu: CpuWork,
    budget: Arc<Semaphore>,
    /// Chunks read but not yet known to hold only server messages.
    held: Vec<Bytes>,
    held_bytes: usize,
    reservation: Option<MemoryReservation>,
    failure: Option<BoxError>,
}

impl ServerMessages {
    fn new(upstream: reqwest::Response, cpu: CpuWork, budget: Arc<Semaphore>) -> Self {
        Self {
            upstream,
            decoder: SseDecoder::default(),
            cpu,
            budget,
            held: Vec::new(),
            held_bytes: 0,
            reservation: None,
            failure: None,
        }
    }

    /// The next chunks that hold only server messages, or `None` once the rest of
    /// the body, from [`Self::into_rest`], must be checked.
    async fn next(&mut self) -> Option<Vec<Bytes>> {
        self.read_messages().await.unwrap_or_else(|error| {
            self.failure = Some(error);
            None
        })
    }

    async fn read_messages(&mut self) -> Result<Option<Vec<Bytes>>, BoxError> {
        while let Some(chunk) = self.upstream.chunk().await? {
            self.held_bytes = self.held_bytes.saturating_add(chunk.len());
            self.held.push(chunk.clone());
            if self.held_bytes > MAX_LIVE_MESSAGE_BYTES {
                return Ok(None);
            }
            // The held chunks, the event being decoded and the payload being parsed.
            let needed = self.held_bytes.saturating_mul(3);
            match &mut self.reservation {
                Some(reservation) => reservation.try_reserve_body(needed, "mcp_response")?,
                None => {
                    self.reservation = Some(MemoryReservation::from_budget(
                        &self.budget,
                        needed,
                        "mcp_response",
                    )?);
                }
            }
            let mut payloads = Vec::new();
            let mut read = 0;
            let mut messages_end = 0;
            for line in chunk.split_inclusive(|byte| matches!(byte, b'\r' | b'\n')) {
                self.decoder.push(line, MAX_LIVE_MESSAGE_BYTES, |payload| {
                    payloads.push(payload.to_vec());
                });
                read += line.len();
                if self.decoder.finish() {
                    messages_end = read;
                }
            }
            if !payloads.is_empty() {
                let len = payloads.iter().map(Vec::len).sum();
                let only_server_messages = self
                    .cpu
                    .run(CpuJob::ParseRequest, CpuClass::Standard, len, move || {
                        payloads
                            .iter()
                            .all(|payload| is_server_message_payload(payload))
                    })
                    .await
                    .ok_or(ResolutionError::Busy)?;
                if !only_server_messages {
                    return Ok(None);
                }
            }
            // The next event may be the result, which can wait for an answer to these messages.
            if messages_end > 0 {
                self.held.pop();
                let mut messages = std::mem::take(&mut self.held);
                messages.push(chunk.slice(..messages_end));
                let unfinished = chunk.slice(messages_end..);
                self.held_bytes = unfinished.len();
                if unfinished.is_empty() {
                    self.reservation = None;
                } else {
                    self.held.push(unfinished);
                }
                return Ok(Some(messages));
            }
        }
        Ok(None)
    }

    /// The body from the first held chunk on.
    fn into_rest(self) -> reqwest::Response {
        let reservation = self.reservation;
        let body = stream::iter(self.held.into_iter().map(Ok).chain(self.failure.map(Err)))
            .chain(
                self.upstream
                    .bytes_stream()
                    .map(|chunk| chunk.map_err(BoxError::from)),
            )
            .inspect(move |_| {
                let _held = &reservation;
            });
        Response::new(reqwest::Body::wrap_stream(body)).into()
    }
}

/// Everything needed to check a tool result after the response head was sent.
pub(super) struct ResultCheck {
    pub(super) guardrails: Guardrails,
    pub(super) response_guardrails: Vec<Guardrail>,
    pub(super) response_node: &'static spec::Node,
    pub(super) organization_id: String,
    pub(super) incoming_headers: HeaderMap,
    pub(super) correlation: RequestCorrelation,
    pub(super) cpu: CpuWork,
    pub(super) request_id: Option<Value>,
    pub(super) server_name: String,
    pub(super) tool_name: Option<String>,
    pub(super) deadline: Instant,
    pub(super) stall_timeout: Duration,
    pub(super) record: GuardrailRecord,
}

impl ResultCheck {
    /// Buffers `upstream` up to the JSON-RPC response of this call or
    /// `MAX_MCP_RESPONSE_BYTES` and checks it. A `format` of `None` is unreadable.
    async fn check(
        &self,
        upstream: reqwest::Response,
        format: Option<ResponseFormat>,
    ) -> GuardedStreamOutcome {
        let upstream = if format.is_some() {
            end_after_json_rpc_response(
                upstream,
                self.request_id.clone(),
                Arc::clone(self.guardrails.memory_budget()),
                self.cpu.clone(),
            )
        } else {
            upstream
        };
        let params = GuardedStreamParams {
            format,
            max_bytes: MAX_MCP_RESPONSE_BYTES,
            response_guardrails: &self.response_guardrails,
            memory_budget: self.guardrails.memory_budget(),
            deadline: self.deadline,
            stall_timeout: self.stall_timeout,
        };
        buffer_and_check_response(upstream, params, |format, chunks| {
            self.guardrails.check_payload(
                mcp_response_spec(self.response_node, format),
                &self.response_guardrails,
                &self.organization_id,
                chunks,
                &self.incoming_headers,
                self.correlation.observation(),
            )
        })
        .await
    }

    /// The server messages as they arrive, then the checked result.
    pub(super) fn into_live_stream(self, upstream: reqwest::Response) -> SseChunks {
        if !identity_encoding(upstream.headers()) {
            return Box::pin(
                stream::once(async move {
                    let outcome = self.check(upstream, None).await;
                    self.into_result_chunks(outcome)
                })
                .flatten(),
            );
        }
        let budget = Arc::clone(self.guardrails.memory_budget());
        let messages = ServerMessages::new(upstream, self.cpu.clone(), budget);
        Box::pin(
            stream::unfold(Some((messages, self)), |state| async move {
                let (mut messages, check) = state?;
                if let Some(chunks) = messages.next().await {
                    return Some((allowed_chunks(chunks), Some((messages, check))));
                }
                let outcome = check
                    .check(messages.into_rest(), Some(ResponseFormat::Sse))
                    .await;
                Some((check.into_result_chunks(outcome), None))
            })
            .flatten(),
        )
    }

    fn into_result_chunks(self, outcome: GuardedStreamOutcome) -> SseChunks {
        match outcome {
            GuardedStreamOutcome::Allowed {
                chunks,
                findings,
                body_reservation,
                guardrail_reservations,
            } => {
                self.record.record_findings(findings);
                let reservations = (body_reservation, guardrail_reservations);
                Box::pin(allowed_chunks(chunks).inspect(move |_| {
                    let _held = &reservations;
                }))
            }
            GuardedStreamOutcome::Passthrough {
                prefix,
                response,
                reservation,
                findings,
            } => {
                self.record.record_findings(findings);
                Box::pin(
                    allowed_chunks(prefix)
                        .chain(upstream_sse_chunks(response))
                        .inspect(move |_| {
                            let _held = &reservation;
                        }),
                )
            }
            GuardedStreamOutcome::Failed {
                cause, findings, ..
            } => {
                self.record.record_findings(findings);
                let error = match cause {
                    GuardedStreamFailure::Rejected(rejection) => {
                        let (origin, code) = (rejection.error_origin(), rejection.error_code());
                        self.record.record_error(origin, code);
                        self.correlation.observation().record_error(origin, code);
                        rejection_error(
                            self.request_id.as_ref(),
                            &rejection,
                            &self.server_name,
                            self.tool_name.as_deref(),
                        )
                    }
                    GuardedStreamFailure::Busy => {
                        self.correlation
                            .observation()
                            .record_error(ErrorOrigin::Gateway, "capacity");
                        jsonrpc_error(
                            self.request_id.as_ref().unwrap_or(&Value::Null),
                            JSONRPC_INTERNAL_ERROR,
                            "Gateway is at capacity",
                            None,
                        )
                    }
                    GuardedStreamFailure::UpstreamError(error) => {
                        return Box::pin(stream::once(async move { Err(error) }));
                    }
                };
                allowed_chunks(vec![Bytes::from(format!("data: {error}\n\n"))])
            }
        }
    }
}

fn allowed_chunks(chunks: Vec<Bytes>) -> SseChunks {
    Box::pin(stream::iter(chunks.into_iter().map(Ok)))
}
