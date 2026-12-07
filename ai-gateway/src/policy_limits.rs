//! Request-body enforcement for model access policy reasoning and fast-mode limits.
use std::{borrow::Cow, fmt, ops::Range};

use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::value::RawValue;

use crate::{
    providers::Route,
    resolution::{ReasoningLevel, ReasoningLevelCap, RequestPolicyLimits, ResolutionError},
};

/// Byte location of a top-level request member checked against policy limits.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum RawField {
    #[default]
    Absent,
    Present(Range<usize>),
    /// Duplicate keys are ambiguous across JSON parsers, so active limits reject them.
    Duplicated,
}

/// Top-level request members inspected by policy limits, located once during request parsing.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct PolicyRequestFields {
    pub reasoning_effort: RawField,
    pub reasoning: RawField,
    pub service_tier: RawField,
    pub output_config: RawField,
    pub thinking: RawField,
    pub speed: RawField,
    pub extra_body: RawField,
    pub enable_thinking: RawField,
    pub thinking_budget: RawField,
}

/// Enforces `limits` against explicit request parameters only; omitted reasoning
/// effort passes unchanged on every format.
pub(crate) fn check_request(
    route: Route,
    limits: RequestPolicyLimits,
    body: &[u8],
    fields: &PolicyRequestFields,
) -> Result<(), ResolutionError> {
    if limits.allow_fast_mode && limits.max_reasoning_level.is_none() {
        return Ok(());
    }
    match route {
        Route::OpenAiChatCompletions => {
            if !limits.allow_fast_mode {
                check_openai_service_tier(body, &fields.service_tier)?;
                check_anthropic_speed(body, &fields.speed)?;
            }
            if let Some(cap) = limits.max_reasoning_level {
                check_effort_field(body, &fields.reasoning_effort, cap)?;
                check_reasoning_object(body, &fields.reasoning, cap)?;
                check_google_extra_body(body, &fields.extra_body, cap)?;
                check_enable_thinking(body, &fields.enable_thinking, cap)?;
                check_budget_field(body, &fields.thinking_budget, cap)?;
            }
            Ok(())
        }
        Route::OpenAiResponses | Route::OpenAiResponsesCompact => {
            if !limits.allow_fast_mode {
                check_openai_service_tier(body, &fields.service_tier)?;
                check_anthropic_speed(body, &fields.speed)?;
            }
            if let Some(cap) = limits.max_reasoning_level {
                check_reasoning_object(body, &fields.reasoning, cap)?;
            }
            Ok(())
        }
        Route::AnthropicMessages => {
            if !limits.allow_fast_mode {
                check_anthropic_speed(body, &fields.speed)?;
                check_openai_service_tier(body, &fields.service_tier)?;
            }
            if let Some(cap) = limits.max_reasoning_level {
                check_output_config_effort(body, &fields.output_config, cap)?;
                check_anthropic_thinking(body, &fields.thinking, cap)?;
            }
            Ok(())
        }
        Route::OpenAiDecisions | Route::OpenAiEmbeddings | Route::AnthropicCountTokens => Ok(()),
    }
}

fn check_openai_service_tier(body: &[u8], field: &RawField) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::FastModeNotAllowed)? else {
        return Ok(());
    };
    if slice == b"null" {
        return Ok(());
    }
    let Ok(tier) = serde_json::from_slice::<String>(slice) else {
        return Ok(());
    };
    if tier.eq_ignore_ascii_case("fast")
        || tier.eq_ignore_ascii_case("priority")
        || tier.eq_ignore_ascii_case("ultrafast")
    {
        return Err(ResolutionError::FastModeNotAllowed);
    }
    Ok(())
}

fn check_anthropic_speed(body: &[u8], field: &RawField) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::FastModeNotAllowed)? else {
        return Ok(());
    };
    if slice == b"null" {
        return Ok(());
    }
    let Ok(speed) = serde_json::from_slice::<String>(slice) else {
        return Ok(());
    };
    if speed.eq_ignore_ascii_case("fast") {
        return Err(ResolutionError::FastModeNotAllowed);
    }
    Ok(())
}

fn check_effort_field(
    body: &[u8],
    field: &RawField,
    cap: ReasoningLevelCap,
) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::ReasoningLevelNotAllowed)? else {
        return Ok(());
    };
    check_effort_bytes(slice, cap)
}

