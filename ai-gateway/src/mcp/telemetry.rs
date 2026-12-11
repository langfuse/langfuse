use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value, value::RawValue};

use crate::{
    correlation::RequestCorrelation,
    resolution::{IngestionMode, McpResolvedContext, MetadataValue},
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
    method: String,
    target_name: Option<String>,
    organization_id: String,
    api_key_id: String,
    key_name: Option<String>,
    key_owner_user_id: Option<String>,
    key_owner_name: Option<String>,
    key_owner_email: Option<String>,
    key_metadata: Map<String, Value>,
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
            (Some(telemetry), Some(delivery), Some(observation_kind)) => {
                let attribution = resolved.attribution();
                let key_metadata = attribution
                    .key_metadata()
                    .iter()
                    .map(|(key, value)| (key.clone(), metadata_value_to_json(value)))
                    .collect();
                Some(PendingTelemetry {
                    telemetry,
                    delivery,
                    observation_kind,
                    server_id: resolved.server().id().to_owned(),
                    server_name: resolved.server().name().to_owned(),
                    method: parsed.method.clone(),
                    target_name: parsed.target_name.clone(),
                    organization_id: attribution.organization_id().as_str().to_owned(),
                    api_key_id: attribution.api_key_id().to_owned(),
                    key_name: attribution.key_name().map(str::to_owned),
                    key_owner_user_id: attribution.user_id().map(str::to_owned),
                    key_owner_name: attribution.user_name().map(str::to_owned),
                    key_owner_email: attribution.user_email().map(str::to_owned),
                    key_metadata,
                    request_id: correlation.id().to_owned(),
                    ingestion_mode,
                    start_time_unix_ms: now_unix_ms(),
                    input,
                })
            }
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
            method: pending.method,
            target_name: pending.target_name,
            observation_kind: pending.observation_kind,
            organization_id: pending.organization_id,
            api_key_id: pending.api_key_id,
            key_name: pending.key_name,
            key_owner_user_id: pending.key_owner_user_id,
            key_owner_name: pending.key_owner_name,
            key_owner_email: pending.key_owner_email,
            key_metadata: pending.key_metadata,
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

fn metadata_value_to_json(value: &MetadataValue) -> Value {
    match value {
        MetadataValue::String(text) => Value::String(text.clone()),
        MetadataValue::Number(number) => Value::Number(number.clone()),
        MetadataValue::Bool(flag) => Value::Bool(*flag),
    }
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| u64::try_from(duration.as_millis()).ok())
        .unwrap_or(0)
}
