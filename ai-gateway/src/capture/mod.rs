mod anthropic_messages;
mod estimate;
mod facts;
mod openai_chat_completions;
mod openai_decisions;
mod openai_embeddings;
mod openai_responses;
mod response;
mod sse;

use std::{
    collections::BTreeMap,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::http::{HeaderMap, header};
use serde_json::{Map, Value, json, value::RawValue};
use tokio::time::Instant;

use crate::{
    correlation::RequestCorrelation,
    resolution::{
        ApiFormat, IngestionMode, MetadataValue, ProviderConnection, ResolvedRequestContext,
        TargetRequestConfig,
    },
    telemetry, transport,
};
use anthropic_messages::AnthropicMessagesCapture;
use estimate::TokenEstimate;
pub(crate) use facts::ProviderFacts;
pub(crate) use facts::{
    GatewayRejection, InferenceFacts, InputOmission, InputOmissionReason, RelayOutcome,
};
use openai_chat_completions::OpenAiChatCompletionsCapture;
use openai_decisions::OpenAiDecisionsCapture;
use openai_embeddings::OpenAiEmbeddingsCapture;
use openai_responses::OpenAiResponsesCapture;

pub(crate) const MAX_INPUT_CAPTURE_BYTES: usize = 5 * 1024 * 1024;
pub(crate) const MAX_OUTPUT_CAPTURE_BYTES: usize = 1024 * 1024;
/// Largest JSON body or single SSE event read for usage of a request charged to
/// spend limits. Usage can sit next to a large output, such as a base64 image in a
/// completed Responses event, so this is larger than the output kept for telemetry.
/// Other requests read up to `MAX_OUTPUT_CAPTURE_BYTES`, which the fixed request
/// overhead reservation covers; a charged one reserves the rest only once a body
/// or event outgrows it.
pub(crate) const MAX_RESPONSE_PARSE_BYTES: usize = 8 * 1024 * 1024;

/// Reserves the memory for a response parse past `MAX_OUTPUT_CAPTURE_BYTES`, held
/// until the execution ends; `None` when the shared budget cannot cover it.
pub(crate) type ResponseParseGrowth =
    Box<dyn FnOnce() -> Option<Box<dyn Send + Sync>> + Send + Sync>;
const MAX_ITEMS: usize = 256;
/// Matches Web's `MAX_GATEWAY_USER_GROUPS` so per-span metadata stays bounded.
const MAX_USER_GROUPS: usize = 64;
const MAX_FACT_STRING: usize = 512;
const MAX_PROJECTED_BYTES: usize = 64 * 1024;

enum ProtocolCapture {
    OpenAiResponses(OpenAiResponsesCapture),
    OpenAiChatCompletions(OpenAiChatCompletionsCapture),
    OpenAiDecisions(OpenAiDecisionsCapture),
    OpenAiEmbeddings(OpenAiEmbeddingsCapture),
    AnthropicMessages(AnthropicMessagesCapture),
}

impl ProtocolCapture {
    fn new(
        api_format: ApiFormat,
        headers: &HeaderMap,
        input: RequestInput,
        mode: IngestionMode,
    ) -> Self {
        let request = RawRequest::from_input(headers, input);
        match api_format {
            ApiFormat::OpenAiResponses => {
                Self::OpenAiResponses(OpenAiResponsesCapture::new(request, mode))
            }
            ApiFormat::OpenAiChatCompletions => {
                Self::OpenAiChatCompletions(OpenAiChatCompletionsCapture::new(request, mode))
            }
            ApiFormat::OpenAiDecisions => {
                Self::OpenAiDecisions(OpenAiDecisionsCapture::new(request, mode))
            }
            ApiFormat::OpenAiEmbeddings => {
                Self::OpenAiEmbeddings(OpenAiEmbeddingsCapture::new(request, mode))
            }
            ApiFormat::AnthropicMessages => {
                Self::AnthropicMessages(AnthropicMessagesCapture::new(request, mode))
            }
        }
    }

    fn api_format(&self) -> ApiFormat {
        match self {
            Self::OpenAiResponses(_) => ApiFormat::OpenAiResponses,
            Self::OpenAiChatCompletions(_) => ApiFormat::OpenAiChatCompletions,
            Self::OpenAiDecisions(_) => ApiFormat::OpenAiDecisions,
            Self::OpenAiEmbeddings(_) => ApiFormat::OpenAiEmbeddings,
            Self::AnthropicMessages(_) => ApiFormat::AnthropicMessages,
        }
    }

    fn facts(&self) -> &ProviderFacts {
        match self {
            Self::OpenAiResponses(capture) => &capture.facts,
            Self::OpenAiChatCompletions(capture) => &capture.facts,
            Self::OpenAiDecisions(capture) => &capture.facts,
            Self::OpenAiEmbeddings(capture) => &capture.facts,
            Self::AnthropicMessages(capture) => &capture.facts,
        }
    }

    fn facts_mut(&mut self) -> &mut ProviderFacts {
        match self {
            Self::OpenAiResponses(capture) => &mut capture.facts,
            Self::OpenAiChatCompletions(capture) => &mut capture.facts,
            Self::OpenAiDecisions(capture) => &mut capture.facts,
            Self::OpenAiEmbeddings(capture) => &mut capture.facts,
            Self::AnthropicMessages(capture) => &mut capture.facts,
        }
    }

    fn record_response(&mut self, headers: &HeaderMap) {
        let api_format = self.api_format();
        self.facts_mut().provider_request_id =
            transport::provider_request_id(headers, api_format).map(str::to_owned);
        match self {
            Self::OpenAiResponses(capture) => capture.record_response(headers),
            Self::OpenAiChatCompletions(capture) => capture.record_response(headers),
            Self::OpenAiDecisions(capture) => capture.record_response(headers),
            Self::OpenAiEmbeddings(capture) => capture.record_response(headers),
            Self::AnthropicMessages(capture) => capture.record_response(headers),
        }
    }

    fn push_bytes(&mut self, bytes: &[u8], parse_limit: usize) -> bool {
        match self {
            Self::OpenAiResponses(capture) => capture.push_bytes(bytes, parse_limit),
            Self::OpenAiChatCompletions(capture) => capture.push_bytes(bytes, parse_limit),
            Self::OpenAiDecisions(capture) => capture.push_bytes(bytes, parse_limit),
            Self::OpenAiEmbeddings(capture) => capture.push_bytes(bytes),
            Self::AnthropicMessages(capture) => capture.push_bytes(bytes, parse_limit),
        }
    }

    /// Bytes of the JSON body or the SSE event being read.
    fn buffered_len(&self) -> usize {
        match self {
            Self::OpenAiResponses(capture) => capture.body.buffered_len(),
            Self::OpenAiChatCompletions(capture) => capture.body.buffered_len(),
            Self::OpenAiDecisions(capture) => capture.body.buffered_len(),
            Self::OpenAiEmbeddings(_) => 0,
            Self::AnthropicMessages(capture) => capture.body.buffered_len(),
        }
    }

    fn end_body(&mut self) {
        match self {
            Self::OpenAiResponses(capture) => capture.end_body(),
            Self::OpenAiChatCompletions(capture) => capture.end_body(),
            Self::OpenAiDecisions(capture) => capture.end_body(),
            Self::OpenAiEmbeddings(capture) => capture.end_body(),
            Self::AnthropicMessages(capture) => capture.end_body(),
        }
    }

    /// Estimates what a stream that ended before its final usage event never
    /// reported, as the provider still bills it. A provider-reported failure is
    /// not estimated.
    fn complete_stream_usage(&mut self, input: Option<&TokenEstimate>) -> bool {
        if self.facts_mut().provider_status.as_deref() == Some("failed") {
            return false;
        }
        match self {
            Self::OpenAiResponses(capture) => capture.complete_stream_usage(input),
            Self::OpenAiChatCompletions(capture) => capture.complete_stream_usage(input),
            Self::AnthropicMessages(capture) => capture.complete_stream_usage(input),
            Self::OpenAiDecisions(_) | Self::OpenAiEmbeddings(_) => false,
        }
    }

    fn into_facts(self) -> (ApiFormat, ProviderFacts) {
        let api_format = self.api_format();
        let facts = match self {
            Self::OpenAiResponses(capture) => capture.into_facts(),
            Self::OpenAiChatCompletions(capture) => capture.into_facts(),
            Self::OpenAiDecisions(capture) => capture.into_facts(),
            Self::OpenAiEmbeddings(capture) => capture.into_facts(),
            Self::AnthropicMessages(capture) => capture.into_facts(),
        };
        (api_format, facts)
    }

    fn client_metadata(&self) -> Option<&Map<String, Value>> {
        match self {
            Self::OpenAiResponses(capture) => capture.client_metadata(),
            Self::OpenAiChatCompletions(_)
            | Self::OpenAiDecisions(_)
            | Self::OpenAiEmbeddings(_)
            | Self::AnthropicMessages(_) => None,
        }
    }
}

/// Where requests in `api_format` carry the conversation, for input guardrails.
pub(crate) fn request_spec(api_format: ApiFormat) -> &'static crate::guardrails::spec::RequestSpec {
    match api_format {
        ApiFormat::OpenAiChatCompletions => &openai_chat_completions::REQUEST,
        ApiFormat::OpenAiResponses => &openai_responses::REQUEST,
        ApiFormat::AnthropicMessages => &anthropic_messages::REQUEST,
        ApiFormat::OpenAiEmbeddings => &openai_embeddings::REQUEST,
        ApiFormat::OpenAiDecisions => &openai_decisions::REQUEST,
    }
}

