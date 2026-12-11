use std::time::{Instant, SystemTime, UNIX_EPOCH};

use serde_json::Value;

use crate::{
    correlation::RequestCorrelation,
    resolution::{IngestionMode, McpResolvedContext},
    telemetry::{DeliveryContext, McpCallFacts, McpObservationKind, Telemetry},
};

use super::protocol::ParsedMcpRequest;

pub(super) struct McpTelemetrySession {
    telemetry: Option<Telemetry>,
    delivery: Option<DeliveryContext>,
    observation_kind: Option<McpObservationKind>,
    server_id: String,
    server_name: String,
    method: String,
    target_name: Option<String>,
    organization_id: String,
    api_key_id: String,
    request_id: String,
    ingestion_mode: IngestionMode,
    start_time_unix_ms: u64,
    started: Instant,
    input: Option<Value>,
}

impl McpTelemetrySession {
    pub(super) fn start(
        telemetry: Option<Telemetry>,
        resolved: &McpResolvedContext,
        parsed: &ParsedMcpRequest,
        correlation: &mut RequestCorrelation,
    ) -> Self {
        let observation_kind = parsed.observation_kind();
        let delivery = observation_kind
            .and_then(|_| DeliveryContext::from_mcp(resolved, &parsed.trace_headers));
        if let Some(delivery) = &delivery {
            correlation.record_generation(delivery.generation_ids());
        }
        let input =
            if observation_kind.is_some() && resolved.ingestion_mode() == IngestionMode::Full {
                parsed.parse_params_for_telemetry()
            } else {
                None
            };
        Self {
            telemetry,
            delivery,
            observation_kind,
            server_id: resolved.server().id().to_owned(),
            server_name: resolved.server().name().to_owned(),
            method: parsed.method.clone(),
            target_name: parsed.target_name.clone(),
            organization_id: resolved.attribution().organization_id().as_str().to_owned(),
            api_key_id: resolved.attribution().api_key_id().to_owned(),
            request_id: correlation.id().to_owned(),
            ingestion_mode: resolved.ingestion_mode(),
            start_time_unix_ms: now_unix_ms(),
            started: Instant::now(),
            input,
        }
    }

    pub(super) fn started(&self) -> Instant {
        self.started
    }

    pub(super) fn finish(
        self,
        http_status: Option<u16>,
        is_error: bool,
        error_message: Option<String>,
        output: Option<Value>,
    ) {
        let (Some(telemetry), Some(delivery), Some(observation_kind)) =
            (self.telemetry, self.delivery, self.observation_kind)
        else {
            return;
        };
        let duration_ms = u64::try_from(self.started.elapsed().as_millis()).unwrap_or(u64::MAX);
        let facts = McpCallFacts {
            server_id: self.server_id,
            server_name: self.server_name,
            method: self.method,
            target_name: self.target_name,
            observation_kind,
            organization_id: self.organization_id,
            api_key_id: self.api_key_id,
            request_id: self.request_id,
            ingestion_mode: self.ingestion_mode,
            start_time_unix_ms: self.start_time_unix_ms,
            duration_ms,
            http_status,
            is_error,
            error_message,
            input: self.input,
            output,
        };
        telemetry.record_mcp(delivery, facts);
    }
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|duration| u64::try_from(duration.as_millis()).ok())
        .unwrap_or(0)
}
