//! Pure mapping from finalized MCP call facts to a Langfuse OTLP span.
use serde_json::{Map, Value, json, value::RawValue};

use super::{
    context::GenerationContext,
    mapping::{
        USER_ID_ATTRIBUTE, attribute, guardrail_match_message, guardrail_metadata_from_findings,
        reserved_metadata,
    },
};
use crate::{
    guardrails::{Finding, GuardrailAction, GuardrailLocation},
    observability::ErrorOrigin,
    resolution::{GatewayAttribution, IngestionMode, MetadataValue},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum McpObservationKind {
    Tool,
    Span,
}

impl McpObservationKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Tool => "tool",
            Self::Span => "span",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum McpObservationLevel {
    Default,
    Warning,
    Error,
}

impl McpObservationLevel {
    fn as_str(self) -> &'static str {
        match self {
            Self::Default => "DEFAULT",
            Self::Warning => "WARNING",
            Self::Error => "ERROR",
        }
    }
}

pub(crate) struct McpCallFacts {
    pub(crate) server_id: String,
    pub(crate) server_name: String,
    pub(crate) is_virtual: bool,
    pub(crate) method: String,
    pub(crate) target_name: Option<String>,
    pub(crate) observation_kind: McpObservationKind,
    pub(crate) attribution: GatewayAttribution,
    pub(crate) request_id: String,
    pub(crate) ingestion_mode: IngestionMode,
    pub(crate) start_time_unix_ms: u64,
    pub(crate) duration_ms: u64,
    pub(crate) http_status: Option<u16>,
    pub(crate) level: McpObservationLevel,
    pub(crate) error_message: Option<String>,
    pub(crate) input: Option<Box<RawValue>>,
    pub(crate) output: Option<Value>,
    pub(crate) guardrails: Vec<Finding>,
    pub(crate) guardrail_error: Option<(ErrorOrigin, &'static str)>,
}

fn mcp_user_id_source<'a>(
    attribution: &'a GatewayAttribution,
    context: &GenerationContext,
) -> Option<(&'static str, Option<&'a str>)> {
    if let Some(owner) = attribution.user_id() {
        return Some((
            "api_key_owner",
            Some(attribution.user_email().unwrap_or(owner)),
        ));
    }
    if context.attributes.contains_key(USER_ID_ATTRIBUTE) {
        return Some(("client", None));
    }
    if context.parent_span_id.is_some() {
        return None;
    }
    attribution
        .key_name()
        .map(|name| ("api_key_name", Some(name)))
}

pub(super) fn mcp_span(facts: McpCallFacts, context: &GenerationContext) -> Value {
    let full = facts.ingestion_mode == IngestionMode::Full;
    let (effective_level, status_message) =
        if facts.level == McpObservationLevel::Default && !facts.guardrails.is_empty() {
            (
                McpObservationLevel::Warning,
                Some(
                    guardrail_match_message(
                        facts
                            .guardrails
                            .iter()
                            .map(|finding| guardrail_location_str(finding.location)),
                    )
                    .to_owned(),
                ),
            )
        } else {
            (facts.level, facts.error_message.clone())
        };
    let level = effective_level.as_str();
    let is_error = effective_level == McpObservationLevel::Error;
    let metadata = mcp_metadata(&facts, context);

    let mut attributes = vec![attribute(
        "langfuse.observation.type",
        facts.observation_kind.as_str(),
    )];
    if facts.observation_kind == McpObservationKind::Tool {
        attributes.push(attribute("gen_ai.operation.name", "execute_tool"));
        if let Some(target_name) = &facts.target_name {
            attributes.push(attribute("gen_ai.tool.name", target_name.as_str()));
        }
    }
    attributes.extend(context.attributes.iter().map(|(key, value)| {
        attribute(
            key,
            value
                .as_str()
                .map_or_else(|| value.to_string(), str::to_owned),
        )
    }));
    if let Some((_, Some(user_id))) = mcp_user_id_source(&facts.attribution, context) {
        attributes.retain(|attribute| attribute["key"] != USER_ID_ATTRIBUTE);
        attributes.push(attribute(USER_ID_ATTRIBUTE, user_id));
    }
    if full {
        if let Some(input) = facts
            .input
            .as_deref()
            .and_then(|raw| format_mcp_input(&facts.method, raw))
        {
            attributes.push(attribute("langfuse.observation.input", input));
        }
        if let Some(output) = facts.output {
            attributes.push(attribute("langfuse.observation.output", output.to_string()));
        }
    }
    attributes.push(attribute("langfuse.observation.level", level));
    if let Some(message) = status_message {
        attributes.push(attribute("langfuse.observation.status_message", message));
    }
    attributes.push(attribute(
        "langfuse.observation.metadata",
        Value::Object(metadata).to_string(),
    ));

    let span_name = match (facts.method.as_str(), &facts.target_name) {
        ("tools/call" | "prompts/get", Some(target_name)) => target_name.clone(),
        _ => facts.method,
    };
    let mut span = json!({
        "traceId": context.trace_id,
        "spanId": context.observation_id,
        "flags": 1,
        "name": span_name,
        "kind": 3,
        "startTimeUnixNano": facts.start_time_unix_ms.saturating_mul(1_000_000).to_string(),
        "endTimeUnixNano": facts.start_time_unix_ms.saturating_add(facts.duration_ms).saturating_mul(1_000_000).to_string(),
        "attributes": attributes,
        "status": { "code": if is_error { 2 } else { 0 } },
    });
    if let Some(span) = span.as_object_mut() {
        if let Some(parent) = &context.parent_span_id {
            span.insert("parentSpanId".into(), json!(parent));
        }
        if !context.trace_state.is_empty() {
            span.insert("traceState".into(), json!(context.trace_state));
        }
    }
    span
}