/// Where an API format's responses carry model text, for output guardrails.
pub(crate) fn response_spec(
    api_format: ApiFormat,
) -> Option<&'static crate::guardrails::spec::ResponseSpec> {
    match api_format {
        ApiFormat::OpenAiChatCompletions => Some(&openai_chat_completions::RESPONSE),
        ApiFormat::AnthropicMessages => Some(&anthropic_messages::RESPONSE),
        ApiFormat::OpenAiResponses => Some(&openai_responses::RESPONSE),
        // Decisions and Embeddings routes skip response guardrails in `Route::evaluates_response_guardrails`;
        // fail closed if invoked directly.
        ApiFormat::OpenAiDecisions | ApiFormat::OpenAiEmbeddings => None,
    }
}

const FAST_TIERS: &[&str] = &["fast", "priority", "ultrafast"];
const FAST_SPEED: &[&str] = &["fast"];
const FAST_MODE_RULES: &[crate::policy_limits::Rule] = &[
    (
        &[&["service_tier"]],
        crate::policy_limits::Check::FastMode(FAST_TIERS),
    ),
    (
        &[&["speed"]],
        crate::policy_limits::Check::FastMode(FAST_SPEED),
    ),
];

/// Where requests on `route` carry reasoning and fast-mode parameters, for policy limits.
pub(crate) fn policy_limit_rules(
    route: crate::providers::Route,
) -> &'static [&'static [crate::policy_limits::Rule]] {
    use crate::providers::Route;
    match route {
        Route::OpenAiChatCompletions => &[
            FAST_MODE_RULES,
            openai_responses::POLICY_LIMIT_RULES,
            openai_chat_completions::POLICY_LIMIT_RULES,
        ],
        Route::OpenAiResponses | Route::OpenAiResponsesCompact => {
            &[FAST_MODE_RULES, openai_responses::POLICY_LIMIT_RULES]
        }
        Route::AnthropicMessages => &[FAST_MODE_RULES, anthropic_messages::POLICY_LIMIT_RULES],
        Route::OpenAiDecisions | Route::OpenAiEmbeddings | Route::AnthropicCountTokens => &[],
    }
}