fn check_reasoning_object(
    body: &[u8],
    field: &RawField,
    cap: ReasoningLevelCap,
) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::ReasoningLevelNotAllowed)? else {
        return Ok(());
    };
    if slice == b"null" {
        return Ok(());
    }
    let ObjectScan::Members([effort, max_tokens, enabled]) =
        extract_object_members(slice, &["effort", "max_tokens", "enabled"])
    else {
        return Ok(());
    };
    match effort {
        NestedField::Absent => {}
        NestedField::Duplicated => return Err(ResolutionError::ReasoningLevelNotAllowed),
        NestedField::Present(raw) => check_effort_bytes(raw.get().as_bytes(), cap)?,
    }
    match max_tokens {
        NestedField::Absent => {}
        NestedField::Duplicated => return Err(ResolutionError::ReasoningLevelNotAllowed),
        NestedField::Present(raw) => check_budget_bytes(raw.get().as_bytes(), cap)?,
    }
    match enabled {
        NestedField::Absent => Ok(()),
        NestedField::Duplicated => Err(ResolutionError::ReasoningLevelNotAllowed),
        NestedField::Present(raw) => check_enable_bool_bytes(raw.get().as_bytes(), cap),
    }
}

fn check_google_extra_body(
    body: &[u8],
    field: &RawField,
    cap: ReasoningLevelCap,
) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::ReasoningLevelNotAllowed)? else {
        return Ok(());
    };
    if slice == b"null" {
        return Ok(());
    }
    let ObjectScan::Members([google]) = extract_object_members(slice, &["google"]) else {
        return Ok(());
    };
    let google_raw = match google {
        NestedField::Absent => return Ok(()),
        NestedField::Duplicated => return Err(ResolutionError::ReasoningLevelNotAllowed),
        NestedField::Present(raw) if raw.get() == "null" => return Ok(()),
        NestedField::Present(raw) => raw.get().as_bytes(),
    };
    let ObjectScan::Members([snake_config, camel_config]) =
        extract_object_members(google_raw, &["thinking_config", "thinkingConfig"])
    else {
        return Ok(());
    };
    let config_raw = match merge_nested_aliases(snake_config, camel_config) {
        NestedField::Absent => return Ok(()),
        NestedField::Duplicated => return Err(ResolutionError::ReasoningLevelNotAllowed),
        NestedField::Present(raw) if raw.get() == "null" => return Ok(()),
        NestedField::Present(raw) => raw.get().as_bytes(),
    };
    let ObjectScan::Members([snake_level, camel_level, snake_budget, camel_budget]) =
        extract_object_members(
            config_raw,
            &[
                "thinking_level",
                "thinkingLevel",
                "thinking_budget",
                "thinkingBudget",
            ],
        )
    else {
        return Ok(());
    };
    match merge_nested_aliases(snake_level, camel_level) {
        NestedField::Absent => {}
        NestedField::Duplicated => return Err(ResolutionError::ReasoningLevelNotAllowed),
        NestedField::Present(raw) => check_effort_bytes(raw.get().as_bytes(), cap)?,
    }
    match merge_nested_aliases(snake_budget, camel_budget) {
        NestedField::Absent => Ok(()),
        NestedField::Duplicated => Err(ResolutionError::ReasoningLevelNotAllowed),
        NestedField::Present(raw) => check_budget_bytes(raw.get().as_bytes(), cap),
    }
}

fn merge_nested_aliases<'a>(a: NestedField<'a>, b: NestedField<'a>) -> NestedField<'a> {
    match (a, b) {
        (NestedField::Absent, other) | (other, NestedField::Absent) => other,
        _ => NestedField::Duplicated,
    }
}

fn check_enable_thinking(
    body: &[u8],
    field: &RawField,
    cap: ReasoningLevelCap,
) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::ReasoningLevelNotAllowed)? else {
        return Ok(());
    };
    check_enable_bool_bytes(slice, cap)
}

fn check_enable_bool_bytes(slice: &[u8], cap: ReasoningLevelCap) -> Result<(), ResolutionError> {
    if slice == b"null" {
        return Ok(());
    }
    let Ok(enabled) = serde_json::from_slice::<bool>(slice) else {
        return Ok(());
    };
    if enabled && !allows_non_disabled_thinking(cap) {
        return Err(ResolutionError::ReasoningLevelNotAllowed);
    }
    Ok(())
}

fn check_budget_field(
    body: &[u8],
    field: &RawField,
    cap: ReasoningLevelCap,
) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::ReasoningLevelNotAllowed)? else {
        return Ok(());
    };
    check_budget_bytes(slice, cap)
}

