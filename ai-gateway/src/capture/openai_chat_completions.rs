//! `OpenAI` Chat Completions request, JSON response and streamed choice capture.
use super::{
    InputOmission, MAX_FACT_STRING, MAX_ITEMS, MAX_OUTPUT_CAPTURE_BYTES, RawRequest,
    bounded_string, error_detail,
    estimate::{self, TokenEstimate},
    facts::ProviderFacts,
    response::ResponseBody,
};
use crate::resolution::IngestionMode;
use axum::http::HeaderMap;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

use crate::guardrails::spec::{
    JSON_LEAF, LEAF, Node, Object, ResponseSpec, delta, each, json_delta, parts, strict_parts, text,
};

const SCALAR_PARAMETERS: [&str; 17] = [
    "temperature",
    "top_p",
    "n",
    "max_tokens",
    "max_completion_tokens",
    "presence_penalty",
    "frequency_penalty",
    "seed",
    "logprobs",
    "top_logprobs",
    "service_tier",
    "parallel_tool_calls",
    "reasoning_effort",
    "verbosity",
    "stream",
    "store",
    "prompt_cache_retention",
];
/// Structured configuration projected out of the recorded input in full mode.
const STRUCTURED_PARAMETERS: [&str; 10] = [
    "stop",
    "response_format",
    "tool_choice",
    "function_call",
    "stream_options",
    "logit_bias",
    "modalities",
    "audio",
    "prediction",
    "web_search_options",
];
const REQUEST_METADATA: [&str; 4] = ["metadata", "prompt_cache_key", "safety_identifier", "user"];
/// Streamed fields that identify rather than extend; repeated values replace.
const IDENTITY_FIELDS: [&str; 3] = ["role", "id", "type"];

pub(super) struct OpenAiChatCompletionsCapture {
    pub(super) facts: ProviderFacts,
    mode: IngestionMode,
    pub(super) body: ResponseBody,
    /// Present only in full mode; usage mode never records output.
    output: Option<Choices>,
    terminal: bool,
    request_complete: bool,
    response_valid: bool,
    /// Generated text of a stream whose final usage has not arrived.
    unreported_output: Option<TokenEstimate>,
}

/// A capture gap: the recorded output no longer matches what was relayed.
struct Gap;

/// Choices rebuilt in full mode. Streamed choices are merged from their deltas;
/// a choice that cannot be rebuilt exactly is dropped rather than recorded wrong.
#[derive(Default)]
struct Choices {
    choices: BTreeMap<u64, Choice>,
    bytes: usize,
}

#[derive(Default)]
struct Choice {
    fields: Map<String, Value>,
    message: Map<String, Value>,
    tool_calls: BTreeMap<u64, Map<String, Value>>,
    /// This choice's share of the retained-output budget.
    bytes: usize,
    broken: bool,
}

impl Choices {
    fn apply_chunk(&mut self, choice: &Map<String, Value>) -> Result<(), Gap> {
        let index = choice.get("index").and_then(Value::as_u64).ok_or(Gap)?;
        if !self.choices.contains_key(&index) && self.choices.len() >= MAX_ITEMS {
            return Err(Gap);
        }
        let entry = self.choices.entry(index).or_default();
        if entry.broken {
            return Err(Gap);
        }
        let before = self.bytes;
        let merged = Self::merge_choice(entry, choice, &mut self.bytes);
        entry.bytes += self.bytes - before;
        if merged.is_err() {
            // A dropped choice is not recorded, so it releases its budget to its siblings.
            self.bytes -= entry.bytes;
            *entry = Choice {
                broken: true,
                ..Choice::default()
            };
        }
        merged
    }

    fn merge_choice(
        choice: &mut Choice,
        source: &Map<String, Value>,
        bytes: &mut usize,
    ) -> Result<(), Gap> {
        for (key, value) in source {
            match key.as_str() {
                "index" => {}
                "delta" => {
                    for (key, value) in value.as_object().ok_or(Gap)? {
                        if key == "tool_calls" {
                            Self::merge_tool_calls(choice, value, bytes)?;
                        } else {
                            merge_field(&mut choice.message, key, value, bytes)?;
                        }
                    }
                }
                "finish_reason" if !value.is_null() => {
                    reserve(bytes, value.to_string().len())?;
                    choice.fields.insert(key.clone(), value.clone());
                }
                _ => merge_field(&mut choice.fields, key, value, bytes)?,
            }
        }
        Ok(())
    }