/// Whether capture parsed the request body's top-level members.
#[derive(Clone, Copy)]
enum BodyParseState {
    Parsed,
    Omitted,
}

/// Owned before dispatch and moved into the response body. Drop also covers a
/// cancelled provider future before response headers have arrived.
pub(crate) struct ExecutionCapture {
    span: tracing::Span,
    protocol: Option<ProtocolCapture>,
    /// Lazy snapshot of caller `model_parameters`, taken before the first
    /// per-target parameter override so later fallback attempts start clean.
    base_model_parameters: Option<Map<String, Value>>,
    started: Instant,
    start_time_unix_ms: u128,
    first_byte_ms: Option<u128>,
    completion_start_ms: Option<u128>,
    http_status: Option<u16>,
    retry_after_ms: Option<u64>,
    request_body_bytes: usize,
    request_text: Option<TokenEstimate>,
    response_body_bytes: u64,
    metadata: Value,
    provider_model: Option<String>,
    delivery: Option<(telemetry::Telemetry, telemetry::DeliveryContext)>,
    spend_limits: Option<crate::spend::SpendRecording>,
    /// Largest JSON body or single SSE event read from the response.
    response_parse_limit: usize,
    parse_growth: Option<ResponseParseGrowth>,
    parse_reservation: Option<Box<dyn Send + Sync>>,
    rejection: Option<GatewayRejection>,
    suppress_input: bool,
    suppress_output: bool,
    /// The caller left before the response; the execution still ran to its end.
    client_disconnected: bool,
    body_parse_state: BodyParseState,
}

impl ExecutionCapture {
    pub(crate) fn unobserved() -> Self {
        Self {
            span: tracing::Span::current(),
            protocol: None,
            base_model_parameters: None,
            started: Instant::now(),
            start_time_unix_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis(),
            first_byte_ms: None,
            completion_start_ms: None,
            http_status: None,
            retry_after_ms: None,
            request_body_bytes: 0,
            request_text: None,
            response_body_bytes: 0,
            metadata: json!({}),
            provider_model: None,
            delivery: None,
            spend_limits: None,
            response_parse_limit: MAX_OUTPUT_CAPTURE_BYTES,
            parse_growth: None,
            parse_reservation: None,
            rejection: None,
            suppress_input: false,
            suppress_output: false,
            client_disconnected: false,
            body_parse_state: BodyParseState::Omitted,
        }
    }