fn check_budget_bytes(slice: &[u8], cap: ReasoningLevelCap) -> Result<(), ResolutionError> {
    if slice == b"null" {
        return Ok(());
    }
    let Ok(budget) = serde_json::from_slice::<i64>(slice) else {
        return Err(ResolutionError::ReasoningLevelNotAllowed);
    };
    check_level(budget_tokens_to_level(budget), cap)
}

fn check_output_config_effort(
    body: &[u8],
    field: &RawField,
    cap: ReasoningLevelCap,
) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::ReasoningLevelNotAllowed)? else {
        return Ok(());
    };
    if slice == b"null" {
        return Ok(());
    }
    match extract_object_members(slice, &["effort"]) {
        ObjectScan::NotObject => Ok(()),
        ObjectScan::Members([member]) => match member {
            NestedField::Absent => Ok(()),
            NestedField::Duplicated => Err(ResolutionError::ReasoningLevelNotAllowed),
            NestedField::Present(raw) => check_effort_bytes(raw.get().as_bytes(), cap),
        },
    }
}

fn check_anthropic_thinking(
    body: &[u8],
    field: &RawField,
    cap: ReasoningLevelCap,
) -> Result<(), ResolutionError> {
    let Some(slice) = field_slice(body, field, ResolutionError::ReasoningLevelNotAllowed)? else {
        return Ok(());
    };
    if slice == b"null" {
        return Ok(());
    }
    let ObjectScan::Members([kind_field, budget_field]) =
        extract_object_members(slice, &["type", "budget_tokens"])
    else {
        return Ok(());
    };
    if matches!(kind_field, NestedField::Duplicated)
        || matches!(budget_field, NestedField::Duplicated)
    {
        return Err(ResolutionError::ReasoningLevelNotAllowed);
    }

    let kind = match kind_field {
        NestedField::Present(raw) if raw.get() != "null" => {
            match serde_json::from_str::<String>(raw.get()) {
                Ok(kind) => Some(kind),
                Err(_) => return Err(ResolutionError::ReasoningLevelNotAllowed),
            }
        }
        _ => None,
    };

    if let Some(kind) = kind.as_deref() {
        if kind.eq_ignore_ascii_case("disabled") {
            return check_level(ReasoningLevel::None, cap);
        }
        if kind.eq_ignore_ascii_case("adaptive") || kind.eq_ignore_ascii_case("between_tools") {
            if !allows_non_disabled_thinking(cap) {
                return Err(ResolutionError::ReasoningLevelNotAllowed);
            }
            return Ok(());
        }
        if !kind.eq_ignore_ascii_case("enabled") {
            return Err(ResolutionError::ReasoningLevelNotAllowed);
        }
    }

    match budget_field {
        NestedField::Present(raw) if raw.get() != "null" => {
            check_budget_bytes(raw.get().as_bytes(), cap)
        }
        NestedField::Absent | NestedField::Present(_) => {
            if kind.is_some() && !matches!(cap, ReasoningLevelCap::Known(ReasoningLevel::Max)) {
                return Err(ResolutionError::ReasoningLevelNotAllowed);
            }
            Ok(())
        }
        NestedField::Duplicated => Err(ResolutionError::ReasoningLevelNotAllowed),
    }
}

fn check_effort_bytes(slice: &[u8], cap: ReasoningLevelCap) -> Result<(), ResolutionError> {
    if slice == b"null" {
        return Ok(());
    }
    let Ok(raw_level) = serde_json::from_slice::<String>(slice) else {
        return Err(ResolutionError::ReasoningLevelNotAllowed);
    };
    let Some(level) = parse_reasoning_level(&raw_level) else {
        return Err(ResolutionError::ReasoningLevelNotAllowed);
    };
    check_level(level, cap)
}

fn check_level(level: ReasoningLevel, cap: ReasoningLevelCap) -> Result<(), ResolutionError> {
    match cap {
        ReasoningLevelCap::Known(max_level) if level <= max_level => Ok(()),
        ReasoningLevelCap::Known(_) | ReasoningLevelCap::Unknown => {
            Err(ResolutionError::ReasoningLevelNotAllowed)
        }
    }
}

fn allows_non_disabled_thinking(cap: ReasoningLevelCap) -> bool {
    matches!(cap, ReasoningLevelCap::Known(max_level) if max_level > ReasoningLevel::None)
}