    fn merge_tool_calls(choice: &mut Choice, calls: &Value, bytes: &mut usize) -> Result<(), Gap> {
        for call in calls.as_array().ok_or(Gap)? {
            let call = call.as_object().ok_or(Gap)?;
            let index = call.get("index").and_then(Value::as_u64).ok_or(Gap)?;
            if !choice.tool_calls.contains_key(&index) && choice.tool_calls.len() >= MAX_ITEMS {
                return Err(Gap);
            }
            let target = choice.tool_calls.entry(index).or_default();
            for (key, value) in call {
                if key != "index" {
                    merge_field(target, key, value, bytes)?;
                }
            }
        }
        Ok(())
    }

    /// A non-streamed response carries its complete choices at once.
    fn record_choices(&mut self, choices: &[Value]) -> Result<(), Gap> {
        if choices.len() > MAX_ITEMS {
            return Err(Gap);
        }
        for (position, choice) in choices.iter().enumerate() {
            let fields = choice.as_object().ok_or(Gap)?.clone();
            let index = fields
                .get("index")
                .and_then(Value::as_u64)
                .unwrap_or(position as u64);
            self.choices.insert(
                index,
                Choice {
                    fields,
                    ..Choice::default()
                },
            );
        }
        Ok(())
    }

    fn is_complete(&self) -> bool {
        self.choices
            .values()
            .all(|choice| !choice.broken && choice.fields.contains_key("finish_reason"))
    }

    fn into_value(self) -> Value {
        let choices = self
            .choices
            .into_iter()
            .filter(|(_, choice)| !choice.broken)
            .map(|(index, mut choice)| {
                // A JSON choice is already native; a streamed one gains its message.
                if !choice.message.is_empty() || !choice.tool_calls.is_empty() {
                    if !choice.tool_calls.is_empty() {
                        choice.message.insert(
                            "tool_calls".to_owned(),
                            Value::Array(
                                choice.tool_calls.into_values().map(Value::Object).collect(),
                            ),
                        );
                    }
                    choice
                        .fields
                        .insert("message".to_owned(), Value::Object(choice.message));
                }
                choice.fields.entry("index").or_insert(json!(index));
                Value::Object(choice.fields)
            })
            .collect();
        json!({ "choices": Value::Array(choices) })
    }
}

/// Streamed text fragments append, arrays extend and objects merge field by
/// field; identity fields and scalars replace. Nulls carry no fragment.
fn merge_field(
    target: &mut Map<String, Value>,
    key: &str,
    value: &Value,
    bytes: &mut usize,
) -> Result<(), Gap> {
    match (target.get_mut(key), value) {
        (_, Value::Null) => Ok(()),
        (Some(Value::String(current)), Value::String(fragment))
            if !IDENTITY_FIELDS.contains(&key) =>
        {
            reserve(bytes, fragment.len())?;
            current.push_str(fragment);
            Ok(())
        }
        (Some(Value::Array(current)), Value::Array(items)) => {
            reserve(bytes, value.to_string().len())?;
            current.extend(items.iter().cloned());
            Ok(())
        }
        (Some(Value::Object(current)), Value::Object(fields)) => {
            for (key, value) in fields {
                merge_field(current, key, value, bytes)?;
            }
            Ok(())
        }
        (Some(current), _) if current.is_object() || current.is_array() => Err(Gap),
        (_, value) => {
            reserve(bytes, value.to_string().len())?;
            target.insert(key.to_owned(), value.clone());
            Ok(())
        }
    }
}

fn reserve(used: &mut usize, bytes: usize) -> Result<(), Gap> {
    match used.checked_add(bytes) {
        Some(total) if total <= MAX_OUTPUT_CAPTURE_BYTES => {
            *used = total;
            Ok(())
        }
        _ => Err(Gap),
    }
}