    pub(crate) fn for_request(
        api_format: ApiFormat,
        context: &ResolvedRequestContext,
        headers: &HeaderMap,
        mut input: RequestInput,
    ) -> Self {
        let started = Instant::now();
        let request_body_bytes = input.body_bytes;
        let body_parse_state = if input.members.is_some() {
            BodyParseState::Parsed
        } else {
            BodyParseState::Omitted
        };
        let request_text = input.text.take();
        let start_time_unix_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let attribution = context.attribution();
        // Copy only attribution; never retain provider or ingestion credentials.
        // The entire resolver response, including key metadata, is bounded at 256 KiB.
        let key_metadata: Map<String, Value> = attribution
            .key_metadata()
            .iter()
            .map(|(key, value)| {
                let value = match value {
                    MetadataValue::String(value) => Value::String(value.clone()),
                    MetadataValue::Number(value) => Value::Number(value.clone()),
                    MetadataValue::Bool(value) => Value::Bool(*value),
                };
                (key.clone(), value)
            })
            .collect();
        let key_owner_groups: Vec<Value> = attribution
            .user_groups()
            .iter()
            .filter(|group| !group.id().is_empty())
            .take(MAX_USER_GROUPS)
            .map(|group| {
                json!({
                    "id": group.id(),
                    "name": truncated_string(group.name()),
                })
            })
            .collect();
        let span = tracing::Span::current();
        // Projecting the parsed members into the input is CPU-bound and scales with the body.
        let protocol = tracing::info_span!(
            "request.capture",
            otel.kind = "internal",
            http.request.body.size = i64::try_from(request_body_bytes).unwrap_or(i64::MAX)
        )
        .in_scope(|| ProtocolCapture::new(api_format, headers, input, context.ingestion_mode()));
        Self {
            span,
            protocol: Some(protocol),
            base_model_parameters: None,
            started,
            start_time_unix_ms,
            first_byte_ms: None,
            completion_start_ms: None,
            http_status: None,
            retry_after_ms: None,
            request_body_bytes,
            request_text,
            response_body_bytes: 0,
            metadata: json!({
                "organization_id": attribution.organization_id().as_str(),
                "key_id": attribution.key_id(),
                "key_name": attribution.key_name().map(truncated_string),
                "key_owner_user_id": attribution.user_id(),
                "key_owner_name": attribution.user_name().and_then(bounded_string),
                "key_owner_email": attribution.user_email().and_then(bounded_string),
                "key_owner_groups": key_owner_groups,
                "provider_connection_id": attribution.provider_connection_id(),
                "connection_name": context.connection().name().and_then(bounded_string),
                "provider": context.connection().provider().as_str(),
                "virtual_model": context
                    .routing_plan()
                    .map(|plan| format!("route:{}", plan.virtual_model.slug)),
                "key_metadata": key_metadata,
                "ingestion_mode": context.ingestion_mode().as_str(),
            }),
            provider_model: None,
            delivery: None,
            spend_limits: None,
            response_parse_limit: MAX_OUTPUT_CAPTURE_BYTES,
            parse_growth: None,
            parse_reservation: None,
            rejection: None,
            suppress_input: false,
            suppress_output: false,
            client_disconnected: false,
            body_parse_state,
        }
    }

    pub(crate) fn deliver_to(
        &mut self,
        telemetry: telemetry::Telemetry,
        context: &ResolvedRequestContext,
        headers: &HeaderMap,
        correlation: &mut RequestCorrelation,
    ) {
        let client_metadata = self
            .protocol
            .as_ref()
            .and_then(ProtocolCapture::client_metadata);
        let Some(delivery) =
            telemetry::DeliveryContext::from_resolved(context, headers, client_metadata)
        else {
            return;
        };
        correlation.record_generation(delivery.generation_ids());
        if let Some(metadata) = self.metadata.as_object_mut() {
            metadata.insert("request_id".into(), json!(correlation.id()));
            if let Some(client_id) = correlation.client_id() {
                metadata.insert("client_request_id".into(), json!(client_id));
            }
        }
        self.delivery = Some((telemetry, delivery));
    }

    /// A charged request parses responses up to `MAX_RESPONSE_PARSE_BYTES` to find
    /// their usage, growing its memory reservation once a body or event needs it.
    pub(crate) fn charge_on_finish(
        &mut self,
        spend_limits: Option<crate::spend::SpendRecording>,
        parse_growth: Option<ResponseParseGrowth>,
    ) {
        if let Some(recording) = &spend_limits {
            self.parse_growth = parse_growth;
            let group_limit_ids = recording.group_limit_ids();
            if !group_limit_ids.is_empty()
                && let Some(metadata) = self.metadata.as_object_mut()
            {
                metadata.insert("group_spend_limit_ids".into(), json!(group_limit_ids));
            }
        }
        self.spend_limits = spend_limits;
    }

    pub(crate) fn set_provider_model(&mut self, model: &str) {
        self.provider_model = bounded_string(model);
    }

    fn set_served_connection(&mut self, connection: &ProviderConnection) {
        self.provider_model = bounded_string(connection.provider_model());
        if let Some(metadata) = self.metadata.as_object_mut() {
            metadata.insert(
                "provider_connection_id".into(),
                Value::String(connection.id().to_owned()),
            );
            metadata.insert(
                "connection_name".into(),
                connection
                    .name()
                    .and_then(bounded_string)
                    .map_or(Value::Null, Value::String),
            );
            metadata.insert(
                "provider".into(),
                Value::String(connection.provider().as_str().to_owned()),
            );
        }
    }