fn parse_reasoning_level(value: &str) -> Option<ReasoningLevel> {
    if value.eq_ignore_ascii_case("none") {
        Some(ReasoningLevel::None)
    } else if value.eq_ignore_ascii_case("minimal") {
        Some(ReasoningLevel::Minimal)
    } else if value.eq_ignore_ascii_case("low") {
        Some(ReasoningLevel::Low)
    } else if value.eq_ignore_ascii_case("medium") {
        Some(ReasoningLevel::Medium)
    } else if value.eq_ignore_ascii_case("high") {
        Some(ReasoningLevel::High)
    } else if value.eq_ignore_ascii_case("xhigh") {
        Some(ReasoningLevel::Xhigh)
    } else if value.eq_ignore_ascii_case("max") {
        Some(ReasoningLevel::Max)
    } else {
        None
    }
}

fn budget_tokens_to_level(budget: i64) -> ReasoningLevel {
    match budget {
        0 => ReasoningLevel::None,
        1..=1_024 => ReasoningLevel::Low,
        1_025..=8_192 => ReasoningLevel::Medium,
        8_193..=24_576 => ReasoningLevel::High,
        // Negative values (dynamic thinking) and large budgets map to max.
        _ => ReasoningLevel::Max,
    }
}

fn field_slice<'a>(
    body: &'a [u8],
    field: &RawField,
    on_duplicated: ResolutionError,
) -> Result<Option<&'a [u8]>, ResolutionError> {
    match field {
        RawField::Absent => Ok(None),
        RawField::Duplicated => Err(on_duplicated),
        RawField::Present(range) => body
            .get(range.clone())
            .map(Some)
            .ok_or(ResolutionError::InvalidRequest),
    }
}

#[derive(Clone, Copy)]
enum NestedField<'a> {
    Absent,
    Present(&'a RawValue),
    Duplicated,
}

impl<'a> NestedField<'a> {
    fn record(&mut self, value: &'a RawValue) {
        *self = match self {
            Self::Absent => Self::Present(value),
            Self::Present(_) | Self::Duplicated => Self::Duplicated,
        };
    }
}