/// Counts the generated text, refusal, reasoning, tool input or function
/// arguments and audio transcript in `delta`. Returns whether it starts the
/// completion: generated text, refusal, function arguments or audio, but not
/// reasoning or custom tool input.
fn count_generated(delta: &Map<String, Value>, mut generated: Option<&mut TokenEstimate>) -> bool {
    fn nonempty(value: Option<&Value>) -> Option<&str> {
        value.and_then(Value::as_str).filter(|v| !v.is_empty())
    }
    let calls = delta.get("tool_calls").and_then(Value::as_array);
    let audio = delta.get("audio");
    let completion = [
        delta.get("content"),
        delta.get("refusal"),
        delta
            .get("function_call")
            .and_then(|call| call.get("arguments")),
        audio.and_then(|audio| audio.get("transcript")),
    ]
    .into_iter()
    .chain(
        calls
            .into_iter()
            .flatten()
            .map(|call| call.pointer("/function/arguments")),
    )
    .filter_map(nonempty);
    let mut started = nonempty(audio.and_then(|audio| audio.get("data"))).is_some();
    for text in completion {
        if let Some(generated) = generated.as_deref_mut() {
            generated.add(text);
        }
        started = true;
    }
    if let Some(generated) = generated {
        // Some servers send the same reasoning under both names.
        let reasoning =
            nonempty(delta.get("reasoning_content")).or_else(|| nonempty(delta.get("reasoning")));
        let custom_inputs = calls
            .into_iter()
            .flatten()
            .filter_map(|call| nonempty(call.pointer("/custom/input")));
        for text in reasoning.into_iter().chain(custom_inputs) {
            generated.add(text);
        }
    }
    started
}

impl OpenAiChatCompletionsCapture {
    pub(super) fn new(request: Result<RawRequest, InputOmission>, mode: IngestionMode) -> Self {
        let mut capture = Self {
            facts: ProviderFacts::default(),
            mode,
            body: ResponseBody::Unknown,
            output: (mode == IngestionMode::Full).then(Choices::default),
            terminal: false,
            request_complete: false,
            response_valid: true,
            unreported_output: None,
        };
        match request {
            Ok(request) => {
                capture.capture_request(request);
                capture.request_complete = true;
            }
            Err(omission) if mode == IngestionMode::Full => {
                capture.facts.input_omission = Some(omission);
            }
            Err(_) => {}
        }
        capture
    }

    pub(super) fn record_response(&mut self, headers: &HeaderMap) {
        self.body = ResponseBody::from_headers(headers);
        self.unreported_output =
            matches!(self.body, ResponseBody::Sse(_)).then(TokenEstimate::default);
        if matches!(self.body, ResponseBody::Unavailable) {
            self.response_valid = false;
        }
    }

    pub(super) fn complete_stream_usage(&mut self, input: Option<&TokenEstimate>) -> bool {
        let Some(output) = self
            .unreported_output
            .as_ref()
            .filter(|_| self.facts.provider_status.as_deref() != Some("failed"))
        else {
            return false;
        };
        // Usage before the final chunk, such as a running count or placeholder
        // zeros, is not the final count; its non-zero counts are kept.
        let mut usage = match self.facts.usage_details.take() {
            Some(Value::Object(usage)) => usage,
            _ => Map::new(),
        };
        estimate::complete_usage(
            &mut usage,
            ("prompt_tokens", input),
            ("completion_tokens", output),
            Some("total_tokens"),
        );
        self.facts.usage_details = Some(Value::Object(usage));
        true
    }

    pub(super) fn push_bytes(&mut self, bytes: &[u8], parse_limit: usize) -> bool {
        let mut body = std::mem::replace(&mut self.body, ResponseBody::Unavailable);
        let mut completion_started = false;
        if !body.push(bytes, parse_limit, |event| {
            completion_started |= self.handle_event(event);
        }) {
            self.response_valid = false;
        }
        self.body = body;
        completion_started
    }

    pub(super) fn end_body(&mut self) {
        match std::mem::replace(&mut self.body, ResponseBody::Unavailable) {
            ResponseBody::Json(bytes) => match serde_json::from_slice::<Value>(&bytes) {
                Ok(Value::Object(response)) => {
                    self.capture_chunk_facts(&response);
                    if let Some(choices) = response.get("choices").and_then(Value::as_array) {
                        self.capture_json_choices(choices);
                        self.terminal = true;
                    }
                }
                _ => self.response_valid = false,
            },
            ResponseBody::Sse(sse) => {
                self.response_valid &= sse.finish();
            }
            ResponseBody::Unknown | ResponseBody::Unavailable => {}
        }
        self.facts.output_complete = self.terminal
            && self.response_valid
            && self.output.as_ref().is_none_or(Choices::is_complete);
        self.facts.capture_complete = self.request_complete && self.facts.output_complete;
    }

    pub(super) fn into_facts(mut self) -> ProviderFacts {
        if matches!(self.body, ResponseBody::Sse(_)) {
            self.end_body();
        }
        self.facts.output = self.output.take().map(Choices::into_value);
        self.facts
    }

