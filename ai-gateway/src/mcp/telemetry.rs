use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde_json::{Value, value::RawValue};

use crate::{
    correlation::RequestCorrelation,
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
}

pub(super) struct McpTelemetrySession {
    pending: Option<PendingTelemetry>,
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
        let delivery = observation_kind
            .and_then(|_| DeliveryContext::from_mcp(resolved, &parsed.trace_headers));
        if let Some(delivery) = &delivery {
            correlation.record_generation(delivery.generation_ids());
        }
        let ingestion_mode = resolved.ingestion_mode();
        let input = if observation_kind.is_some() && ingestion_mode == IngestionMode::Full {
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
            }),
            _ => None,
        };
        Self {
            pending,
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