enum ObjectScan<'a, const N: usize> {
    NotObject,
    Members([NestedField<'a>; N]),
}

fn extract_object_members<'a, const N: usize>(
    slice: &'a [u8],
    keys: &'static [&'static str; N],
) -> ObjectScan<'a, N> {
    struct Seed<const N: usize>(&'static [&'static str; N]);

    impl<'de, const N: usize> serde::de::DeserializeSeed<'de> for Seed<N> {
        type Value = [NestedField<'de>; N];

        fn deserialize<D: Deserializer<'de>>(
            self,
            deserializer: D,
        ) -> Result<Self::Value, D::Error> {
            deserializer.deserialize_map(self)
        }
    }

    impl<'de, const N: usize> Visitor<'de> for Seed<N> {
        type Value = [NestedField<'de>; N];

        fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str("a JSON object")
        }

        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut found = [NestedField::Absent; N];
            while let Some(key) = map.next_key::<Cow<'de, str>>()? {
                let value: &'de RawValue = map.next_value()?;
                if let Some(index) = self.0.iter().position(|target| *target == key)
                    && let Some(slot) = found.get_mut(index)
                {
                    slot.record(value);
                }
            }
            Ok(found)
        }
    }

    let mut deserializer = serde_json::Deserializer::from_slice(slice);
    match serde::de::DeserializeSeed::deserialize(Seed(keys), &mut deserializer)
        .and_then(|found| deserializer.end().map(|()| found))
    {
        Ok(members) => ObjectScan::Members(members),
        Err(_) => ObjectScan::NotObject,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fields_from(body: &str) -> PolicyRequestFields {
        struct Locator<'a> {
            bytes: &'a [u8],
            targets: &'a [&'a str],
            found: &'a mut RawField,
        }
        impl<'de> Visitor<'de> for Locator<'_> {
            type Value = ();
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("object")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<(), A::Error> {
                while let Some(key) = map.next_key::<Cow<'de, str>>()? {
                    let raw: &'de RawValue = map.next_value()?;
                    if self.targets.contains(&key.as_ref()) {
                        let start = raw.get().as_ptr().addr() - self.bytes.as_ptr().addr();
                        let range = start..start + raw.get().len();
                        *self.found = match self.found {
                            RawField::Absent => RawField::Present(range),
                            RawField::Present(_) | RawField::Duplicated => RawField::Duplicated,
                        };
                    }
                }
                Ok(())
            }
        }
        fn locate(body: &str, targets: &[&str]) -> RawField {
            let bytes = body.as_bytes();
            let mut found = RawField::Absent;
            let mut de = serde_json::Deserializer::from_slice(bytes);
            let _ = de.deserialize_map(Locator {
                bytes,
                targets,
                found: &mut found,
            });
            found
        }

        PolicyRequestFields {
            reasoning_effort: locate(body, &["reasoning_effort", "reasoningEffort"]),
            reasoning: locate(body, &["reasoning"]),
            service_tier: locate(body, &["service_tier"]),
            output_config: locate(body, &["output_config"]),
            thinking: locate(body, &["thinking"]),
            speed: locate(body, &["speed"]),
            extra_body: locate(body, &["extra_body", "extraBody"]),
            enable_thinking: locate(body, &["enable_thinking"]),
            thinking_budget: locate(body, &["thinking_budget", "thinkingBudget"]),
        }
    }

    fn check(route: Route, limits: RequestPolicyLimits, body: &str) -> Result<(), ResolutionError> {
        check_request(route, limits, body.as_bytes(), &fields_from(body))
    }

    fn cap(level: ReasoningLevel) -> RequestPolicyLimits {
        RequestPolicyLimits {
            allow_fast_mode: true,
            max_reasoning_level: Some(ReasoningLevelCap::Known(level)),
        }
    }

    #[test]
    fn omitted_effort_always_passes_on_every_format_including_anthropic() {
        let cap_none = cap(ReasoningLevel::None);
        for (route, body) in [
            (Route::OpenAiChatCompletions, r#"{"model":"gpt-5"}"#),
            (
                Route::OpenAiChatCompletions,
                r#"{"model":"gpt-5","reasoning_effort":null}"#,
            ),
            (Route::OpenAiResponses, r#"{"model":"gpt-5","input":"hi"}"#),
            (
                Route::OpenAiResponses,
                r#"{"model":"gpt-5","reasoning":{"summary":"concise"}}"#,
            ),
            (
                Route::AnthropicMessages,
                r#"{"model":"claude-sonnet-5","max_tokens":1024}"#,
            ),
            (
                Route::AnthropicMessages,
                r#"{"model":"claude-sonnet-5","output_config":{"effort":null}}"#,
            ),
        ] {
            assert_eq!(check(route, cap_none, body), Ok(()), "{body}");
        }
    }

    #[test]
    fn rejects_reasoning_above_cap_and_allows_at_or_below_across_formats() {
        let cap_medium = cap(ReasoningLevel::Medium);
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"gpt-5","reasoning_effort":"medium"}"#,
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"gpt-5","reasoning_effort":"HIGH"}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"gpt-5","reasoning_effort":"unknown-future-level"}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiResponses,
                cap_medium,
                r#"{"model":"gpt-5","reasoning":{"effort":"low"}}"#,
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::OpenAiResponses,
                cap_medium,
                r#"{"model":"gpt-5","reasoning":{"effort":"xhigh"}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiResponsesCompact,
                cap_medium,
                r#"{"model":"gpt-5","reasoning":{"effort":"xhigh"}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                cap_medium,
                r#"{"model":"claude-opus-5-5","output_config":{"effort":"medium"}}"#,
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                cap_medium,
                r#"{"model":"claude-opus-5-5","output_config":{"effort":"max"}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
    }

    #[test]
    fn enforces_openrouter_google_and_alibaba_reasoning_fields_on_chat_completions() {
        let cap_medium = cap(ReasoningLevel::Medium);
        let cap_none = cap(ReasoningLevel::None);

        // OpenRouter / Vercel `reasoning.effort` and `reasoning.max_tokens` on Chat Completions.
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"openrouter:openai/gpt-5","reasoning":{"effort":"high"}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"openrouter:openai/gpt-5","reasoning":{"effort":"low"}}"#,
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"openrouter:anthropic/claude","reasoning":{"max_tokens":16000}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        // Google AI Studio / Vertex `extra_body.google.thinking_config`.
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"vertex:google/gemini-3","extra_body":{"google":{"thinking_config":{"thinking_level":"HIGH"}}}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"vertex:google/gemini-2.5","extra_body":{"google":{"thinking_config":{"thinking_budget":12000}}}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"vertex:google/gemini-2.5","extra_body":{"google":{"thinking_config":{"thinking_budget":4096}}}}"#,
            ),
            Ok(())
        );
        // Google proto-JSON camelCase aliases and mixed-case duplicates.
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"vertex:google/gemini-2.5","extraBody":{"google":{"thinkingConfig":{"thinkingBudget":24576}}}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"vertex:google/gemini-3","reasoningEffort":"high"}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"vertex:google/gemini-3","reasoning_effort":"low","reasoningEffort":"low"}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        // Alibaba Cloud top-level `enable_thinking` and `thinking_budget`.
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_none,
                r#"{"model":"alibaba:qwen3","enable_thinking":true}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                cap_medium,
                r#"{"model":"alibaba:qwen3","thinking_budget":20000}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
    }

    #[test]
    fn maps_anthropic_legacy_thinking_budget_and_adaptive_mode() {
        let cap_medium = cap(ReasoningLevel::Medium);
        let cap_none = cap(ReasoningLevel::None);
        assert_eq!(
            check(
                Route::AnthropicMessages,
                cap_medium,
                r#"{"model":"claude-sonnet-4-5","thinking":{"type":"enabled","budget_tokens":8192}}"#,
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                cap_medium,
                r#"{"model":"claude-sonnet-4-5","thinking":{"type":"enabled","budget_tokens":8193}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                cap_medium,
                r#"{"model":"claude-opus-5-5","thinking":{"type":"adaptive"}}"#,
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                cap_none,
                r#"{"model":"claude-opus-5-5","thinking":{"type":"adaptive"}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                cap_none,
                r#"{"model":"claude-sonnet-4-5","thinking":{"type":"disabled"}}"#,
            ),
            Ok(())
        );
    }

    #[test]
    fn enforces_fast_mode_and_rejects_duplicate_keys_when_active() {
        let no_fast = RequestPolicyLimits {
            allow_fast_mode: false,
            max_reasoning_level: None,
        };
        for tier in ["fast", "priority", "ultrafast", "FAST"] {
            let body = format!(r#"{{"model":"gpt-5","service_tier":"{tier}"}}"#);
            assert_eq!(
                check(Route::OpenAiChatCompletions, no_fast, &body),
                Err(ResolutionError::FastModeNotAllowed),
                "{tier}"
            );
            assert_eq!(
                check(Route::OpenAiResponses, no_fast, &body),
                Err(ResolutionError::FastModeNotAllowed),
                "{tier}"
            );
            assert_eq!(
                check(Route::AnthropicMessages, no_fast, &body),
                Err(ResolutionError::FastModeNotAllowed),
                "{tier}"
            );
        }
        for tier in ["default", "auto", "flex"] {
            let body = format!(r#"{{"model":"gpt-5","service_tier":"{tier}"}}"#);
            assert_eq!(check(Route::OpenAiResponses, no_fast, &body), Ok(()));
        }
        assert_eq!(
            check(
                Route::AnthropicMessages,
                no_fast,
                r#"{"model":"claude-opus-5-5","speed":"fast"}"#,
            ),
            Err(ResolutionError::FastModeNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                no_fast,
                r#"{"model":"openrouter:anthropic/claude","speed":"fast"}"#,
            ),
            Err(ResolutionError::FastModeNotAllowed)
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                no_fast,
                r#"{"model":"claude-opus-5-5","speed":"standard"}"#,
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                no_fast,
                r#"{"model":"gpt-5","service_tier":"default","service_tier":"fast"}"#,
            ),
            Err(ResolutionError::FastModeNotAllowed)
        );
        assert_eq!(
            check(
                Route::OpenAiResponses,
                cap(ReasoningLevel::Medium),
                r#"{"model":"gpt-5","reasoning":{"effort":"low","effort":"high"}}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
    }

    #[test]
    fn unknown_future_cap_and_extra_fields_deserialize_and_fail_closed_on_explicit_effort() {
        let limits: RequestPolicyLimits = serde_json::from_str(
            r#"{"allow_fast_mode":true,"max_reasoning_level":"supermax","future_field":123}"#,
        )
        .unwrap();
        assert_eq!(limits.max_reasoning_level, Some(ReasoningLevelCap::Unknown));
        assert_eq!(
            check(Route::OpenAiChatCompletions, limits, r#"{"model":"gpt-5"}"#),
            Ok(())
        );
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                limits,
                r#"{"model":"gpt-5","reasoning_effort":"low"}"#,
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
    }
}
