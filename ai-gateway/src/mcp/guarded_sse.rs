//! Relays an SSE response whose events are guarded one by one. Progress and
//! questions carry none of the checked fields, so they pass as they arrive: a
//! server that waits for an answer only sends its result after it.

use std::{collections::VecDeque, pin::Pin, sync::Arc};

use axum::{body::Bytes, http::HeaderMap};
use futures_util::{Stream, StreamExt, stream};
use serde_json::Value;

use crate::{
    correlation::RequestCorrelation,
    guardrails::{
        BlockReason, Guardrail, GuardrailRejection, Guardrails, PayloadSpec,
        fail_closed_response_outcome,
    },
    inference::MemoryReservation,
    observability::ErrorOrigin,
    transport::{ProviderError, identity_encoding},
};

use super::{
    errors::JSONRPC_INTERNAL_ERROR,
    guardrails::rejection_error,
    protocol::jsonrpc_error,
    proxy::MAX_MCP_RESPONSE_BYTES,
    sse::{CompletedSseEvent, SseEventFramer, upstream_sse_chunks},
    telemetry::GuardrailRecord,
};

type SseChunk = Result<Bytes, ProviderError>;
type SseChunks = Pin<Box<dyn Stream<Item = SseChunk> + Send>>;

/// Everything needed to check events after the response head was sent.
pub(super) struct EventCheck {
    pub(super) guardrails: Guardrails,
    pub(super) response_guardrails: Vec<Guardrail>,
    pub(super) spec: PayloadSpec,
    pub(super) organization_id: String,
    pub(super) incoming_headers: HeaderMap,
    pub(super) correlation: RequestCorrelation,
    pub(super) request_id: Option<Value>,
    pub(super) server_name: String,
    pub(super) tool_name: Option<String>,
    pub(super) record: GuardrailRecord,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Check,
    /// Only `log` guardrails apply and the body cannot be checked.
    Relay,
    Ended,
}

struct GuardedSse {
    check: EventCheck,
    upstream: SseChunks,
    framer: SseEventFramer,
    pending: VecDeque<CompletedSseEvent>,
    mode: Mode,
}

/// A redacted event with the memory it was charged.
struct RedactedEvent {
    bytes: Bytes,
    _reservations: Vec<MemoryReservation>,
}

impl AsRef<[u8]> for RedactedEvent {
    fn as_ref(&self) -> &[u8] {
        &self.bytes
    }
}

pub(super) fn guarded_sse_chunks(check: EventCheck, upstream: reqwest::Response) -> SseChunks {
    let readable = identity_encoding(upstream.headers());
    let framer = SseEventFramer::new(Arc::clone(check.guardrails.memory_budget()));
    let mut guarded = GuardedSse {
        check,
        upstream: Box::pin(upstream_sse_chunks(upstream)),
        framer,
        pending: VecDeque::new(),
        mode: Mode::Check,
    };
    let refused = if readable {
        None
    } else {
        guarded.stop_checking(BlockReason::Unreadable)
    };
    Box::pin(
        stream::iter(refused.map(Ok)).chain(stream::unfold(guarded, |mut guarded| async move {
            guarded.next().await.map(|chunk| (chunk, guarded))
        })),
    )
}

impl GuardedSse {
    async fn next(&mut self) -> Option<SseChunk> {
        loop {
            if let Some(event) = self.pending.pop_front() {
                if self.mode == Mode::Relay {
                    return Some(Ok(Bytes::from_owner(event)));
                }
                return Some(Ok(self.check_event(event).await));
            }
            if self.mode == Mode::Ended {
                return None;
            }
            let chunk = match self.upstream.next().await {
                Some(Ok(chunk)) => chunk,
                Some(Err(error)) => return Some(Err(error)),
                None => {
                    self.mode = Mode::Ended;
                    if self.framer.finish(&mut self.pending).is_err() {
                        return Some(Ok(self.end_with_capacity_error()));
                    }
                    continue;
                }
            };
            if self.mode == Mode::Relay {
                return Some(Ok(chunk));
            }
            let event_bytes = self.framer.unfinished().len().saturating_add(chunk.len());
            if event_bytes > MAX_MCP_RESPONSE_BYTES {
                if let Some(refused) = self.stop_checking(BlockReason::InputTooLarge) {
                    return Some(Ok(refused));
                }
                // What was held goes out first, then this chunk.
                if self.framer.finish(&mut self.pending).is_err() {
                    return Some(Ok(self.end_with_capacity_error()));
                }
                let rest = std::mem::replace(&mut self.upstream, Box::pin(stream::empty()));
                self.upstream = Box::pin(stream::iter([Ok(chunk)]).chain(rest));
            } else if self.framer.push(&chunk, &mut self.pending).is_err() {
                return Some(Ok(self.end_with_capacity_error()));
            }
        }
    }

    async fn check_event(&mut self, event: CompletedSseEvent) -> Bytes {
        let event = Bytes::from_owner(event);
        let check = &self.check;
        let checked = check
            .guardrails
            .check_payload(
                check.spec,
                &check.response_guardrails,
                &check.organization_id,
                vec![event.clone()],
                &check.incoming_headers,
                check.correlation.observation(),
            )
            .await;
        let Ok(outcome) = checked else {
            return self.end_with_capacity_error();
        };
        let rejection = outcome.rejection();
        let (findings, redacted, reservations) = outcome.into_response_parts();
        check.record.record_findings(findings);
        if let Some(rejection) = rejection {
            return self.reject(&rejection);
        }
        redacted.map_or(event, |bytes| {
            Bytes::from_owner(RedactedEvent {
                bytes,
                _reservations: reservations,
            })
        })
    }

    /// Ends the stream with the returned error, or relays the rest unchecked when no
    /// guardrail enforces.
    fn stop_checking(&mut self, reason: BlockReason) -> Option<Bytes> {
        let outcome = fail_closed_response_outcome(&self.check.response_guardrails, reason);
        let rejection = outcome.rejection();
        self.check.record.record_findings(outcome.into_findings());
        self.mode = Mode::Relay;
        rejection.map(|rejection| self.reject(&rejection))
    }

    fn reject(&mut self, rejection: &GuardrailRejection) -> Bytes {
        let (origin, code) = (rejection.error_origin(), rejection.error_code());
        // Marks the trace as blocked, so capacity errors must not be recorded here.
        self.check.record.record_error(origin, code);
        let error = rejection_error(
            self.check.request_id.as_ref(),
            rejection,
            &self.check.server_name,
            self.check.tool_name.as_deref(),
        );
        self.end_with(origin, code, &error)
    }

    fn end_with_capacity_error(&mut self) -> Bytes {
        let error = jsonrpc_error(
            self.check.request_id.as_ref().unwrap_or(&Value::Null),
            JSONRPC_INTERNAL_ERROR,
            "Gateway is at capacity",
            None,
        );
        self.end_with(ErrorOrigin::Gateway, "capacity", &error)
    }

    fn end_with(&mut self, origin: ErrorOrigin, code: &'static str, error: &Value) -> Bytes {
        self.check
            .correlation
            .observation()
            .record_error(origin, code);
        self.pending.clear();
        self.mode = Mode::Ended;
        Bytes::from(format!("data: {error}\n\n"))
    }
}
