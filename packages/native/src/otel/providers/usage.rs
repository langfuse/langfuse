//! Read supplied usage and costs from OTLP attributes.
//!
//! `extract_usage_details` maps SDK/provider fields to usage categories and retains
//! valid counts. `extract_cost_details` reads reported costs;
//! `otel_enrichment::enrich` calculates costs later when none were supplied.

use super::payload::{GENKIT_IO, VERTEX_IO};
use super::{parse_javascript_number, select_first, trim_javascript};
use crate::otel::attributes::{
    is_js_truthy, javascript_array_index, javascript_string, value_as_f64, JsonParseCache,
};
use crate::otel::types::JsonObject;
use crate::otel::value::{JsString, Value};
use crate::otel_enrichment::{check_usage_upper_bound, number_value};
use indexmap::IndexMap;
use std::collections::BTreeMap;

fn is_empty(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::String(value) => value.is_empty(),
        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => false,
    }
}

type UsageRule = (&'static str, &'static [&'static str]);
type Usage = IndexMap<String, f64>;

/// Iterate object fields in the order used by JavaScript's `Object.entries`:
/// canonical array-index keys first, then all other keys in insertion order.
/// A `__proto__` key is skipped: it never names a usage or cost entry, and the
/// TypeScript path drops it wherever it copies these objects.
fn javascript_entries(object: &JsonObject) -> Vec<(&JsString, &Value)> {
    let mut entries = object
        .iter()
        .filter(|(key, _)| key.as_str() != "__proto__")
        .collect::<Vec<_>>();
    entries.sort_by_key(|(key, _)| key.as_utf8().map_or((1, 0), javascript_array_index));
    entries
}

const GENKIT_USAGE_RULES: &[UsageRule] = &[
    ("input", &["inputTokens"]),
    ("output", &["outputTokens"]),
    ("total", &["totalTokens"]),
    ("output_reasoning", &["thoughtsTokens"]),
];
const AI_USAGE_RULES: &[UsageRule] = &[
    (
        "input",
        &["gen_ai.usage.prompt_tokens", "gen_ai.usage.input_tokens"],
    ),
    (
        "output",
        &[
            "gen_ai.usage.completion_tokens",
            "gen_ai.usage.output_tokens",
        ],
    ),
    ("total", &["ai.usage.tokens"]),
];

/// Read each rule's first present source field and keep the counts that are numbers.
///
/// With the rule `("input", &["inputTokens"])`, `{"inputTokens": 12}` and
/// `{"inputTokens": "1e3"}` give `input` 12 and 1000. `{"inputTokens": "12abc"}`,
/// `{"inputTokens": true}` and `{}` give no `input` at all, and so does any count that
/// `coerce` turns down.
fn read_numeric_counts(
    attributes: &JsonObject,
    rules: &[UsageRule],
    coerce: impl Fn(f64) -> Option<f64>,
) -> Usage {
    rules
        .iter()
        .filter_map(|&(destination, sources)| {
            let value = value_as_f64(select_first(attributes, sources, |_| true))?;
            Some((
                destination.to_owned(),
                check_usage_upper_bound(coerce(value)?)?,
            ))
        })
        .collect()
}

fn copy_missing_usage_fields(usage: &mut Usage, source: Option<&Value>, rules: &[(&str, &str)]) {
    for &(destination, source_key) in rules {
        if let Some(value) = value_as_f64(source.and_then(|value| value.get(source_key)))
            .and_then(check_usage_upper_bound)
        {
            usage.entry(destination.to_owned()).or_insert(value);
        }
    }
}

const OPENAI_USAGE_FIELDS: &[(&str, &str)] = &[
    ("input_cached_tokens", "cachedPromptTokens"),
    ("accepted_prediction_tokens", "acceptedPredictionTokens"),
    ("rejected_prediction_tokens", "rejectedPredictionTokens"),
    ("output_reasoning_tokens", "reasoningTokens"),
];
const ANTHROPIC_USAGE_FIELDS: &[(&str, &str)] = &[
    ("input_cache_creation", "cache_creation_input_tokens"),
    ("input_cached_tokens", "cache_read_input_tokens"),
];
const ANTHROPIC_CACHE_FIELDS: &[(&str, &str)] = &[
    ("input_cache_creation_5m", "ephemeral_5m_input_tokens"),
    ("input_cache_creation_1h", "ephemeral_1h_input_tokens"),
];
const BEDROCK_USAGE_FIELDS: &[(&str, &str)] = &[
    ("input_cache_read", "cacheReadInputTokens"),
    ("input_cache_write", "cacheWriteInputTokens"),
    ("input_cache_creation", "cacheCreationInputTokens"),
];

/// Compute provider token counts and derived totals, then retain valid non-negative integers.
pub fn extract_usage_details(
    attributes: &JsonObject,
    scope_name: &str,
    parse_cache: &mut JsonParseCache,
) -> IndexMap<String, Value> {
    let explicit = attributes
        .get("langfuse.observation.usage_details")
        .filter(|value| is_js_truthy(value));
    let mut usage = match explicit {
        Some(Value::String(_)) => match parse_cache.parse(explicit) {
            Some(Value::Object(value)) => normalize_explicit_usage(value),
            Some(_) => Usage::new(),
            None => provider_usage(attributes, scope_name, parse_cache),
        },
        Some(_) => Usage::new(),
        None => provider_usage(attributes, scope_name, parse_cache),
    };
    // Removing a provider prefix can turn a name into an array-index key.
    usage.sort_by_cached_key(|key, _| javascript_array_index(key));
    usage
        .into_iter()
        // Removing a provider prefix can also leave `__proto__`, which is never a usage name.
        .filter(|(key, _)| key != "__proto__")
        .filter(|(_, value)| valid_usage_count(*value) && check_usage_upper_bound(*value).is_some())
        .map(|(key, value)| (key, number_value(value)))
        .collect()
}

fn provider_usage(
    attributes: &JsonObject,
    scope_name: &str,
    parse_cache: &mut JsonParseCache,
) -> Usage {
    match scope_name {
        "genkit-tracer" => genkit_usage(attributes, parse_cache)
            .unwrap_or_else(|| generic_usage(attributes, scope_name, parse_cache)),
        "ai" => ai_sdk_usage(attributes, parse_cache)
            .unwrap_or_else(|| generic_usage(attributes, scope_name, parse_cache)),
        _ => generic_usage(attributes, scope_name, parse_cache),
    }
}

fn genkit_usage(attributes: &JsonObject, parse_cache: &mut JsonParseCache) -> Option<Usage> {
    let value = parse_cache
        .parse_or_self(attributes.get(GENKIT_IO[1]))
        .and_then(|value| value.get("usage"))
        .filter(|value| is_js_truthy(value))?;
    let Some(value) = value.as_object() else {
        return Some(Usage::new());
    };
    // OpenAI-compatible plugins count thoughts inside `outputTokens`, Gemini plugins beside
    // them. A total that differs from input + output shows the latter; without all three
    // counts, output is read as inclusive.
    let count = |key: &str| value.get(key).and_then(Value::as_f64);
    let thoughts_counted_apart = matches!(
        (count("inputTokens"), count("outputTokens"), count("totalTokens")),
        (Some(input), Some(output), Some(total)) if total != 0.0 && input + output != total
    );
    let mut usage = read_numeric_counts(value, GENKIT_USAGE_RULES, |value| {
        (value != 0.0).then_some(value)
    });
    if let Some(output) = usage.get("output").copied() {
        let reasoning = if thoughts_counted_apart {
            0.0
        } else {
            usage.get("output_reasoning").copied().unwrap_or(0.0)
        };
        usage.insert("output".to_owned(), (output - reasoning).max(0.0));
    }
    Some(usage)
}

/// Read AI SDK counts, as the TypeScript path does.
///
/// A span with `gen_ai.usage.input_tokens = 120` and no output count gives
/// `{input: 120, output: 0}`. `None` means the span's usage attributes are not in the form
/// the AI SDK writes, and the caller reads the generic usage attributes instead. A span
/// whose `ai.usage.reasoningTokens` is the text `n/a`, or whose
/// `ai.response.providerMetadata` is the cut-off JSON `{"anthropic":`, is such a span: with
/// no other usage attribute it has no usage, and with `gen_ai.usage.input_tokens = 120` it
/// has `{input: 120}`.
fn ai_sdk_usage(attributes: &JsonObject, parse_cache: &mut JsonParseCache) -> Option<Usage> {
    let mut usage = Usage::new();
    for &(destination, sources) in AI_USAGE_RULES {
        let count = match select_first(attributes, sources, |_| true) {
            // An absent or null input or output count is zero; an absent total stays absent.
            None if destination != "total" => Some(0.0),
            Some(Value::Null) => Some(0.0),
            // A count that is present but is not a number is unknown, not zero:
            // `gen_ai.usage.output_tokens = "NaN"` gives no `output`. Text is read when all of
            // it is a number, so `"1e3"` is 1000 where `parseInt` reads 1.
            source => value_as_f64(source)
                .map(f64::trunc)
                .and_then(check_usage_upper_bound),
        };
        if let Some(count) = count {
            usage.insert(destination.to_owned(), count);
        }
    }
    // A total that is present but null counts as zero, as it does on the TypeScript path; an
    // absent total stays absent.
    if attributes
        .get("ai.usage.tokens")
        .is_some_and(Value::is_null)
    {
        usage.insert("total".to_owned(), 0.0);
    }
    for (destination, source) in [
        ("input_cached_tokens", "ai.usage.cachedInputTokens"),
        ("output_reasoning_tokens", "ai.usage.reasoningTokens"),
    ] {
        let Some(attribute) = attributes.get(source) else {
            continue;
        };
        match parse_cache.parse(Some(attribute)) {
            // Text that is not JSON, such as `n/a`, or a null. A number such as `7` and JSON
            // such as `{"intValue": 7}` are read below.
            None | Some(Value::Null) => return None,
            Some(parsed) => {
                if let Some(value) = ai_usage_number(parsed) {
                    usage.insert(destination.to_owned(), value);
                }
            }
        }
    }
    let mut input_excludes_cache_tokens = false;
    let metadata = attributes
        .get("ai.response.providerMetadata")
        .filter(|value| is_js_truthy(value));
    if let Some(metadata) = metadata {
        let provider = parse_cache
            .parse(Some(metadata))
            .filter(|provider| ai_sdk_metadata_is_readable(provider))?;
        let anthropic = provider
            .get("anthropic")
            .and_then(|value| value.get("usage"));
        // Anthropic's own `input_tokens` leaves cache reads and writes out, so a reported
        // input equal to it has no cache tokens to subtract.
        input_excludes_cache_tokens = anthropic
            .and_then(|value| value.get("input_tokens"))
            .and_then(Value::as_f64)
            .is_some_and(|uncached| usage.get("input") == Some(&uncached));
        copy_missing_usage_fields(&mut usage, provider.get("openai"), OPENAI_USAGE_FIELDS);
        let cache_creation = anthropic
            .and_then(|value| value.get("cache_creation"))
            .filter(|value| matches!(value, Value::Object(_) | Value::Array(_)));
        if cache_creation.is_some() {
            // A TTL breakdown reserves the aggregate's position and zero remainder;
            // Bedrock's fallback must not replace that zero later.
            usage.insert(
                "input_cache_creation".to_owned(),
                value_as_f64(anthropic.and_then(|value| value.get("cache_creation_input_tokens")))
                    .and_then(check_usage_upper_bound)
                    .unwrap_or(0.0),
            );
        }
        copy_missing_usage_fields(&mut usage, anthropic, ANTHROPIC_USAGE_FIELDS);
        copy_missing_usage_fields(&mut usage, cache_creation, ANTHROPIC_CACHE_FIELDS);
        if cache_creation.is_some() {
            subtract_usage(
                &mut usage,
                "input_cache_creation",
                &["input_cache_creation_5m", "input_cache_creation_1h"],
            );
        }
        copy_missing_usage_fields(
            &mut usage,
            provider.get("bedrock").and_then(|value| value.get("usage")),
            BEDROCK_USAGE_FIELDS,
        );
    }
    let cache_tokens_in_input: &[&str] = if input_excludes_cache_tokens {
        &[]
    } else {
        &[
            "input_cached_tokens",
            "input_cache_creation",
            "input_cache_creation_5m",
            "input_cache_creation_1h",
            "input_cache_read",
        ]
    };
    subtract_usage(&mut usage, "input", cache_tokens_in_input);
    subtract_usage(&mut usage, "output", &["output_reasoning_tokens"]);
    Some(usage)
}

/// Whether the TypeScript path can read this provider metadata. It gives up on AI SDK usage
/// when the metadata or its Anthropic entry is not an object or array, or when the Anthropic
/// usage, the OpenAI entry or the Bedrock entry is null.
///
/// Readable: `{"openai": {"cachedPromptTokens": 3}}`, `{"anthropic": {"usage": {}}}`, `{}`.
/// Not readable: `7`, `{"anthropic": "x"}`, `{"anthropic": {"usage": null}}`,
/// `{"openai": null}`, `{"bedrock": null}`.
fn ai_sdk_metadata_is_readable(provider: &Value) -> bool {
    let is_container = |value: &Value| matches!(value, Value::Object(_) | Value::Array(_));
    let is_null = |value: Option<&Value>| matches!(value, Some(Value::Null));
    let anthropic = provider.get("anthropic");
    is_container(provider)
        && anthropic.is_none_or(is_container)
        && !is_null(anthropic.and_then(|value| value.get("usage")))
        && !is_null(provider.get("openai"))
        && !is_null(provider.get("bedrock"))
}

fn generic_usage(
    attributes: &JsonObject,
    scope_name: &str,
    parse_cache: &mut JsonParseCache,
) -> Usage {
    let usage_entries = javascript_entries(attributes)
        .into_iter()
        .filter_map(|(key, value)| {
            let key = key
                .as_str()
                .strip_prefix("gen_ai.usage.")
                .or_else(|| key.as_str().strip_prefix("llm.token_count."))?;
            (key != "cost").then_some((key, value))
        })
        .collect::<Vec<_>>();
    let has_usage_attributes = !usage_entries.is_empty();
    let mut generic = usage_entries
        .into_iter()
        .filter_map(|(key, value)| Some((key.to_owned(), usage_number(value)?)))
        .collect::<Usage>();
    // Claude Platform reports the cache-write TTL split outside gen_ai.usage.*.
    for (key, attribute) in CLAUDE_CACHE_WRITE_TTL_ATTRIBUTES {
        if has_usage_attributes && !generic.contains_key(key) {
            if let Some(value) = attributes.get(attribute).and_then(usage_number) {
                generic.insert(key.to_owned(), value);
            }
        }
    }
    let mut usage = normalize_generic_usage(generic);
    if scope_name == "gcp.vertex.agent" && !usage.contains_key("input_cached_tokens") {
        if let Some(cached) = parse_cache
            .parse_or_self(attributes.get(VERTEX_IO[0][1]))
            .and_then(|value| value.get("usage_metadata"))
            .and_then(|value| value_as_f64(value.get("cached_content_token_count")))
            .and_then(check_usage_upper_bound)
            .filter(|value| *value > 0.0)
        {
            usage.insert("input_cached_tokens".to_owned(), cached);
            subtract_usage(&mut usage, "input", &["input_cached_tokens"]);
        }
    }
    usage
}

fn sanitize_usage_value(value: &Value) -> Option<f64> {
    match value {
        Value::String(value) => parse_int_string(value.as_str()),
        value => nonnegative_integer(Some(value)),
    }
    .and_then(check_usage_upper_bound)
}

fn parse_int_string(value: &str) -> Option<f64> {
    let value = trim_javascript(value);
    let (negative, value) = match value.as_bytes().first() {
        Some(b'-') => (true, &value[1..]),
        Some(b'+') => (false, &value[1..]),
        _ => (false, value),
    };
    let digits = value
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .collect::<String>();
    if digits.is_empty() {
        return None;
    }
    let parsed = digits.parse::<f64>().ok()?;
    if (negative && parsed != 0.0) || !parsed.is_finite() {
        None
    } else {
        Some(parsed)
    }
}

fn usage_number(value: &Value) -> Option<f64> {
    // Number("") and Number(false) are zero; retaining them prevents later aliases from winning.
    let parse = |text: &str| {
        let text = trim_javascript(text);
        text.is_empty()
            .then_some(0.0)
            .or_else(|| parse_javascript_number(text))
            .filter(|value| value.is_finite())
    };
    match value {
        Value::Null => Some(0.0),
        Value::Bool(value) => Some(u8::from(*value) as f64),
        Value::Number(number) => number.as_f64().filter(|value| value.is_finite()),
        Value::String(text) => parse(text.as_str()),
        Value::Array(_) => parse(&javascript_string(value)),
        Value::Object(_) => None,
    }
    .and_then(check_usage_upper_bound)
}

pub fn extract_cost_details(
    attributes: &JsonObject,
    parse_cache: &mut JsonParseCache,
) -> BTreeMap<String, Value> {
    let explicit = attributes
        .get("langfuse.observation.cost_details")
        .filter(|value| is_js_truthy(value));
    match explicit {
        Some(Value::String(_)) => match parse_cache.parse(explicit) {
            Some(Value::Object(value)) => {
                return javascript_entries(value)
                    .into_iter()
                    .filter_map(|(key, value)| {
                        numeric_cost_value(value).map(|value| (key.as_str().to_owned(), value))
                    })
                    .collect();
            }
            Some(_) => return BTreeMap::new(),
            None => {}
        },
        Some(_) => return BTreeMap::new(),
        None => {}
    }
    let mut result = BTreeMap::new();
    let value = ["gen_ai.usage.cost", "llm.cost.total"]
        .iter()
        .filter_map(|key| attributes.get(*key))
        .find(|value| !is_empty(value));
    if let Some(value) = value.and_then(numeric_cost_value) {
        result.insert("total".to_owned(), value);
    }
    result
}

fn numeric_cost_value(value: &Value) -> Option<Value> {
    let number = match value {
        Value::Number(value) => value.as_f64()?,
        Value::String(value) => parse_javascript_number(value.as_str())?,
        Value::Null | Value::Bool(_) | Value::Array(_) | Value::Object(_) => return None,
    };
    number.is_finite().then(|| number_value(number))
}

fn ai_usage_number(parsed: &Value) -> Option<f64> {
    match parsed {
        value @ (Value::Number(_) | Value::String(_)) => value_as_f64(Some(value)),
        Value::Object(value) => value_as_f64(value.get("intValue")),
        Value::Null | Value::Bool(_) | Value::Array(_) => None,
    }
    .and_then(check_usage_upper_bound)
}

/// Mirror the three branches of the TypeScript `UsageDetails` union for an explicit
/// `langfuse.observation.usage_details` object. OpenAI shapes normalize their known fields and
/// retain numeric extensions; other objects keep each field after accepting integer numbers and
/// `parseInt`-compatible strings.
fn normalize_explicit_usage(object: &JsonObject) -> Usage {
    for shape in [&OPENAI_COMPLETION_USAGE, &OPENAI_RESPONSE_USAGE] {
        if let Some(usage) = normalize_openai_usage(object, shape) {
            return usage;
        }
    }

    let mut result = javascript_entries(object)
        .into_iter()
        .filter_map(|(key, value)| {
            sanitize_usage_value(value).map(|value| (key.as_str().to_owned(), value))
        })
        .collect::<Usage>();

    split_anthropic_cache_creation(object.get("cache_creation"), &mut result);
    result
}

const OPENAI_COMPLETION_USAGE: [&str; 5] = [
    "prompt_tokens",
    "completion_tokens",
    "total_tokens",
    "prompt_tokens_details",
    "completion_tokens_details",
];

const OPENAI_RESPONSE_USAGE: [&str; 5] = [
    "input_tokens",
    "output_tokens",
    "total_tokens",
    "input_tokens_details",
    "output_tokens_details",
];

fn normalize_openai_usage(object: &JsonObject, fields: &[&str; 5]) -> Option<Usage> {
    // An object without all three counts is not this shape; decide before building anything.
    let has_counts = fields[..3]
        .iter()
        .all(|source| nonnegative_integer(object.get(*source)).is_some());
    if !has_counts {
        return None;
    }
    let mut result = Usage::new();
    for (key, value) in javascript_entries(object) {
        if !fields.contains(&key.as_str()) {
            if let Some(value) = sanitize_usage_value(value) {
                result.insert(key.as_str().to_owned(), value);
            }
        }
    }
    split_anthropic_cache_creation(object.get("cache_creation"), &mut result);
    for (key, source) in [
        ("input", fields[0]),
        ("output", fields[1]),
        ("total", fields[2]),
    ] {
        // Keep canonical input/output names for valid siblings even when another
        // OpenAI count is too large to store. Omit only the oversized count.
        if let Some(count) = check_usage_upper_bound(nonnegative_integer(object.get(source))?) {
            result.insert(key.to_owned(), count);
        } else {
            result.shift_remove(key);
        }
    }
    for (direction, detail_key) in [("input", fields[3]), ("output", fields[4])] {
        let mut count = result.get(direction).copied();
        for (key, value) in openai_detail_map(object.get(detail_key))? {
            let Some(value) = check_usage_upper_bound(value) else {
                continue;
            };
            result.insert(format!("{direction}_{key}"), value);
            count = count.map(|count| (count - value).max(0.0));
        }
        if direction == "input" {
            let details = object
                .get(detail_key)
                .and_then(Value::as_object)
                .and_then(|details| details.get("cache_write_tokens_details"));
            split_openai_cache_write_details(details, &mut result, &mut count);
        }
        if let Some(count) = count {
            result.insert(direction.to_owned(), count);
        }
    }
    Some(result)
}

fn valid_usage_count(value: f64) -> bool {
    value.is_finite() && value >= 0.0 && value.fract() == 0.0
}

fn nonnegative_integer(value: Option<&Value>) -> Option<f64> {
    value?.as_f64().filter(|value| valid_usage_count(*value))
}

fn openai_detail_map(value: Option<&Value>) -> Option<Usage> {
    match value {
        None | Some(Value::Null) => Some(Usage::new()),
        Some(Value::Object(object)) => {
            let mut usage = Usage::new();
            for (key, value) in javascript_entries(object) {
                if let Some(count) = nonnegative_integer(Some(value)) {
                    usage.insert(key.as_str().to_owned(), count);
                }
            }
            Some(usage)
        }
        Some(Value::Bool(_) | Value::Number(_) | Value::String(_) | Value::Array(_)) => None,
    }
}

const OPENAI_CACHE_WRITE_FIELDS: &[(&str, &str)] = &[
    ("input_cache_write_30m_tokens", "ttl_30m_tokens"),
    ("input_cache_write_12h_tokens", "ttl_12h_tokens"),
];

fn split_openai_cache_write_details(
    details: Option<&Value>,
    result: &mut Usage,
    input: &mut Option<f64>,
) {
    let Some(Value::Object(details)) = details else {
        return;
    };
    let counts = OPENAI_CACHE_WRITE_FIELDS
        .iter()
        .filter_map(|&(destination, source)| {
            nonnegative_integer(details.get(source))
                .and_then(check_usage_upper_bound)
                .map(|value| (destination.to_owned(), value))
        })
        .collect::<Usage>();
    if counts.is_empty() {
        return;
    }
    let attributed = counts.values().sum::<f64>();
    result.extend(counts);
    let aggregate = result.get("input_cache_write_tokens").copied();
    if aggregate.is_none() && attributed > 0.0 {
        *input = input.map(|input| (input - attributed).max(0.0));
    }
    let remainder = aggregate.unwrap_or(0.0) - attributed;
    if remainder > 0.0 {
        result.insert("input_cache_write_tokens".to_owned(), remainder);
    } else {
        result.shift_remove("input_cache_write_tokens");
    }
}

fn split_anthropic_cache_creation(cache_creation: Option<&Value>, result: &mut Usage) {
    let Some(Value::Object(cache_creation)) = cache_creation else {
        return;
    };
    let counts = ANTHROPIC_CACHE_FIELDS
        .iter()
        .filter_map(|&(destination, source)| {
            nonnegative_integer(cache_creation.get(source))
                .and_then(check_usage_upper_bound)
                .map(|value| (destination.to_owned(), value))
        })
        .collect::<Usage>();
    if counts.is_empty() {
        return;
    }
    let attributed = counts.values().sum::<f64>();
    result.extend(counts);
    let remainder = result
        .get("cache_creation_input_tokens")
        .copied()
        .unwrap_or(0.0)
        - attributed;
    if remainder > 0.0 {
        result.insert("cache_creation_input_tokens".to_owned(), remainder);
    } else {
        result.shift_remove("cache_creation_input_tokens");
    }
}

fn subtract_usage(usage: &mut Usage, target: &str, terms: &[&str]) {
    let Some(value) = usage.get(target).copied().filter(|value| value.is_finite()) else {
        return;
    };
    let subtract = terms
        .iter()
        .filter_map(|key| usage.get(*key))
        .filter(|value| value.is_finite())
        .sum::<f64>();
    usage.insert(target.to_owned(), (value - subtract).max(0.0));
}

// Each alias list is ordered; its first matching source key supplies the canonical field. Keys
// outside the alias lists remain in the normalized details.
const GENERIC_USAGE: [UsageRule; 9] = [
    ("input", &["prompt_tokens", "input_tokens", "prompt"]),
    (
        "output",
        &["completion_tokens", "output_tokens", "completion"],
    ),
    ("total", &["total_tokens", "total"]),
    (
        "input_cached_tokens",
        &[
            "cache_read.input_tokens",
            "cache_read_input_tokens",
            "cache_read_tokens",
            "details.cache_read_tokens",
            "details.cache_read_input_tokens",
            "prompt_details.cache_read",
            "input_cached_tokens",
        ],
    ),
    (
        "input_cache_creation",
        &[
            "cache_creation.input_tokens",
            "cache_write.input_tokens",
            "cache_creation_input_tokens",
            "cache_write_tokens",
            "details.cache_write_tokens",
            "details.cache_creation_input_tokens",
            "prompt_details.cache_write",
            "input_cache_creation",
        ],
    ),
    (
        "input_cache_creation_5m",
        &["cache_creation.5m_input_tokens"],
    ),
    (
        "input_cache_creation_1h",
        &["cache_creation.1h_input_tokens"],
    ),
    (
        "output_reasoning_tokens",
        &[
            "reasoning.output_tokens",
            "reasoning_tokens",
            "details.reasoning_tokens",
            "completion_details.reasoning",
        ],
    ),
    ("output_audio_tokens", &["completion_details.audio"]),
];

const CLAUDE_CACHE_WRITE_TTL_ATTRIBUTES: [(&str, &str); 2] = [
    (
        "cache_creation.5m_input_tokens",
        "anthropic.usage.cache_creation.ephemeral_5m_input_tokens",
    ),
    (
        "cache_creation.1h_input_tokens",
        "anthropic.usage.cache_creation.ephemeral_1h_input_tokens",
    ),
];

type ModalityKey = (&'static str, &'static str);

// Usage type and semantic-convention name of each modality count, text first.
const INPUT_MODALITIES: [ModalityKey; 3] = [
    ("input_text_tokens", "text.input_tokens"),
    ("input_audio_tokens", "audio.input_tokens"),
    ("input_image_tokens", "image.input_tokens"),
];
const CACHED_INPUT_MODALITIES: [ModalityKey; 3] = [
    ("input_cached_text_tokens", "text.cache_read.input_tokens"),
    ("input_cached_audio_tokens", "audio.cache_read.input_tokens"),
    ("input_cached_image_tokens", "image.cache_read.input_tokens"),
];
const OUTPUT_MODALITIES: [ModalityKey; 3] = [
    ("output_text_tokens", "text.output_tokens"),
    ("output_audio_tokens", "audio.output_tokens"),
    ("output_image_tokens", "image.output_tokens"),
];

/// Modality counts that replace an aggregate, and the tokens they cover in it.
#[derive(Default)]
struct ModalityUsage {
    buckets: Usage,
    uncached: f64,
    cached: f64,
}

/// Replace an aggregate with its modality counts when they add up to it.
///
/// LiveKit and Microsoft.Extensions.AI send `input_tokens` together with
/// `input_text_tokens` and `input_audio_tokens`. Those are usage types and
/// include cached tokens, so keeping all of them counts and prices the same
/// tokens more than once. Semantic-convention names repeat the counts, but only
/// they carry images and the cached share.
fn take_modality_usage(
    raw: &mut Usage,
    aggregate: Option<f64>,
    modalities: [ModalityKey; 3],
    cached_modalities: Option<[ModalityKey; 3]>,
) -> ModalityUsage {
    let mut usage = ModalityUsage::default();
    let counts = modalities.map(|(usage_type, semconv_key)| {
        raw.get(usage_type)
            .or_else(|| raw.get(semconv_key))
            .copied()
            .unwrap_or(0.0)
    });
    let is_breakdown = modalities
        .iter()
        .any(|(usage_type, _)| raw.contains_key(*usage_type))
        && Some(counts.iter().sum::<f64>()) == aggregate;
    if !is_breakdown {
        return usage;
    }

    // Text on its own is what the aggregate already holds.
    let is_text_only = counts[1..].iter().all(|count| *count == 0.0);
    for (index, (usage_type, semconv_key)) in modalities.into_iter().enumerate() {
        let cached = cached_modalities.map(|keys| keys[index]);
        let cached_count = cached
            .and_then(|(_, semconv_key)| raw.shift_remove(semconv_key))
            .unwrap_or(0.0);
        let uncached_count = (counts[index] - cached_count).max(0.0);
        raw.shift_remove(usage_type);
        raw.shift_remove(semconv_key);

        if uncached_count > 0.0 && !is_text_only {
            usage.buckets.insert(usage_type.to_owned(), uncached_count);
            usage.uncached += uncached_count;
        }
        if let Some((cached_type, _)) = cached.filter(|_| cached_count > 0.0) {
            usage.buckets.insert(cached_type.to_owned(), cached_count);
            usage.cached += cached_count;
        }
    }
    usage
}

fn normalize_generic_usage(mut raw: Usage) -> Usage {
    let mut values =
        GENERIC_USAGE.map(|(_, sources)| sources.iter().find_map(|key| raw.get(*key)).copied());
    let [input, output, total, cached, creation, five_minute, one_hour, reasoning, audio] = values;
    let input_modalities = take_modality_usage(
        &mut raw,
        input,
        INPUT_MODALITIES,
        Some(CACHED_INPUT_MODALITIES),
    );
    let output_modalities = take_modality_usage(&mut raw, output, OUTPUT_MODALITIES, None);
    let breakdown = five_minute.unwrap_or(0.0) + one_hour.unwrap_or(0.0);
    let remainder = if creation.is_some() && (five_minute.is_some() || one_hour.is_some()) {
        (creation.unwrap_or(0.0) - breakdown).max(0.0)
    } else {
        creation.unwrap_or(0.0)
    };
    // Some emitters (e.g. OpenLLMetry-JS Gemini) report output_tokens exclusively of
    // reasoning_tokens while setting total_tokens to their sum.
    let reasoning_counted_apart = matches!(
        (input, output, total, reasoning),
        (Some(input), Some(output), Some(total), Some(reasoning))
            if reasoning > 0.0 && input + output + reasoning == total
    );
    // Keep the arithmetic order: cache TTLs split the aggregate before reducing total input.
    values[0] = input.map(|value| {
        (value - cached.unwrap_or(0.0) - remainder - breakdown - input_modalities.uncached).max(0.0)
    });
    values[1] = output.map(|value| {
        let reasoning_subtract = if reasoning_counted_apart {
            0.0
        } else {
            reasoning.unwrap_or(0.0)
        };
        (value - reasoning_subtract - audio.unwrap_or(0.0) - output_modalities.uncached).max(0.0)
    });
    values[3] = cached.map(|value| (value - input_modalities.cached).max(0.0));
    values[4] = creation.map(|_| remainder);
    let mut result = raw
        .into_iter()
        .filter(|(key, _)| {
            !GENERIC_USAGE
                .iter()
                .any(|(_, sources)| sources.contains(&key.as_str()))
        })
        .map(|(key, value)| {
            (
                key.strip_prefix("details.").unwrap_or(&key).to_owned(),
                value,
            )
        })
        .collect::<Usage>();
    for ((key, _), value) in GENERIC_USAGE.into_iter().zip(values) {
        if let Some(value) = value {
            result.insert(key.to_owned(), value);
        }
    }
    result.extend(input_modalities.buckets);
    result.extend(output_modalities.buckets);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::otel::value::json;

    #[test]
    fn generic_usage_replaces_aggregates_with_their_modality_breakdown() {
        let cases = [
            // A turn of a LiveKit realtime call: 5,376 input tokens are cached.
            (
                json!({
                    "gen_ai.usage.input_tokens": 6000,
                    "gen_ai.usage.output_tokens": 500,
                    "gen_ai.usage.cache_read.input_tokens": 5376,
                    "gen_ai.usage.text.input_tokens": 1200,
                    "gen_ai.usage.audio.input_tokens": 4800,
                    "gen_ai.usage.image.input_tokens": 0,
                    "gen_ai.usage.text.output_tokens": 100,
                    "gen_ai.usage.audio.output_tokens": 400,
                    "gen_ai.usage.input_text_tokens": 1200,
                    "gen_ai.usage.input_audio_tokens": 4800,
                    "gen_ai.usage.input_cached_tokens": 5376,
                    "gen_ai.usage.output_text_tokens": 100,
                    "gen_ai.usage.output_audio_tokens": 400,
                    "gen_ai.usage.text.cache_read.input_tokens": 1152,
                    "gen_ai.usage.audio.cache_read.input_tokens": 4224,
                    "gen_ai.usage.image.cache_read.input_tokens": 0,
                }),
                json!({
                    "input": 0, "output": 0, "input_cached_tokens": 0,
                    "input_text_tokens": 48, "input_cached_text_tokens": 1152,
                    "input_audio_tokens": 576, "input_cached_audio_tokens": 4224,
                    "output_text_tokens": 100, "output_audio_tokens": 400,
                }),
            ),
            // Image input has no usage type of its own in these spans.
            (
                json!({
                    "gen_ai.usage.input_tokens": 475,
                    "gen_ai.usage.input_text_tokens": 110,
                    "gen_ai.usage.input_audio_tokens": 65,
                    "gen_ai.usage.image.input_tokens": 300,
                }),
                json!({
                    "input": 0, "input_text_tokens": 110, "input_audio_tokens": 65,
                    "input_image_tokens": 300,
                }),
            ),
            // Text models have a price for `input`, but none for `input_text_tokens`.
            (
                json!({
                    "gen_ai.usage.input_tokens": 1000,
                    "gen_ai.usage.output_tokens": 50,
                    "gen_ai.usage.input_text_tokens": 1000,
                    "gen_ai.usage.output_text_tokens": 50,
                    "gen_ai.usage.input_cached_tokens": 200,
                }),
                json!({"input": 800, "output": 50, "input_cached_tokens": 200}),
            ),
            // Counts that do not add up to the aggregate are no breakdown of it.
            (
                json!({
                    "gen_ai.usage.output_tokens": 40,
                    "gen_ai.usage.output_audio_tokens": 5,
                }),
                json!({"output_audio_tokens": 5, "output": 40}),
            ),
        ];
        for (attrs, expected) in cases {
            let usage = extract_usage_details(
                attrs.as_object().unwrap(),
                "livekit-agents",
                &mut JsonParseCache::default(),
            );
            assert_eq!(json!(usage), expected, "{attrs}");
        }
    }

    #[test]
    fn generic_usage_splits_claude_platform_cache_write_ttls() {
        let attrs = json!({
            "gen_ai.usage.input_tokens": 6000,
            "gen_ai.usage.cache_write.input_tokens": 4500,
            "anthropic.usage.cache_creation.ephemeral_5m_input_tokens": 1500,
            "anthropic.usage.cache_creation.ephemeral_1h_input_tokens": 3000,
        });
        let usage = extract_usage_details(
            attrs.as_object().unwrap(),
            "com.anthropic.claude-platform",
            &mut JsonParseCache::default(),
        );
        for (key, expected) in [
            ("input", 1500),
            ("input_cache_creation", 0),
            ("input_cache_creation_5m", 1500),
            ("input_cache_creation_1h", 3000),
        ] {
            assert_eq!(usage.get(key), Some(&json!(expected)), "{key}");
        }
        assert_eq!(usage.len(), 4);
    }

    #[test]
    fn generic_usage_subtracts_cache_and_reasoning() {
        let attrs = json!({
            "gen_ai.usage.input_tokens": 10,
            "gen_ai.usage.cache_read_input_tokens": 3,
            "gen_ai.usage.output_tokens": 8,
            "gen_ai.usage.reasoning.output_tokens": 2,
            "gen_ai.usage.__proto__": 5,
        });
        let usage = extract_usage_details(
            attrs.as_object().unwrap(),
            "unknown",
            &mut JsonParseCache::default(),
        );
        assert_eq!(usage.get("input"), Some(&json!(7)));
        assert_eq!(usage.get("output"), Some(&json!(6)));
        assert_eq!(usage.get("__proto__"), None);
    }

    #[test]
    fn generic_usage_subtracts_reasoning_tokens_and_distinguishes_zero_from_absent() {
        let with_reasoning = json!({
            "gen_ai.usage.input_tokens": 120,
            "gen_ai.usage.output_tokens": 900,
            "gen_ai.usage.reasoning_tokens": 640,
        });
        let usage = extract_usage_details(
            with_reasoning.as_object().unwrap(),
            "opentelemetry.instrumentation.openai",
            &mut JsonParseCache::default(),
        );
        assert_eq!(usage.get("input"), Some(&json!(120)));
        assert_eq!(usage.get("output"), Some(&json!(260)));
        assert_eq!(usage.get("output_reasoning_tokens"), Some(&json!(640)));
        assert_eq!(usage.get("reasoning_tokens"), None);

        let with_zero = json!({
            "gen_ai.usage.input_tokens": 120,
            "gen_ai.usage.output_tokens": 900,
            "gen_ai.usage.reasoning_tokens": 0,
        });
        let zero_usage = extract_usage_details(
            with_zero.as_object().unwrap(),
            "opentelemetry.instrumentation.openai",
            &mut JsonParseCache::default(),
        );
        assert_eq!(zero_usage.get("output"), Some(&json!(900)));
        assert_eq!(zero_usage.get("output_reasoning_tokens"), Some(&json!(0)));
        assert_eq!(zero_usage.get("reasoning_tokens"), None);

        let without_reasoning = json!({
            "gen_ai.usage.input_tokens": 120,
            "gen_ai.usage.output_tokens": 900,
        });
        let absent_usage = extract_usage_details(
            without_reasoning.as_object().unwrap(),
            "opentelemetry.instrumentation.openai",
            &mut JsonParseCache::default(),
        );
        assert_eq!(absent_usage.get("output"), Some(&json!(900)));
        assert_eq!(absent_usage.get("output_reasoning_tokens"), None);

        let counted_apart = json!({
            "gen_ai.usage.input_tokens": 100,
            "gen_ai.usage.output_tokens": 337,
            "gen_ai.usage.reasoning_tokens": 320,
            "gen_ai.usage.total_tokens": 757,
        });
        let apart_usage = extract_usage_details(
            counted_apart.as_object().unwrap(),
            "@traceloop/instrumentation-google-generativeai",
            &mut JsonParseCache::default(),
        );
        assert_eq!(apart_usage.get("output"), Some(&json!(337)));
        assert_eq!(
            apart_usage.get("output_reasoning_tokens"),
            Some(&json!(320))
        );
        assert_eq!(apart_usage.get("total"), Some(&json!(757)));
        assert_eq!(apart_usage.get("reasoning_tokens"), None);

        let details_reasoning = json!({
            "gen_ai.usage.input_tokens": 31,
            "gen_ai.usage.output_tokens": 96,
            "gen_ai.usage.details.reasoning_tokens": 7,
        });
        let details_usage = extract_usage_details(
            details_reasoning.as_object().unwrap(),
            "pydantic-ai",
            &mut JsonParseCache::default(),
        );
        assert_eq!(details_usage.get("output"), Some(&json!(89)));
        assert_eq!(
            details_usage.get("output_reasoning_tokens"),
            Some(&json!(7))
        );
        assert_eq!(details_usage.get("reasoning_tokens"), None);
    }

    #[test]
    fn oversized_usage_preserves_other_buckets_before_provider_arithmetic() {
        use crate::otel::metadata::tests::CapturingRecorder;
        use std::sync::atomic::Ordering;

        let recorder = CapturingRecorder::default();
        let huge = u64::MAX as f64;
        for (scope, attributes) in [
            (
                "unknown",
                json!({"gen_ai.usage.input_tokens": 7, "gen_ai.usage.cache_read_input_tokens": huge}),
            ),
            (
                "ai",
                json!({"gen_ai.usage.input_tokens": 7, "ai.response.providerMetadata": json!({"openai": {"cachedPromptTokens": huge}}).to_string()}),
            ),
            (
                "genkit-tracer",
                json!({"genkit:output": json!({"usage": {"outputTokens": 7, "thoughtsTokens": huge}}).to_string()}),
            ),
            (
                "unknown",
                json!({"langfuse.observation.usage_details": json!({"input": 7, "too_large": huge}).to_string()}),
            ),
        ] {
            let usage = metrics::with_local_recorder(&recorder, || {
                extract_usage_details(
                    attributes.as_object().unwrap(),
                    scope,
                    &mut JsonParseCache::default(),
                )
            });
            let retained = if scope == "genkit-tracer" {
                "output"
            } else {
                "input"
            };
            assert_eq!(usage.get(retained), Some(&json!(7)), "{scope}: {usage:?}");
            assert!(
                usage.values().all(|value| value.as_f64().unwrap() < huge),
                "{scope}: {usage:?}"
            );
        }
        let recorded = recorder.0.into_inner().unwrap();
        assert!(
            recorded
                .iter()
                .map(|(_, value)| value.load(Ordering::Relaxed))
                .sum::<u64>()
                >= 4
        );
        assert!(recorded
            .iter()
            .all(|(key, _)| key.name() == "langfuse.ingestion.usage_details.validation_failure"));
    }

    #[test]
    fn oversized_openai_fields_do_not_discard_normalized_siblings() {
        for fields in [&OPENAI_COMPLETION_USAGE, &OPENAI_RESPONSE_USAGE] {
            for (index, canonical) in ["input", "output", "total", "input", "output"]
                .iter()
                .enumerate()
            {
                let mut object = serde_json::json!({
                    (fields[0]): 10, (fields[1]): 5, (fields[2]): 15,
                    (fields[3]): {"audio_tokens": 2}, (fields[4]): {"audio_tokens": 2},
                    "input": 999, "output": 999, "total": 999,
                });
                let mut expected = json!({
                    "input": 8, "output": 3, "total": 15,
                    "input_audio_tokens": 2, "output_audio_tokens": 2,
                });
                if index < 3 {
                    object[fields[index]] = serde_json::json!(u64::MAX as f64);
                    expected.as_object_mut().unwrap().shift_remove(*canonical);
                } else {
                    object[fields[index]]["cached_tokens"] = serde_json::json!(u64::MAX as f64);
                }
                let attrs = json!({"langfuse.observation.usage_details": object.to_string()});
                let usage = extract_usage_details(
                    attrs.as_object().unwrap(),
                    "langfuse-sdk",
                    &mut JsonParseCache::default(),
                );
                assert_eq!(json!(usage), expected, "{}: {object}", fields[index]);
            }
        }
    }

    #[test]
    fn generic_usage_coerces_values_before_selecting_aliases() {
        let attrs = json!({
            "gen_ai.usage.input_tokens": " 100 ",
            "gen_ai.usage.output_tokens": "0x10",
            "gen_ai.usage.cache_read_input_tokens": "\u{feff}3",
        });
        let usage = extract_usage_details(
            attrs.as_object().unwrap(),
            "unknown",
            &mut JsonParseCache::default(),
        );
        assert_eq!(usage.get("input"), Some(&json!(97)));
        assert_eq!(usage.get("output"), Some(&json!(16)));
        assert_eq!(usage.get("input_cached_tokens"), Some(&json!(3)));

        for (primary, expected) in [
            (json!(""), 0),
            (json!(" \t\u{feff}"), 0),
            (json!(true), 1),
            (json!(false), 0),
            (json!(null), 0),
            (json!([]), 0),
            (json!([null]), 0),
            (json!([["12"]]), 12),
            (json!(["0x10"]), 16),
            (json!([true]), 120),
            (json!([1, 2]), 120),
            (json!({}), 120),
            (json!("unknown"), 120),
        ] {
            let attrs = json!({
                "gen_ai.usage.prompt_tokens": primary,
                "gen_ai.usage.input_tokens": 120,
            });
            let usage = extract_usage_details(
                attrs.as_object().unwrap(),
                "unknown",
                &mut JsonParseCache::default(),
            );
            assert_eq!(
                usage.get("input"),
                Some(&json!(expected)),
                "primary={primary:?}"
            );
        }
    }

    #[test]
    fn genkit_missing_usage_falls_back_but_invalid_shapes_do_not() {
        let attrs = json!({
            "genkit:output": {"text": "done"},
            "gen_ai.usage.input_tokens": 7,
        });
        let usage = extract_usage_details(
            attrs.as_object().unwrap(),
            "genkit-tracer",
            &mut JsonParseCache::default(),
        );
        assert_eq!(usage.get("input"), Some(&json!(7)));

        for (counts, expected) in [
            (
                json!({"outputTokens": 0, "thoughtsTokens": 7}),
                json!({"output_reasoning": 7}),
            ),
            (
                json!({"outputTokens": -1, "thoughtsTokens": 0}),
                json!({"output": 0}),
            ),
            (json!({"outputTokens": -1}), json!({"output": 0})),
            (json!({"outputTokens": 7}), json!({"output": 7})),
        ] {
            let attrs = json!({"genkit:output": {"usage": counts}});
            let usage = extract_usage_details(
                attrs.as_object().unwrap(),
                "genkit-tracer",
                &mut JsonParseCache::default(),
            );
            assert_eq!(json!(usage), expected, "{counts}");
        }

        for usage in [json!([]), json!("text")] {
            let attrs = json!({
                "genkit:output": {"usage": usage},
                "gen_ai.usage.input_tokens": 7,
            });
            assert!(extract_usage_details(
                attrs.as_object().unwrap(),
                "genkit-tracer",
                &mut JsonParseCache::default(),
            )
            .is_empty());
        }
    }

    #[test]
    fn genkit_keeps_output_when_the_total_counts_thoughts_apart() {
        for (counts, expected_output) in [
            // Gemini: 100 + 200 + 1500 = 1800.
            (
                json!({"inputTokens": 100, "outputTokens": 200, "thoughtsTokens": 1500, "totalTokens": 1800}),
                200,
            ),
            // OpenAI-compatible: 1618 + 337 = 1955, so the 320 are part of the 337.
            (
                json!({"inputTokens": 1618, "outputTokens": 337, "thoughtsTokens": 320, "totalTokens": 1955}),
                17,
            ),
            // A missing or zero count proves nothing.
            (
                json!({"inputTokens": 1618, "outputTokens": 337, "thoughtsTokens": 320}),
                17,
            ),
            (
                json!({"outputTokens": 337, "thoughtsTokens": 320, "totalTokens": 1955}),
                17,
            ),
            (
                json!({"inputTokens": 1618, "outputTokens": 337, "thoughtsTokens": 320, "totalTokens": 0}),
                17,
            ),
        ] {
            let attrs = json!({"genkit:output": {"usage": counts}});
            let usage = extract_usage_details(
                attrs.as_object().unwrap(),
                "genkit-tracer",
                &mut JsonParseCache::default(),
            );
            assert_eq!(
                usage.get("output"),
                Some(&json!(expected_output)),
                "{counts}"
            );
        }
    }

    #[test]
    fn explicit_usage_fallback_matches_javascript_truthiness() {
        let cases = [
            (None, true),
            (Some(json!(null)), true),
            (Some(json!(false)), true),
            (Some(json!(0)), true),
            (Some(json!("")), true),
            (Some(json!({})), false),
            (Some(json!([])), false),
            (Some(json!("null")), false),
            (Some(json!("[]")), false),
            (Some(json!("not-json")), true),
        ];
        for (explicit, should_fallback) in cases {
            let mut attrs = json!({
                "gen_ai.usage.input_tokens": 7,
                "gen_ai.usage.cost": 3,
            });
            if let Some(explicit) = explicit {
                let object = attrs.as_object_mut().unwrap();
                object.insert(
                    "langfuse.observation.usage_details".into(),
                    explicit.clone(),
                );
                object.insert("langfuse.observation.cost_details".into(), explicit);
            }
            let usage = extract_usage_details(
                attrs.as_object().unwrap(),
                "unknown",
                &mut JsonParseCache::default(),
            );
            assert_eq!(
                usage.contains_key("input"),
                should_fallback,
                "explicit={:?}",
                attrs.get("langfuse.observation.usage_details")
            );
            let costs =
                extract_cost_details(attrs.as_object().unwrap(), &mut JsonParseCache::default());
            assert_eq!(costs.contains_key("total"), should_fallback);
        }
    }

    #[test]
    fn generic_usage_subtracts_cache_write_ttl_breakdown_from_input() {
        let attrs = json!({
            "gen_ai.usage.input_tokens": 100,
            "gen_ai.usage.cache_creation.input_tokens": 30,
            "gen_ai.usage.cache_creation.5m_input_tokens": 20,
            "gen_ai.usage.cache_creation.1h_input_tokens": 5,
        });
        let usage = extract_usage_details(
            attrs.as_object().unwrap(),
            "unknown",
            &mut JsonParseCache::default(),
        );
        assert_eq!(usage.get("input"), Some(&json!(70)));
        assert_eq!(usage.get("input_cache_creation"), Some(&json!(5)));
        assert_eq!(usage.get("input_cache_creation_5m"), Some(&json!(20)));
        assert_eq!(usage.get("input_cache_creation_1h"), Some(&json!(5)));
    }

    #[test]
    fn ai_usage_preserves_missing_counts_and_anthropic_precedence() {
        // Check every combination of absent input/output/total before storage sorts map keys.
        for present in 0..8 {
            let attributes = [
                "gen_ai.usage.input_tokens",
                "gen_ai.usage.output_tokens",
                "ai.usage.tokens",
            ]
            .into_iter()
            .enumerate()
            .filter(|(index, _)| present & (1 << index) != 0)
            .map(|(_, key)| (key.into(), json!(120)))
            .collect();
            let usage = extract_usage_details(&attributes, "ai", &mut JsonParseCache::default());
            let mut expected = vec!["input", "output"];
            if present & 4 != 0 {
                expected.push("total");
            }
            assert_eq!(
                usage.keys().map(String::as_str).collect::<Vec<_>>(),
                expected
            );
        }
        // A null total is a reported zero, unlike the absent total above.
        let attributes = json!({"gen_ai.usage.input_tokens": 5, "ai.usage.tokens": null});
        let usage = extract_usage_details(
            attributes.as_object().unwrap(),
            "ai",
            &mut JsonParseCache::default(),
        );
        assert_eq!(usage.get("total"), Some(&json!(0)));
        for (aggregate, expected_input, expected_creation) in [(Some(30), 60, 5), (None, 65, 0)] {
            let mut anthropic_usage = json!({
                "cache_read_input_tokens": 10,
                "cache_creation": {"ephemeral_5m_input_tokens": 20, "ephemeral_1h_input_tokens": 5}
            });
            if let Some(aggregate) = aggregate {
                anthropic_usage
                    .as_object_mut()
                    .unwrap()
                    .insert("cache_creation_input_tokens".into(), json!(aggregate));
            }
            let attributes = json!({
                "gen_ai.usage.input_tokens": 100, "gen_ai.usage.output_tokens": 50,
                "ai.response.providerMetadata": {
                    "anthropic": {"usage": anthropic_usage},
                    "bedrock": {"usage": {"cacheCreationInputTokens": 99}}
                }
            });
            let usage = extract_usage_details(
                attributes.as_object().unwrap(),
                "ai",
                &mut JsonParseCache::default(),
            );
            assert_eq!(
                usage.into_iter().collect::<Vec<_>>(),
                [
                    ("input", expected_input),
                    ("output", 50),
                    ("input_cache_creation", expected_creation),
                    ("input_cached_tokens", 10),
                    ("input_cache_creation_5m", 20),
                    ("input_cache_creation_1h", 5)
                ]
                .into_iter()
                .map(|(key, value)| (key.to_owned(), json!(value)))
                .collect::<Vec<_>>()
            );
        }
    }

    #[test]
    fn ai_usage_keeps_input_that_equals_anthropic_uncached_input() {
        for (reported_input, expected_input) in [
            // AI SDK v5 reports Anthropic's `input_tokens` unchanged.
            (6778, 6778),
            // Later versions report input_tokens + cache read + cache write.
            (6778 + 23333 + 40, 6778),
        ] {
            let attributes = json!({
                "gen_ai.usage.input_tokens": reported_input,
                "gen_ai.usage.output_tokens": 50,
                "ai.response.providerMetadata": {"anthropic": {"usage": {
                    "input_tokens": 6778,
                    "cache_read_input_tokens": 23333,
                    "cache_creation_input_tokens": 40,
                }}},
            });
            let usage = extract_usage_details(
                attributes.as_object().unwrap(),
                "ai",
                &mut JsonParseCache::default(),
            );
            assert_eq!(usage.get("input"), Some(&json!(expected_input)));
            assert_eq!(usage.get("input_cached_tokens"), Some(&json!(23333)));
            assert_eq!(usage.get("input_cache_creation"), Some(&json!(40)));
        }
    }

    #[test]
    fn ai_metadata_errors_preserve_independent_token_counts() {
        for metadata in ["{broken", "null", r#"{"openai":null}"#] {
            let attributes = json!({
                "gen_ai.usage.input_tokens": 100,
                "gen_ai.usage.output_tokens": 50,
                "ai.response.providerMetadata": metadata,
            });
            let usage = extract_usage_details(
                attributes.as_object().unwrap(),
                "ai",
                &mut JsonParseCache::default(),
            );
            assert_eq!(usage.get("input"), Some(&json!(100)));
            assert_eq!(usage.get("output"), Some(&json!(50)));
        }
    }

    #[test]
    fn usage_schema_discards_fractional_and_negative_counts_but_parses_strings() {
        let attributes = json!({"langfuse.observation.usage_details": json!({
            "integer": 3, "fractional": 3.5, "negative": -1,
            "string": " 12tokens", "decimal_string": "4.9",
            "bom": "\u{feff}12", "next_line": "\u{0085}12",
            "__proto__": 1,
        }).to_string()});
        let sanitized = extract_usage_details(
            attributes.as_object().unwrap(),
            "langfuse-sdk",
            &mut JsonParseCache::default(),
        );
        assert_eq!(
            sanitized,
            IndexMap::from([
                ("integer".to_owned(), json!(3)),
                ("string".to_owned(), json!(12)),
                ("decimal_string".to_owned(), json!(4)),
                ("bom".to_owned(), json!(12)),
            ])
        );
    }

    #[test]
    fn openai_nested_cache_write_details_are_split_by_ttl() {
        for (details, input, aggregate) in [
            (
                json!({
                    "cache_write_tokens_details": {"ttl_30m_tokens": 200, "ttl_12h_tokens": 300},
                    "cache_write_tokens": 500,
                }),
                500,
                None,
            ),
            (
                json!({
                    "cache_write_tokens": 600,
                    "cache_write_tokens_details": {"ttl_30m_tokens": 200, "ttl_12h_tokens": 300},
                }),
                400,
                Some(json!(100)),
            ),
            (
                json!({
                    "cache_write_tokens_details": {"ttl_30m_tokens": 200, "ttl_12h_tokens": 300},
                    "future_nested_details": {"extra": 10},
                }),
                500,
                None,
            ),
        ] {
            let attributes = json!({
                "langfuse.observation.usage_details": json!({
                    "input_tokens": 1000,
                    "output_tokens": 50,
                    "total_tokens": 1050,
                    "input_tokens_details": details,
                }).to_string(),
            });
            let usage = extract_usage_details(
                attributes.as_object().unwrap(),
                "langfuse-sdk",
                &mut JsonParseCache::default(),
            );
            assert_eq!(usage.get("input"), Some(&json!(input)), "{details}");
            assert_eq!(
                usage.get("input_cache_write_tokens"),
                aggregate.as_ref(),
                "{details}"
            );
            assert_eq!(usage.get("input_cache_write_30m_tokens"), Some(&json!(200)));
            assert_eq!(usage.get("input_cache_write_12h_tokens"), Some(&json!(300)));
            assert_eq!(usage.get("total"), Some(&json!(1050)));
        }
    }

    #[test]
    fn openai_token_details_ignore_unknown_non_integer_and_deeply_nested_fields() {
        let attributes = json!({
            "langfuse.observation.usage_details": json!({
                "input_tokens": 1000,
                "output_tokens": 50,
                "total_tokens": 1050,
                "input_tokens_details": {
                    "cached_tokens": 100,
                    "cache_write_tokens": 300,
                    "cache_write_tokens_details": {
                        "ttl_30m_tokens": 100,
                        "ttl_12h_tokens": 200,
                        "metadata": {"region": "us"},
                        "label": "extended",
                    },
                    "cache_hit": true,
                    "tier": "priority",
                    "ratio": 0.75,
                    "negative": -5,
                    "segments": [1, 2, 3],
                    "deep_nested": {"level1": {"level2": 42}},
                },
                "output_tokens_details": {
                    "reasoning_tokens": 10,
                    "mode": "high",
                    "nested": {"deep": {"count": 3}},
                },
            }).to_string(),
        });
        let usage = extract_usage_details(
            attributes.as_object().unwrap(),
            "langfuse-sdk",
            &mut JsonParseCache::default(),
        );
        assert_eq!(usage.get("input"), Some(&json!(600)));
        assert_eq!(usage.get("input_cached_tokens"), Some(&json!(100)));
        assert_eq!(usage.get("input_cache_write_30m_tokens"), Some(&json!(100)));
        assert_eq!(usage.get("input_cache_write_12h_tokens"), Some(&json!(200)));
        assert_eq!(usage.get("output"), Some(&json!(40)));
        assert_eq!(usage.get("output_reasoning_tokens"), Some(&json!(10)));
        assert_eq!(usage.get("total"), Some(&json!(1050)));
        assert_eq!(usage.get("input_tokens"), None);
    }

    #[test]
    fn openai_usage_keeps_valid_extension_fields() {
        let attributes = json!({
            "langfuse.observation.usage_details": json!({
                "prompt_tokens": 2,
                "completion_tokens": 3,
                "total_tokens": 5,
                "cost": 7,
                "__proto__": 9,
                "prompt_tokens_details": {"cached_tokens": 1, "__proto__": "x"},
            }).to_string(),
        });
        let usage = extract_usage_details(
            attributes.as_object().unwrap(),
            "langfuse-sdk",
            &mut JsonParseCache::default(),
        );
        assert_eq!(usage.get("total"), Some(&json!(5)));
        assert_eq!(usage.get("cost"), Some(&json!(7)));
        assert_eq!(
            usage.keys().map(String::as_str).collect::<Vec<_>>(),
            ["cost", "input", "output", "total", "input_cached_tokens"]
        );
    }

    #[test]
    fn cost_details_keep_finite_numbers_and_numeric_strings() {
        let attributes = json!({
            "langfuse.observation.cost_details": json!({
                "number": 1.25,
                "negative": -2,
                "string": "1.25",
                "trimmed": " 2.5 ",
                "hex": "0x10",
                "bom": "\u{feff}3.5",
                "infinity": "Infinity",
                "currency": "USD",
                "blank": " ",
                "null": null,
                "object": {"value": 1},
                "__proto__": 0,
            }).to_string(),
        });
        let costs = extract_cost_details(
            attributes.as_object().unwrap(),
            &mut JsonParseCache::default(),
        );
        assert_eq!(
            costs,
            BTreeMap::from([
                ("number".to_owned(), json!(1.25)),
                ("negative".to_owned(), json!(-2)),
                ("string".to_owned(), json!(1.25)),
                ("trimmed".to_owned(), json!(2.5)),
                ("hex".to_owned(), json!(16)),
                ("bom".to_owned(), json!(3.5)),
            ])
        );

        let fallback = json!({"gen_ai.usage.cost": "\u{feff}4.5"});
        assert_eq!(
            extract_cost_details(
                fallback.as_object().unwrap(),
                &mut JsonParseCache::default(),
            ),
            BTreeMap::from([("total".to_owned(), json!(4.5))])
        );
        for value in [json!("USD"), json!(false), json!(" ")] {
            let attributes = json!({"gen_ai.usage.cost": value, "llm.cost.total": 9});
            assert!(extract_cost_details(
                attributes.as_object().unwrap(),
                &mut JsonParseCache::default(),
            )
            .is_empty());
        }
        for (text, bits) in [
            ("0x1000000000000081", 0x43b0000000000001),
            ("0x1000000000000080000000000000000001", 0x4830000000000001),
        ] {
            let attributes = json!({"gen_ai.usage.cost": text});
            let costs = extract_cost_details(
                attributes.as_object().unwrap(),
                &mut JsonParseCache::default(),
            );
            assert_eq!(costs["total"].as_f64().unwrap().to_bits(), bits);
        }
    }
}