    fn capture_request(&mut self, mut request: RawRequest) {
        self.facts.requested_model = request
            .take("model")
            .as_ref()
            .and_then(Value::as_str)
            .and_then(bounded_string);
        for key in SCALAR_PARAMETERS {
            if let Some(value) = request.take(key).filter(|v| {
                self.mode == IngestionMode::Full
                    || v.is_number()
                    || v.is_boolean()
                    || v.as_str().is_some_and(|s| s.len() <= MAX_FACT_STRING)
            }) {
                self.facts.model_parameters.insert(key.to_owned(), value);
            }
        }
        if self.mode == IngestionMode::Full {
            for key in STRUCTURED_PARAMETERS {
                if let Some(value) = request.take(key) {
                    self.facts.model_parameters.insert(key.to_owned(), value);
                }
            }
            for key in REQUEST_METADATA {
                if let Some(value) = request.take(key) {
                    self.facts.request_metadata.insert(key.to_owned(), value);
                }
            }
            // `messages`, `tools`, legacy `functions` and unknown fields remain native.
            self.facts.input = request.into_input();
            self.facts.input_complete = self.facts.input.is_some();
        }
    }

    fn capture_json_choices(&mut self, choices: &[Value]) {
        for choice in choices {
            if let Some(reason) = choice.get("finish_reason") {
                self.capture_finish_reason(reason);
            }
        }
        if self
            .output
            .as_mut()
            .is_some_and(|output| output.record_choices(choices).is_err())
        {
            self.response_valid = false;
        }
    }

    fn handle_event(&mut self, bytes: &[u8]) -> bool {
        if bytes == b"[DONE]" {
            self.terminal = true;
            return false;
        }
        let Ok(Value::Object(chunk)) = serde_json::from_slice(bytes) else {
            self.response_valid = false;
            return false;
        };
        let completion_started = self.handle_chunk(&chunk);
        // Usage before a finish reason may be a running count; usage after it is final.
        if self.facts.provider_status.is_some() && chunk.get("usage").is_some_and(Value::is_object)
        {
            self.unreported_output = None;
        }
        completion_started
    }

    fn handle_chunk(&mut self, chunk: &Map<String, Value>) -> bool {
        self.capture_chunk_facts(chunk);
        let Some(choices) = chunk.get("choices") else {
            return false;
        };
        let Some(choices) = choices.as_array() else {
            self.response_valid = false;
            return false;
        };
        let mut completion_started = false;
        for choice in choices {
            let Some(choice) = choice.as_object() else {
                self.response_valid = false;
                continue;
            };
            if let Some(reason) = choice.get("finish_reason") {
                self.capture_finish_reason(reason);
            }
            completion_started |= choice
                .get("delta")
                .and_then(Value::as_object)
                .is_some_and(|delta| count_generated(delta, self.unreported_output.as_mut()));
            if self
                .output
                .as_mut()
                .is_some_and(|output| output.apply_chunk(choice).is_err())
            {
                self.response_valid = false;
            }
        }
        completion_started
    }

    /// Facts every chunk and the JSON response carry at their top level.
    fn capture_chunk_facts(&mut self, chunk: &Map<String, Value>) {
        if let Some(error) = chunk.get("error").and_then(Value::as_object) {
            self.facts.provider_status = Some("failed".to_owned());
            self.record_error(error);
        }
        for (key, target) in [
            ("id", &mut self.facts.provider_response_id),
            ("model", &mut self.facts.model),
        ] {
            if let Some(value) = chunk
                .get(key)
                .and_then(Value::as_str)
                .and_then(bounded_string)
            {
                *target = Some(value);
            }
        }
        if let Some(tier) = chunk
            .get("service_tier")
            .and_then(Value::as_str)
            .and_then(bounded_string)
        {
            self.facts
                .model_parameters
                .insert("service_tier".to_owned(), Value::String(tier));
        }
        if let Some(usage) = chunk.get("usage").filter(|v| v.is_object()) {
            // The enclosing JSON body or SSE event already enforces the byte limit.
            self.facts.usage_details = Some(usage.clone());
        }
    }

    /// A truncated or filtered choice makes the response incomplete; failure wins.
    fn capture_finish_reason(&mut self, reason: &Value) {
        let Some(reason) = reason.as_str() else {
            return;
        };
        let status = match reason {
            "length" | "content_filter" => "incomplete",
            _ => "completed",
        };
        match self.facts.provider_status.as_deref() {
            Some("failed" | "incomplete") => {}
            _ => self.facts.provider_status = Some(status.to_owned()),
        }
    }