    /// Starts a routing attempt with its own start timestamp and routing metadata.
    pub(crate) fn begin_attempt(&mut self, connection: &ProviderConnection, attempt_number: usize) {
        self.started = Instant::now();
        self.start_time_unix_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        self.set_served_connection(connection);
        if let Some(metadata) = self.metadata.as_object_mut() {
            metadata.insert("routing_attempt".into(), json!(attempt_number));
        }
    }

    /// Synchronizes captured `model_parameters` with a target's parameter edits
    /// so telemetry and spend-limit tier matching (e.g. `service_tier`, `speed`)
    /// reflect what was actually sent on this attempt without leaking across
    /// fallback targets.
    pub(crate) fn apply_target_params(&mut self, config: Option<&TargetRequestConfig>) {
        let has_edits = config.is_some_and(TargetRequestConfig::has_param_edits);
        if !has_edits && self.base_model_parameters.is_none() {
            return;
        }
        let Some(protocol) = &mut self.protocol else {
            return;
        };
        let base = self
            .base_model_parameters
            .get_or_insert_with(|| protocol.facts().model_parameters.clone());
        let mut effective = base.clone();
        if let Some(config) = config
            && has_edits
        {
            crate::providers::request_params::apply_param_edits_to_map(&mut effective, config);
        }
        protocol.facts_mut().model_parameters = effective;
    }

    pub(crate) fn generation_ids(&self) -> Option<crate::correlation::GenerationIds> {
        self.delivery
            .as_ref()
            .map(|(_, delivery)| delivery.generation_ids())
    }

    pub(crate) fn client_metadata(&self) -> Option<&Map<String, Value>> {
        self.protocol
            .as_ref()
            .and_then(ProtocolCapture::client_metadata)
    }

    pub(crate) fn body_was_parsed(&self) -> bool {
        matches!(self.body_parse_state, BodyParseState::Parsed)
    }

    pub(crate) fn session_id(&self) -> Option<&str> {
        self.delivery
            .as_ref()
            .and_then(|(_, delivery)| delivery.session_id())
    }

    /// Emits a generation for a failed intermediate fallback attempt under the
    /// same trace ID and immediately rotates the observation ID so any later
    /// attempt or terminal `finish`/`Drop` cannot overwrite this failed record.
    pub(crate) fn emit_failed_attempt(
        &mut self,
        outcome: RelayOutcome,
        http_status: Option<u16>,
        headers: Option<&HeaderMap>,
        abandoned_reason: Option<&'static str>,
    ) {
        // An intermediate attempt abandoned on timeout, TTFT timeout, or
        // transport error may have started billable upstream processing; record
        // an explicit uncharged reason before switching spend accounting to the
        // next candidate.
        if let Some(spend_limits) = &self.spend_limits {
            let reason = abandoned_reason.or_else(|| {
                http_status
                    .is_none()
                    .then_some(if outcome == RelayOutcome::Timeout {
                        "attempt_timeout"
                    } else {
                        "attempt_transport_error"
                    })
            });
            if let Some(reason) = reason {
                spend_limits.record_abandoned_attempt(reason);
            }
        }
        let Some((telemetry, delivery)) = &mut self.delivery else {
            return;
        };
        let Some(protocol) = &self.protocol else {
            return;
        };
        let api_format = protocol.api_format();
        let source = protocol.facts();
        // Omit full request input/output on intermediate failed attempts so a
        // multi-step outage cannot multiply 5 MiB payloads in the shared
        // telemetry buffer; the final generation carries the full input.
        let inference = ProviderFacts {
            model: source.model.clone(),
            requested_model: source.requested_model.clone(),
            model_parameters: source.model_parameters.clone(),
            request_metadata: source.request_metadata.clone(),
            provider_request_id: headers
                .and_then(|headers| transport::provider_request_id(headers, api_format))
                .map(str::to_owned),
            ..ProviderFacts::default()
        };
        let facts = InferenceFacts {
            api_format,
            start_time_unix_ms: self.start_time_unix_ms,
            duration_ms: self.started.elapsed().as_millis(),
            first_byte_ms: None,
            completion_start_ms: None,
            http_status,
            retry_after_ms: headers.and_then(retry_after_ms),
            upstream_model: self.provider_model.clone(),
            request_body_bytes: self.request_body_bytes,
            response_body_bytes: 0,
            metadata: self.metadata.clone(),
            outcome,
            client_disconnected: false,
            charged_cost_details: None,
            usage_estimated: false,
            rejection: None,
            inference,
        };
        let span = self.span.clone();
        let _entered = span.enter();
        telemetry::debug_record(&facts);
        telemetry.record(delivery.clone(), facts);
        *delivery = delivery.for_next_attempt();
    }

    pub(crate) fn update_spend_target(
        &mut self,
        provider: crate::resolution::Provider,
        pricing: Option<&crate::resolution::ModelPricing>,
    ) {
        if let Some(spend_limits) = &mut self.spend_limits {
            spend_limits.set_served_target(provider, pricing);
        }
    }