fn format_mcp_input(method: &str, raw: &RawValue) -> Option<String> {
    let mut parsed = serde_json::from_str::<Value>(raw.get()).ok()?;
    let Some(object) = parsed.as_object_mut() else {
        return Some(parsed.to_string());
    };
    if method == "tools/call" {
        return Some(
            object
                .remove("arguments")
                .unwrap_or_else(|| json!({}))
                .to_string(),
        );
    }
    object.remove("_meta");
    Some(parsed.to_string())
}

fn mcp_metadata(facts: &McpCallFacts, context: &GenerationContext) -> Map<String, Value> {
    let mut metadata: Map<String, Value> = context
        .metadata
        .iter()
        .filter(|(key, _)| !reserved_metadata(key))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    let attribution = &facts.attribution;
    for (key, value) in attribution.key_metadata() {
        let json_value = match value {
            MetadataValue::String(text) => Value::String(text.clone()),
            MetadataValue::Number(number) => Value::Number(number.clone()),
            MetadataValue::Bool(flag) => Value::Bool(*flag),
        };
        metadata.insert(
            format!("langfuse.gateway.api_key.metadata.{key}"),
            json_value,
        );
    }
    metadata.insert(
        "langfuse.gateway.organization.id".into(),
        json!(attribution.organization_id().as_str()),
    );
    metadata.insert(
        "langfuse.gateway.api_key.id".into(),
        json!(attribution.key_id()),
    );
    if let Some(key_name) = attribution.key_name() {
        metadata.insert("langfuse.gateway.api_key.name".into(), json!(key_name));
    }
    if let Some(owner_id) = attribution.user_id() {
        metadata.insert(
            "langfuse.gateway.api_key.owner.user_id".into(),
            json!(owner_id),
        );
    }
    if let Some(owner_name) = attribution.user_name() {
        metadata.insert(
            "langfuse.gateway.api_key.owner.name".into(),
            json!(owner_name),
        );
    }
    for group in attribution.user_groups() {
        if !group.id().is_empty() {
            metadata.insert(
                format!("langfuse.gateway.groups.{}", group.id()),
                json!(group.name()),
            );
        }
    }
    metadata.insert(
        "langfuse.gateway.request.id".into(),
        json!(facts.request_id),
    );
    metadata.insert(
        "langfuse.gateway.ingestion.mode".into(),
        json!(facts.ingestion_mode.as_str()),
    );
    metadata.insert(
        "langfuse.gateway.mcp.server.id".into(),
        json!(facts.server_id),
    );
    metadata.insert(
        format!("langfuse.gateway.mcp.servers.{}", facts.server_id),
        json!(facts.server_name),
    );
    metadata.insert(
        "langfuse.gateway.mcp.server.name".into(),
        json!(facts.server_name),
    );
    if facts.is_virtual {
        metadata.insert("langfuse.gateway.mcp.server.virtual".into(), json!("true"));
    }
    metadata.insert("langfuse.gateway.mcp.method".into(), json!(facts.method));
    if let Some(target_name) = &facts.target_name {
        metadata.insert("langfuse.gateway.mcp.target".into(), json!(target_name));
    }
    if let Some(http_status) = facts.http_status {
        metadata.insert(
            "langfuse.gateway.mcp.http_status".into(),
            json!(http_status),
        );
    }
    if let Some(user_agent) = &context.user_agent {
        metadata.insert(
            "langfuse.gateway.client.user_agent".into(),
            json!(user_agent),
        );
    }
    if let Some((source, _)) = mcp_user_id_source(attribution, context) {
        metadata.insert("langfuse.gateway.user_id_source".into(), json!(source));
    }
    append_mcp_guardrail_metadata(&mut metadata, facts);
    metadata
}

fn append_mcp_guardrail_metadata(metadata: &mut Map<String, Value>, facts: &McpCallFacts) {
    metadata.extend(guardrail_metadata_from_findings(
        facts.guardrails.iter().filter_map(|finding| {
            let action = guardrail_action_str(finding.action)?;
            Some((finding.id.as_str(), action))
        }),
        facts
            .guardrail_error
            .is_some_and(|(_, code)| code.starts_with("guardrail_")),
    ));
    if let Some((origin, kind)) = facts.guardrail_error {
        metadata.insert(
            "langfuse.gateway.error.origin".into(),
            json!(origin.as_str()),
        );
        metadata.insert("langfuse.gateway.error.type".into(), json!(kind));
    }
}

fn guardrail_action_str(action: GuardrailAction) -> Option<&'static str> {
    match action {
        GuardrailAction::Block => Some("block"),
        GuardrailAction::Redact => Some("redact"),
        GuardrailAction::Log => Some("log"),
        GuardrailAction::Enforce => Some("enforce"),
        GuardrailAction::Unknown => None,
    }
}

fn guardrail_location_str(location: GuardrailLocation) -> &'static str {
    match location {
        GuardrailLocation::Request => "request",
        GuardrailLocation::Response => "response",
    }
}
