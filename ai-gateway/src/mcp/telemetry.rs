use std::{
    sync::{Arc, Mutex, PoisonError},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use serde_json::{Value, value::RawValue};

use crate::{
    correlation::RequestCorrelation,
    guardrails::{Finding, Guardrail},
    observability::ErrorOrigin,
    resolution::{GatewayAttribution, IngestionMode, McpResolvedContext, McpServerTarget},
    telemetry::{
        DeliveryContext, McpCallFacts, McpObservationKind, McpObservationLevel, Telemetry,
    },
};

use super::protocol::ParsedMcpRequest;

struct PendingTelemetry {
    telemetry: Telemetry,
    delivery: DeliveryContext,
    observation_kind: McpObservationKind,
    server_id: String,
    server_name: String,
    is_virtual: bool,
    method: String,
    target_name: Option<String>,
    attribution: GatewayAttribution,
    request_id: String,
    ingestion_mode: IngestionMode,
    start_time_unix_ms: u64,
    input: Option<Box<RawValue>>,
    /// The raw input was withheld because a guardrail may rewrite it.
    needs_checked_input: bool,
}

#[derive(Default)]
struct GuardrailResults {
    findings: Vec<Finding>,
    error: Option<(ErrorOrigin, &'static str)>,
}

/// The guardrail results of one call. Clones share them, so a check that ends while
/// the response is already streaming still reaches the session's observation.
#[derive(Clone, Default)]
pub(super) struct GuardrailRecord(Arc<Mutex<GuardrailResults>>);

impl GuardrailRecord {
    pub(super) fn record_findings(&self, findings: Vec<Finding>) {
        self.update(|results| results.findings.extend(findings));
    }

    pub(super) fn record_error(&self, origin: ErrorOrigin, code: &'static str) {
        self.update(|results| results.error = Some((origin, code)));
    }

    fn take(&self) -> GuardrailResults {
        self.update(std::mem::take)
    }

    fn update<T>(&self, update: impl FnOnce(&mut GuardrailResults) -> T) -> T {
        update(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

pub(super) struct McpTelemetrySession {
    pending: Option<PendingTelemetry>,
    guardrails: GuardrailRecord,
    ingestion_mode: IngestionMode,
    started: Instant,
}

impl McpTelemetrySession {
    pub(super) fn start(
        telemetry: Option<Telemetry>,
        resolved: &McpResolvedContext,
        parsed: &mut ParsedMcpRequest,
        correlation: &mut RequestCorrelation,
    ) -> Self {
        let observation_kind = parsed.observation_kind();
        let delivery = observation_kind.and_then(|_| {
            DeliveryContext::from_mcp(
                resolved,
                &parsed.trace_headers,
                parsed.client_metadata.as_ref(),
            )
        });
        if let Some(delivery) = &delivery {
            correlation.record_generation(delivery.generation_ids());
        }
        let ingestion_mode = resolved.ingestion_mode();
        let captures_content = observation_kind.is_some() && ingestion_mode == IngestionMode::Full;
        let needs_checked_input = captures_content
            && parsed.method == "tools/call"
            && resolved
                .guardrails()
                .iter()
                .any(Guardrail::is_input_rewriting);
        let input = if captures_content && !needs_checked_input {
            parsed.take_params_for_telemetry()
        } else {
            parsed.drop_params_raw();
            None
        };
        let pending = match (telemetry, delivery, observation_kind) {
            (Some(telemetry), Some(delivery), Some(observation_kind)) => Some(PendingTelemetry {
                telemetry,
                delivery,
                observation_kind,
                server_id: resolved.server().id().to_owned(),
                server_name: resolved.server().name().to_owned(),
                is_virtual: matches!(resolved.server(), McpServerTarget::Virtual(_)),
                method: parsed.method.clone(),
                target_name: parsed.target_name.clone(),
                attribution: resolved.attribution().clone(),
                request_id: correlation.id().to_owned(),
                ingestion_mode,
                start_time_unix_ms: now_unix_ms(),
                input,
                needs_checked_input,
            }),
            _ => None,
        };
        Self {
            pending,
            guardrails: GuardrailRecord::default(),
            ingestion_mode,
            started: Instant::now(),
        }
    }

    pub(super) fn started(&self) -> Instant {
        self.started
    }

    pub(super) fn is_full_ingestion(&self) -> bool {
        self.ingestion_mode == IngestionMode::Full
    }

    pub(super) fn is_active(&self) -> bool {
        self.pending.is_some()
    }

    pub(super) fn is_checked_input_needed(&self) -> bool {
        self.pending
            .as_ref()
            .is_some_and(|pending| pending.needs_checked_input)
    }

    pub(super) fn set_input(&mut self, input: Option<Box<RawValue>>) {
        if let Some(pending) = &mut self.pending {
            pending.input = input;
        }
    }

    pub(super) fn guardrails(&self) -> &GuardrailRecord {
        &self.guardrails
    }

    pub(super) fn finish(
        mut self,
        http_status: Option<u16>,
        level: McpObservationLevel,
        error_message: Option<String>,
        output: Option<Value>,
    ) {
        self.emit(http_status, level, error_message, output);
    }

    fn emit(
        &mut self,
        http_status: Option<u16>,
        level: McpObservationLevel,
        error_message: Option<String>,
        output: Option<Value>,
    ) {
        let Some(pending) = self.pending.take() else {
            return;
        };
        let guardrails = self.guardrails.take();
        let duration_ms = u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX);
        let facts = McpCallFacts {
            server_id: pending.server_id,
            server_name: pending.server_name,
            is_virtual: pending.is_virtual,
            method: pending.method,
            target_name: pending.target_name,
            observation_kind: pending.observation_kind,
            attribution: pending.attribution,
            request_id: pending.request_id,
            ingestion_mode: pending.ingestion_mode,
            start_time_unix_ms: pending.start_time_unix_ms,
            duration_ms,
            http_status,
            level,
            error_message,
            input: pending.input,
            output,
            guardrails: guardrails.findings,
            guardrail_error: guardrails.error,
        };
        pending.telemetry.record_mcp(pending.delivery, facts);
    }
}

impl Drop for McpTelemetrySession {
    fn drop(&mut self) {
        // Records client disconnect when the handler future is dropped mid-call.
        self.emit(
            None,
            McpObservationLevel::Warning,
            Some("Client disconnected before the MCP server responded".to_owned()),
            None,
        );
    }
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| u64::try_from(duration.as_millis()).ok())
        .unwrap_or(0)
}