    /// Appends matched guardrails to the generation's metadata, by id, action
    /// and location, so request and response findings compose cleanly.
    pub(crate) fn record_guardrails(&mut self, guardrails: &[crate::guardrails::Finding]) {
        if guardrails.is_empty() {
            return;
        }
        let Some(metadata) = self.metadata.as_object_mut() else {
            return;
        };
        let Value::Array(mut next) = json!(guardrails) else {
            return;
        };
        match metadata.get_mut("guardrails") {
            Some(Value::Array(existing)) => existing.append(&mut next),
            _ => {
                metadata.insert("guardrails".into(), Value::Array(next));
            }
        }
    }

    /// Marks the execution rejected after upstream execution (e.g. a response
    /// guardrail block) so `finish` still records upstream usage and charges spend.
    pub(crate) fn record_rejection(&mut self, rejection: GatewayRejection) {
        self.rejection = Some(rejection);
    }

    /// Drops captured request input while preserving requested model, parameters,
    /// and request metadata so refused requests on keys with `REDACT`/`ENFORCE`
    /// guardrails do not persist unredacted input in FULL ingestion.
    pub(crate) fn suppress_input(&mut self) {
        self.suppress_input = true;
    }

    /// Drops captured model output while preserving usage, model, and status
    /// facts so aborted or fail-closed response guardrail paths still charge
    /// spend limits without persisting unredacted output in FULL ingestion.
    pub(crate) fn suppress_output(&mut self) {
        self.suppress_output = true;
    }

    /// Finishing delivers a generation or charges spend limits.
    pub(crate) fn records_on_finish(&self) -> bool {
        self.delivery.is_some() || self.spend_limits.is_some()
    }

    /// The caller hung up before the response arrived, so an execution that still
    /// reads the response to its end is recorded as cancelled.
    pub(crate) fn record_client_disconnect(&mut self) {
        self.client_disconnected = true;
    }

    pub(crate) fn record_response(&mut self, status: u16, headers: &HeaderMap) {
        if let Some(protocol) = &mut self.protocol {
            self.http_status = Some(status);
            self.retry_after_ms = retry_after_ms(headers);
            protocol.record_response(headers);
        }
    }

    pub(crate) fn push_bytes(&mut self, bytes: &[u8]) {
        if let Some(protocol) = &mut self.protocol {
            self.response_body_bytes = self
                .response_body_bytes
                .saturating_add(u64::try_from(bytes.len()).unwrap_or(u64::MAX));
            if !bytes.is_empty() {
                self.first_byte_ms
                    .get_or_insert_with(|| self.started.elapsed().as_millis());
            }
            let limit = self.response_parse_limit;
            if let Some(grow) = self
                .parse_growth
                .take_if(|_| protocol.buffered_len().saturating_add(bytes.len()) > limit)
                && let Some(reservation) = grow()
            {
                self.parse_reservation = Some(reservation);
                self.response_parse_limit = MAX_RESPONSE_PARSE_BYTES;
            }
            if protocol.push_bytes(bytes, self.response_parse_limit) {
                self.completion_start_ms
                    .get_or_insert_with(|| self.started.elapsed().as_millis());
            }
        }
    }

    pub(crate) fn end_body(&mut self) {
        if let Some(protocol) = &mut self.protocol {
            protocol.end_body();
        }
    }

    pub(crate) fn finish(&mut self, outcome: RelayOutcome) {
        let outcome = if self.client_disconnected && outcome == RelayOutcome::Eof {
            RelayOutcome::Cancelled
        } else {
            outcome
        };
        let span = self.span.clone();
        let _entered = span.enter();
        crate::observability::execution_failed(outcome);
        let Some(mut facts) = self.take_facts(outcome) else {
            return;
        };
        telemetry::debug_record(&facts);
        crate::observability::execution_finished(&facts);
        if let Some(spend_limits) = self.spend_limits.take() {
            let metadata = self
                .delivery
                .as_ref()
                .map(|(_, context)| context.observation_metadata(&facts))
                .unwrap_or_default();
            facts.charged_cost_details = spend_limits.record(&facts, &metadata);
        }
        self.deliver(facts);
    }

    /// Records a request the gateway refused, so it reaches Langfuse without
    /// counting as a provider execution.
    pub(crate) fn reject(mut self, rejection: GatewayRejection) {
        let span = self.span.clone();
        let _entered = span.enter();
        let Some(mut facts) = self.take_facts(RelayOutcome::Eof) else {
            return;
        };
        facts.rejection = Some(rejection);
        telemetry::debug_record(&facts);
        self.deliver(facts);
    }