    fn record_error(&mut self, error: &Map<String, Value>) {
        // Provider error messages may echo prompt content, so retain them only in full mode.
        if self.mode != IngestionMode::Full {
            return;
        }
        if let Some(detail) = error_detail(error, ["code", "message"]) {
            self.facts.error_message = Some(detail);
        }
    }
}

/// Chat Completions keeps the whole conversation in `messages`. The last turn is
/// the user's message, or the results of the assistant's (possibly parallel) tool
/// calls: `tool` messages count as caller messages, so an assistant answer after
/// them ends their turn.
/// The top-level members guardrails scan.
/// Where Chat Completions requests carry the conversation guardrails scan.
pub(super) const REQUEST: crate::guardrails::spec::RequestSpec =
    crate::guardrails::spec::RequestSpec {
        members: &["messages"],
        last_turn: guardrail_turn,
    };

pub(super) fn guardrail_turn(
    members: &crate::guardrails::spec::Members<'_, '_>,
) -> Result<crate::guardrails::text::LastTurn, crate::guardrails::text::Unreadable> {
    let mut turn = crate::guardrails::text::LastTurn::default();
    if let Some(messages) = members.get("messages")? {
        turn.push_items(
            "messages",
            messages,
            crate::guardrails::text::classify_role_message,
            &crate::guardrails::spec::ROLE_MESSAGE,
        )?;
    }
    Ok(turn)
}

/// Where Chat Completions responses carry model text.
pub(super) const RESPONSE: ResponseSpec = ResponseSpec {
    json: Object::new(&[("choices", each(&CHOICE))]).node(),
    sse: Object::new(&[("choices", each(&CHOICE_DELTA))]).node(),
};

const CHOICE: Node = Object::new(&[("message", MESSAGE)]).node();
const MESSAGE: Node = Object::new(&[
    ("content", parts(LEAF)),
    ("refusal", parts(LEAF)),
    ("reasoning", parts(LEAF)),
    ("reasoning_content", parts(LEAF)),
    ("tool_calls", each(&TOOL_CALL)),
    ("function_call", ARGUMENTS),
])
.strict()
.node();
const TOOL_CALL: Node = Object::new(&[
    ("function", ARGUMENTS),
    ("custom", Object::new(&[("input", text(LEAF))]).node()),
])
.node();
const ARGUMENTS: Node = Object::new(&[("arguments", text(JSON_LEAF))]).node();

const CHOICE_DELTA: Node = Object::new(&[("delta", DELTA)]).indexed(&["index"]).node();
const DELTA: Node = Object::new(&[
    ("content", strict_parts(delta("content"))),
    ("refusal", strict_parts(delta("refusal"))),
    ("reasoning", strict_parts(delta("reasoning"))),
    (
        "reasoning_content",
        strict_parts(delta("reasoning_content")),
    ),
    ("tool_calls", each(&TOOL_CALL_DELTA)),
    (
        "function_call",
        Object::new(&[("arguments", text(json_delta("function_call")))]).node(),
    ),
])
.strict()
.node();
const TOOL_CALL_DELTA: Node = Object::new(&[
    (
        "function",
        Object::new(&[("arguments", text(json_delta("tool_arguments")))]).node(),
    ),
    (
        "custom",
        Object::new(&[("input", text(delta("tool_input")))]).node(),
    ),
])
.indexed(&["index"])
.node();

/// Where Chat Completions requests carry additional provider reasoning parameters.
pub(super) const POLICY_LIMIT_RULES: &[crate::policy_limits::Rule] = &[
    (
        &[&["reasoning_effort", "reasoningEffort"]],
        crate::policy_limits::Check::Effort,
    ),
    (
        &[
            &["extra_body", "extraBody"],
            &["google"],
            &["thinking_config", "thinkingConfig"],
            &["thinking_level", "thinkingLevel"],
        ],
        crate::policy_limits::Check::Effort,
    ),
    (
        &[
            &["extra_body", "extraBody"],
            &["google"],
            &["thinking_config", "thinkingConfig"],
            &["thinking_budget", "thinkingBudget"],
        ],
        crate::policy_limits::Check::Budget,
    ),
    (
        &[&["enable_thinking"]],
        crate::policy_limits::Check::EnableBool,
    ),
    (
        &[&["thinking_budget", "thinkingBudget"]],
        crate::policy_limits::Check::Budget,
    ),
];

#[cfg(test)]
mod tests;
