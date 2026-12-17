//! Owned facts at the capture/telemetry boundary. Content and usage remain native JSON.
use serde::Serialize;
use serde_json::{Map, Value, value::RawValue};

use crate::resolution::ApiFormat;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RelayOutcome {
    Eof,
    Cancelled,
    Timeout,
    TransportError,
}

impl RelayOutcome {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Eof => "eof",
            Self::Cancelled => "cancelled",
            Self::Timeout => "timeout",
            Self::TransportError => "transport_error",
        }
    }

    /// A cancellation is the caller hanging up, so it is not a failure.
    pub(crate) fn is_failure(self) -> bool {
        matches!(self, Self::Timeout | Self::TransportError)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum InputOmissionReason {
    SizeLimit,
    ContentEncoding,
    RecordLimit,
    TelemetryBuffer,
    /// Refused before an active `REDACT` or `ENFORCE` guardrail could rewrite the input.
    Guardrail,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct InputOmission {
    pub reason: InputOmissionReason,
    pub body_bytes: usize,
}

/// A request the gateway refused before it reached the provider.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct GatewayRejection {
    /// The HTTP status the caller received.
    pub status: u16,
    #[serde(skip)]
    pub origin: crate::observability::ErrorOrigin,
    /// The bounded `error.reason` of the gateway's own request telemetry.
    pub reason: &'static str,
    pub message: String,
}

#[derive(Serialize)]
pub(crate) struct InferenceFacts {
    pub api_format: ApiFormat,
    pub start_time_unix_ms: u128,
    pub duration_ms: u128,
    pub first_byte_ms: Option<u128>,
    pub completion_start_ms: Option<u128>,
    pub http_status: Option<u16>,
    pub retry_after_ms: Option<u64>,
    pub upstream_model: Option<String>,
    pub request_body_bytes: usize,
    pub response_body_bytes: u64,
    pub metadata: Value,
    pub outcome: RelayOutcome,
    /// The caller left before the response, which the gateway still read to its end.
    pub client_disconnected: bool,
    /// `usage_details` holds the gateway's estimate for counts the provider never reported.
    pub usage_estimated: bool,
    /// What a spend-limited key was charged, priced from the model's tiers. The
    /// generation carries it so Langfuse stores the amount the limit counted.
    pub charged_cost_details: Option<crate::spend::UsageCostType>,
    /// Why a spend-limited request added no cost to its budget counters, if any.
    pub spend_uncharged_reason: Option<&'static str>,
    pub rejection: Option<GatewayRejection>,
    #[serde(flatten)]
    pub inference: ProviderFacts,
}

/// Provider adapters fill this common envelope without translating native payloads.
#[derive(Clone, Default, Serialize)]
pub(crate) struct ProviderFacts {
    pub model: Option<String>,
    pub requested_model: Option<String>,
    pub model_parameters: Map<String, Value>,
    pub request_metadata: Map<String, Value>,
    pub error_message: Option<String>,
    pub usage_details: Option<Value>,
    /// The response's top-level `provider_metadata`, where gateways such as
    /// Vercel report what they billed when `usage` has no cost.
    pub provider_metadata: Option<Value>,
    pub input: Option<Box<RawValue>>,
    pub input_omission: Option<InputOmission>,
    pub output: Option<Value>,
    pub provider_response_id: Option<String>,
    pub provider_request_id: Option<String>,
    pub provider_status: Option<String>,
    pub input_complete: bool,
    pub output_complete: bool,
    pub capture_complete: bool,
}

#[cfg(test)]
impl ProviderFacts {
    pub(crate) fn input_json(&self) -> Option<Value> {
        self.input
            .as_ref()
            .map(|raw| serde_json::from_str(raw.get()).unwrap())
    }
}