    pub(crate) fn take_facts(&mut self, outcome: RelayOutcome) -> Option<InferenceFacts> {
        let mut protocol = self.protocol.take()?;
        let usage_estimated = self
            .http_status
            .is_some_and(|status| (200..300).contains(&status))
            && protocol.complete_stream_usage(self.request_text.as_ref());
        let (api_format, mut inference) = protocol.into_facts();
        // Only replace a captured input so USAGE mode and existing omissions
        // (size_limit, content_encoding) stay unchanged.
        if self.suppress_input && inference.input.take().is_some() {
            inference.input_complete = false;
            inference.input_omission = Some(InputOmission {
                reason: InputOmissionReason::Guardrail,
                body_bytes: self.request_body_bytes,
            });
        }
        if self.suppress_output {
            inference.output = None;
            inference.output_complete = false;
        }
        Some(InferenceFacts {
            api_format,
            start_time_unix_ms: self.start_time_unix_ms,
            duration_ms: self.started.elapsed().as_millis(),
            first_byte_ms: self.first_byte_ms,
            completion_start_ms: self.completion_start_ms,
            http_status: self.http_status,
            retry_after_ms: self.retry_after_ms,
            upstream_model: self.provider_model.take(),
            request_body_bytes: self.request_body_bytes,
            response_body_bytes: self.response_body_bytes,
            metadata: std::mem::take(&mut self.metadata),
            outcome,
            client_disconnected: self.client_disconnected,
            usage_estimated,
            charged_cost_details: None,
            rejection: self.rejection.take(),
            inference,
        })
    }

    fn deliver(&mut self, facts: InferenceFacts) {
        if let Some((telemetry, context)) = self.delivery.take() {
            telemetry.record(context, facts);
        }
    }
}

impl Drop for ExecutionCapture {
    fn drop(&mut self) {
        self.finish(RelayOutcome::Cancelled);
    }
}

/// The request's top-level members, each kept as its original bytes. A parsed
/// `Value` tree can take about 100x the bytes of adversarial JSON such as
/// `[{"":0},...]`, so the members projected out of the input share one small
/// parse budget.
struct RawRequest {
    members: BTreeMap<String, Box<RawValue>>,
    parse_budget: usize,
}

impl RawRequest {
    /// Remove and parse a member that fits the remaining parse budget. Members
    /// that do not fit stay in the request and so in the recorded input.
    fn take(&mut self, key: &str) -> Option<Value> {
        self.take_where(key, |raw| serde_json::from_str(raw.get()).ok())
    }

    /// Remove a member that fits the remaining parse budget and that `parse` accepts.
    fn take_where<T>(
        &mut self,
        key: &str,
        parse: impl FnOnce(&RawValue) -> Option<T>,
    ) -> Option<T> {
        let raw = self.members.get(key)?;
        let remaining = self.parse_budget.checked_sub(raw.get().len())?;
        let value = parse(raw)?;
        self.parse_budget = remaining;
        self.members.remove(key);
        Some(value)
    }

    fn into_input(self) -> Option<Box<RawValue>> {
        serde_json::value::to_raw_value(&self.members).ok()
    }
}

/// The caller body's top-level members, parsed when capture starts (after
/// resolution, spend limits, and guardrails) so the gateway does not hold a
/// second copy of the body across pre-upstream waits or uncaptured requests.
pub(crate) struct RequestInput {
    /// `None` when the body is larger than `MAX_INPUT_CAPTURE_BYTES`.
    members: Option<BTreeMap<String, Box<RawValue>>>,
    body_bytes: usize,
    /// Counted only for a streamed request, which can end before its usage
    /// arrives, at any size. `None` when the input is unknown: not streamed or
    /// billing context stored at the provider.
    text: Option<TokenEstimate>,
}

impl RequestInput {
    /// Skips parsing the body when telemetry delivery is disabled or
    /// `IngestionMode::None`, while still preserving `body_bytes` for metrics.
    pub(crate) fn omitted(body_bytes: usize) -> Self {
        Self {
            members: None,
            body_bytes,
            text: None,
        }
    }

    /// Parses the top-level members of a validated JSON request body, unless
    /// the body is larger than `MAX_INPUT_CAPTURE_BYTES`.
    pub(crate) fn from_body(body: &[u8]) -> Self {
        let members = (body.len() <= MAX_INPUT_CAPTURE_BYTES)
            .then(|| {
                serde_json::from_slice::<BTreeMap<String, &RawValue>>(body)
                    .ok()
                    .map(|parsed| {
                        parsed
                            .into_iter()
                            .map(|(key, value)| (key, value.to_owned()))
                            .collect()
                    })
            })
            .flatten();
        Self {
            members,
            body_bytes: body.len(),
            text: None,
        }
    }

    /// Parses `body` on `cpu` while holding `reservation` inside the job so
    /// request cancellation cannot release memory budget before the blocking
    /// worker drops the body and parsed members. `estimate_for` names the API
    /// format of a streamed body whose input tokens are estimated.
    pub(crate) async fn parse_on_cpu<R: Send + 'static>(
        cpu: &crate::cpu::CpuWork,
        class: crate::cpu::CpuClass,
        body: axum::body::Bytes,
        estimate_for: Option<ApiFormat>,
        reservation: R,
    ) -> Option<(Self, R)> {
        // Members are parsed only within the capture limit; a streamed body of
        // any size is also walked, at about three quarters of the parse's cost,
        // to estimate its input tokens.
        let passes = usize::from(body.len() <= MAX_INPUT_CAPTURE_BYTES)
            + usize::from(estimate_for.is_some());
        let parse_bytes = body.len().saturating_mul(passes);
        cpu.run(
            crate::cpu::CpuJob::ParseRequest,
            class,
            parse_bytes,
            move || {
                let mut input = Self::from_body(&body);
                if let Some(format) = estimate_for {
                    input.text = TokenEstimate::from_request(format, &body);
                }
                (input, reservation)
            },
        )
        .await
    }
}

impl RawRequest {
    /// The already parsed members, or why capture cannot record the input.
    fn from_input(headers: &HeaderMap, input: RequestInput) -> Result<Self, InputOmission> {
        let reason = if !identity_encoding(headers) {
            InputOmissionReason::ContentEncoding
        } else if let Some(members) = input.members {
            return Ok(Self {
                members,
                parse_budget: MAX_PROJECTED_BYTES,
            });
        } else {
            InputOmissionReason::SizeLimit
        };
        Err(InputOmission {
            reason,
            body_bytes: input.body_bytes,
        })
    }
}

/// Lightweight protocol-aware SSE probe for streaming time-to-first-token
/// gating. Reuses the exact protocol first-token classification without
/// mutating the active [`ExecutionCapture`], so an aborted primary never
/// pollutes a fallback attempt's telemetry state.
pub(crate) struct TtftProbe {
    protocol: ProtocolCapture,
}

impl TtftProbe {
    pub(crate) fn new(api_format: ApiFormat, response_headers: &HeaderMap) -> Self {
        let mut protocol = ProtocolCapture::new(
            api_format,
            &HeaderMap::new(),
            RequestInput::omitted(0),
            IngestionMode::Usage,
        );
        protocol.record_response(response_headers);
        Self { protocol }
    }

    pub(crate) fn push_bytes(&mut self, bytes: &[u8]) -> bool {
        self.protocol.push_bytes(bytes, MAX_OUTPUT_CAPTURE_BYTES)
    }
}

/// Only the delay-seconds form; an HTTP-date would make the value depend on clock skew.
pub(crate) fn retry_after_ms(headers: &HeaderMap) -> Option<u64> {
    headers
        .get(header::RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim()
        .parse::<u64>()
        .ok()
        .map(|seconds| seconds.saturating_mul(1000))
}

/// Joins the error object's non-empty `keys` into one bounded `first: second` detail.
fn error_detail(error: &Map<String, Value>, keys: [&str; 2]) -> Option<String> {
    let detail = keys
        .into_iter()
        .filter_map(|key| error.get(key).and_then(Value::as_str))
        .filter(|value| !value.is_empty())
        .map(|value| &value[..value.floor_char_boundary(MAX_FACT_STRING)])
        .collect::<Vec<_>>()
        .join(": ");
    (!detail.is_empty()).then(|| detail[..detail.floor_char_boundary(MAX_FACT_STRING)].to_owned())
}

fn bounded_string(value: &str) -> Option<String> {
    (value.len() <= MAX_FACT_STRING).then(|| value.to_owned())
}

/// Key names are the user ID fallback, so an over-long name is cut at a char
/// boundary instead of dropped. Web caps names at 500 UTF-16 code units, which
/// can exceed `MAX_FACT_STRING` bytes for non-Latin scripts.
fn truncated_string(value: &str) -> String {
    value[..value.floor_char_boundary(MAX_FACT_STRING)].to_owned()
}

fn identity_encoding(headers: &HeaderMap) -> bool {
    headers
        .get_all(header::CONTENT_ENCODING)
        .iter()
        .all(|v| v.to_str().is_ok_and(|v| v.eq_ignore_ascii_case("identity")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_after_accepts_only_delay_seconds() {
        for (value, expected) in [
            (Some("30"), Some(30_000)),
            (Some(" 0 "), Some(0)),
            (Some("Wed, 21 Oct 2026 07:28:00 GMT"), None),
            (Some("-1"), None),
            (Some("1.5"), None),
            (None, None),
        ] {
            let mut headers = HeaderMap::new();
            if let Some(value) = value {
                headers.insert(header::RETRY_AFTER, value.parse().unwrap());
            }
            assert_eq!(retry_after_ms(&headers), expected, "{value:?}");
        }
    }

    #[test]
    fn long_multibyte_key_names_are_truncated_not_dropped() {
        let name = "名".repeat(171);
        let truncated = truncated_string(&name);
        assert!(truncated.len() <= MAX_FACT_STRING);
        assert!(name.starts_with(&truncated));
        assert_eq!(truncated.chars().count(), MAX_FACT_STRING / 3);
        assert_eq!(truncated_string("checkout-agent"), "checkout-agent");
    }
}
