//! Declarative JSON-path rules enforcing model access policy reasoning and fast-mode limits.
use std::{borrow::Cow, fmt};

use serde::de::{Deserializer, MapAccess, Visitor};
use serde_json::value::RawValue;

use crate::{
    providers::Route,
    resolution::{ReasoningLevel, ReasoningLevelCap, RequestPolicyLimits, ResolutionError},
};

const FAST_TIERS: &[&str] = &["fast", "priority", "ultrafast"];
const FAST_SPEED: &[&str] = &["fast"];

#[derive(Clone, Copy)]
enum Check {
    FastMode(&'static [&'static str]),
    Effort,
    Budget,
    EnableBool,
    AnthropicThinking,
}

impl Check {
    fn is_fast_mode(self) -> bool {
        matches!(self, Self::FastMode(_))
    }

    fn error(self) -> ResolutionError {
        if self.is_fast_mode() {
            ResolutionError::FastModeNotAllowed
        } else {
            ResolutionError::ReasoningLevelNotAllowed
        }
    }
}

/// `(path, check)` where each step lists equivalent JSON key spellings (`snake_case` / `camelCase`).
type Rule = (&'static [&'static [&'static str]], Check);

const OPENAI_CHAT_RULES: &[Rule] = &[
    (&[&["service_tier"]], Check::FastMode(FAST_TIERS)),
    (&[&["speed"]], Check::FastMode(FAST_SPEED)),
    (&[&["reasoning_effort", "reasoningEffort"]], Check::Effort),
    (&[&["reasoning"], &["effort"]], Check::Effort),
    (&[&["reasoning"], &["max_tokens"]], Check::Budget),
    (&[&["reasoning"], &["enabled"]], Check::EnableBool),
    (
        &[
            &["extra_body", "extraBody"],
            &["google"],
            &["thinking_config", "thinkingConfig"],
            &["thinking_level", "thinkingLevel"],
        ],
        Check::Effort,
    ),
    (
        &[
            &["extra_body", "extraBody"],
            &["google"],
            &["thinking_config", "thinkingConfig"],
            &["thinking_budget", "thinkingBudget"],
        ],
        Check::Budget,
    ),
    (&[&["enable_thinking"]], Check::EnableBool),
    (&[&["thinking_budget", "thinkingBudget"]], Check::Budget),
];

const OPENAI_RESPONSES_RULES: &[Rule] = &[
    (&[&["service_tier"]], Check::FastMode(FAST_TIERS)),
    (&[&["speed"]], Check::FastMode(FAST_SPEED)),
    (&[&["reasoning"], &["effort"]], Check::Effort),
    (&[&["reasoning"], &["max_tokens"]], Check::Budget),
    (&[&["reasoning"], &["enabled"]], Check::EnableBool),
];

const ANTHROPIC_MESSAGES_RULES: &[Rule] = &[
    (&[&["speed"]], Check::FastMode(FAST_SPEED)),
    (&[&["service_tier"]], Check::FastMode(FAST_TIERS)),
    (&[&["output_config"], &["effort"]], Check::Effort),
    (&[&["thinking"]], Check::AnthropicThinking),
];

fn rules_for(route: Route) -> &'static [Rule] {
    match route {
        Route::OpenAiChatCompletions => OPENAI_CHAT_RULES,
        Route::OpenAiResponses | Route::OpenAiResponsesCompact => OPENAI_RESPONSES_RULES,
        Route::AnthropicMessages => ANTHROPIC_MESSAGES_RULES,
        Route::OpenAiDecisions | Route::OpenAiEmbeddings | Route::AnthropicCountTokens => &[],
    }
}

/// Enforces `limits` against explicit request parameters only; omitted reasoning
/// effort passes unchanged on every format.
pub(crate) fn check_request(
    route: Route,
    limits: RequestPolicyLimits,
    body: &[u8],
) -> Result<(), ResolutionError> {
    if limits.allow_fast_mode && limits.max_reasoning_level.is_none() {
        return Ok(());
    }
    let rules = rules_for(route);
    if rules.is_empty() {
        return Ok(());
    }

    // Collect distinct root key groups so large bodies (e.g. `messages`) are scanned once.
    let mut root_keys: Vec<&'static [&'static str]> = Vec::new();
    for &(path, check) in rules {
        if rule_active(check, limits)
            && let Some(&root) = path.first()
            && !root_keys.contains(&root)
        {
            root_keys.push(root);
        }
    }
    let Some(roots) = (!root_keys.is_empty())
        .then(|| scan_object(body, &root_keys))
        .flatten()
    else {
        return Ok(());
    };

    for &(path, check) in rules {
        if !rule_active(check, limits) {
            continue;
        }
        let Some((&root, rest)) = path.split_first() else {
            continue;
        };
        let Some(&root_found) = root_keys
            .iter()
            .position(|keys| *keys == root)
            .and_then(|index| roots.get(index))
        else {
            continue;
        };
        match walk_path(root_found, rest) {
            Found::Absent => {}
            Found::Duplicated => return Err(check.error()),
            Found::Present(raw) => check_value(raw.get().as_bytes(), check, limits)?,
        }
    }
    Ok(())
}

fn rule_active(check: Check, limits: RequestPolicyLimits) -> bool {
    if check.is_fast_mode() {
        !limits.allow_fast_mode
    } else {
        limits.max_reasoning_level.is_some()
    }
}

fn walk_path<'a>(mut current: Found<'a>, rest: &[&'static [&'static str]]) -> Found<'a> {
    for &step in rest {
        let slice = match current {
            Found::Present(raw) if raw.get() != "null" => raw.get().as_bytes(),
            other => return other,
        };
        let Some(found) = scan_object(slice, &[step]) else {
            return Found::Absent;
        };
        current = found.first().copied().unwrap_or(Found::Absent);
    }
    current
}

fn check_value(
    slice: &[u8],
    check: Check,
    limits: RequestPolicyLimits,
) -> Result<(), ResolutionError> {
    if slice == b"null" {
        return Ok(());
    }
    match check {
        Check::FastMode(disallowed) => {
            if let Ok(value) = serde_json::from_slice::<String>(slice)
                && disallowed.iter().any(|t| value.eq_ignore_ascii_case(t))
            {
                return Err(ResolutionError::FastModeNotAllowed);
            }
            Ok(())
        }
        Check::Effort => {
            let level = serde_json::from_slice::<String>(slice)
                .ok()
                .and_then(|value| parse_reasoning_level(&value))
                .ok_or(ResolutionError::ReasoningLevelNotAllowed)?;
            check_level(level, limits.max_reasoning_level)
        }
        Check::Budget => {
            let budget = serde_json::from_slice::<i64>(slice)
                .map_err(|_| ResolutionError::ReasoningLevelNotAllowed)?;
            check_level(budget_tokens_to_level(budget), limits.max_reasoning_level)
        }
        Check::EnableBool => {
            if let Ok(true) = serde_json::from_slice::<bool>(slice)
                && !allows_non_disabled(limits.max_reasoning_level)
            {
                return Err(ResolutionError::ReasoningLevelNotAllowed);
            }
            Ok(())
        }
        Check::AnthropicThinking => check_anthropic_thinking(slice, limits.max_reasoning_level),
    }
}

fn check_anthropic_thinking(
    slice: &[u8],
    cap: Option<ReasoningLevelCap>,
) -> Result<(), ResolutionError> {
    let Some(fields) = scan_object(slice, &[&["type"], &["budget_tokens"]]) else {
        return Ok(());
    };
    let [kind_field, budget_field] = match fields.as_slice() {
        [k, b] => [*k, *b],
        _ => return Ok(()),
    };
    if matches!(kind_field, Found::Duplicated) || matches!(budget_field, Found::Duplicated) {
        return Err(ResolutionError::ReasoningLevelNotAllowed);
    }
    let kind = match kind_field {
        Found::Present(raw) if raw.get() != "null" => Some(
            serde_json::from_str::<String>(raw.get())
                .map_err(|_| ResolutionError::ReasoningLevelNotAllowed)?,
        ),
        _ => None,
    };
    if let Some(kind) = kind.as_deref() {
        if kind.eq_ignore_ascii_case("disabled") {
            return check_level(ReasoningLevel::None, cap);
        }
        if kind.eq_ignore_ascii_case("adaptive") || kind.eq_ignore_ascii_case("between_tools") {
            if !allows_non_disabled(cap) {
                return Err(ResolutionError::ReasoningLevelNotAllowed);
            }
            return Ok(());
        }
        if !kind.eq_ignore_ascii_case("enabled") {
            return Err(ResolutionError::ReasoningLevelNotAllowed);
        }
    }
    match budget_field {
        Found::Present(raw) if raw.get() != "null" => {
            let budget = serde_json::from_str::<i64>(raw.get())
                .map_err(|_| ResolutionError::ReasoningLevelNotAllowed)?;
            check_level(budget_tokens_to_level(budget), cap)
        }
        _ if kind.is_some()
            && !matches!(cap, Some(ReasoningLevelCap::Known(ReasoningLevel::Max))) =>
        {
            Err(ResolutionError::ReasoningLevelNotAllowed)
        }
        _ => Ok(()),
    }
}

fn check_level(
    level: ReasoningLevel,
    cap: Option<ReasoningLevelCap>,
) -> Result<(), ResolutionError> {
    match cap {
        None => Ok(()),
        Some(ReasoningLevelCap::Known(max_level)) if level <= max_level => Ok(()),
        Some(ReasoningLevelCap::Known(_) | ReasoningLevelCap::Unknown) => {
            Err(ResolutionError::ReasoningLevelNotAllowed)
        }
    }
}

fn allows_non_disabled(cap: Option<ReasoningLevelCap>) -> bool {
    match cap {
        None => true,
        Some(ReasoningLevelCap::Known(max_level)) => max_level > ReasoningLevel::None,
        Some(ReasoningLevelCap::Unknown) => false,
    }
}

fn parse_reasoning_level(value: &str) -> Option<ReasoningLevel> {
    match value.to_ascii_lowercase().as_str() {
        "none" => Some(ReasoningLevel::None),
        "minimal" => Some(ReasoningLevel::Minimal),
        "low" => Some(ReasoningLevel::Low),
        "medium" => Some(ReasoningLevel::Medium),
        "high" => Some(ReasoningLevel::High),
        "xhigh" => Some(ReasoningLevel::Xhigh),
        "max" => Some(ReasoningLevel::Max),
        _ => None,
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

#[derive(Clone, Copy)]
enum Found<'a> {
    Absent,
    Present(&'a RawValue),
    Duplicated,
}

impl<'a> Found<'a> {
    fn record(&mut self, value: &'a RawValue) {
        *self = match self {
            Self::Absent => Self::Present(value),
            Self::Present(_) | Self::Duplicated => Self::Duplicated,
        };
    }
}

fn scan_object<'a>(slice: &'a [u8], key_groups: &[&[&str]]) -> Option<Vec<Found<'a>>> {
    struct Seed<'k>(&'k [&'k [&'k str]]);

    impl<'de> serde::de::DeserializeSeed<'de> for Seed<'_> {
        type Value = Vec<Found<'de>>;

        fn deserialize<D: Deserializer<'de>>(
            self,
            deserializer: D,
        ) -> Result<Self::Value, D::Error> {
            deserializer.deserialize_map(self)
        }
    }

    impl<'de> Visitor<'de> for Seed<'_> {
        type Value = Vec<Found<'de>>;

        fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str("a JSON object")
        }

        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut found = vec![Found::Absent; self.0.len()];
            while let Some(key) = map.next_key::<Cow<'de, str>>()? {
                let value: &'de RawValue = map.next_value()?;
                for (aliases, slot) in self.0.iter().zip(&mut found) {
                    if aliases.contains(&key.as_ref()) {
                        slot.record(value);
                    }
                }
            }
            Ok(found)
        }
    }

    let mut deserializer = serde_json::Deserializer::from_slice(slice);
    serde::de::DeserializeSeed::deserialize(Seed(key_groups), &mut deserializer)
        .and_then(|found| deserializer.end().map(|()| found))
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cap(level: ReasoningLevel) -> RequestPolicyLimits {
        RequestPolicyLimits {
            allow_fast_mode: true,
            max_reasoning_level: Some(ReasoningLevelCap::Known(level)),
        }
    }

    fn check(route: Route, limits: RequestPolicyLimits, body: &str) -> Result<(), ResolutionError> {
        check_request(route, limits, body.as_bytes())
    }

    #[test]
    fn omitted_effort_always_passes() {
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
    fn enforces_reasoning_caps_across_routes_and_aliases() {
        let denied = Err(ResolutionError::ReasoningLevelNotAllowed);
        let med = cap(ReasoningLevel::Medium);
        let off = cap(ReasoningLevel::None);

        let chat_cases = [
            (med, r#"{"reasoning_effort":"medium"}"#, Ok(())),
            (med, r#"{"reasoning_effort":"HIGH"}"#, denied.clone()),
            (med, r#"{"reasoning_effort":"future"}"#, denied.clone()),
            (med, r#"{"reasoning":{"effort":"high"}}"#, denied.clone()),
            (med, r#"{"reasoning":{"max_tokens":16000}}"#, denied.clone()),
            (
                med,
                r#"{"extra_body":{"google":{"thinking_config":{"thinking_level":"HIGH"}}}}"#,
                denied.clone(),
            ),
            (
                med,
                r#"{"extraBody":{"google":{"thinkingConfig":{"thinkingBudget":24576}}}}"#,
                denied.clone(),
            ),
            (med, r#"{"reasoningEffort":"high"}"#, denied.clone()),
            (
                med,
                r#"{"reasoning_effort":"low","reasoningEffort":"low"}"#,
                denied.clone(),
            ),
            (off, r#"{"enable_thinking":true}"#, denied.clone()),
            (med, r#"{"thinking_budget":20000}"#, denied.clone()),
        ];
        for (limits, body, expected) in chat_cases {
            assert_eq!(
                check(Route::OpenAiChatCompletions, limits, body),
                expected,
                "{body}"
            );
        }

        assert_eq!(
            check(
                Route::OpenAiResponses,
                med,
                r#"{"reasoning":{"effort":"xhigh"}}"#
            ),
            denied
        );
        assert_eq!(
            check(
                Route::OpenAiResponsesCompact,
                med,
                r#"{"reasoning":{"effort":"xhigh"}}"#
            ),
            denied
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                med,
                r#"{"output_config":{"effort":"max"}}"#
            ),
            denied
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                med,
                r#"{"thinking":{"type":"enabled","budget_tokens":8192}}"#
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                med,
                r#"{"thinking":{"type":"enabled","budget_tokens":8193}}"#
            ),
            denied
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                off,
                r#"{"thinking":{"type":"adaptive"}}"#
            ),
            denied
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                off,
                r#"{"thinking":{"type":"disabled","budget_tokens":32000}}"#
            ),
            Ok(())
        );
        assert_eq!(
            check(
                Route::AnthropicMessages,
                med,
                r#"{"thinking":{"type":"enabled"}}"#
            ),
            denied
        );
    }

    #[test]
    fn enforces_fast_mode_duplicates_and_unknown_future_caps() {
        let no_fast = RequestPolicyLimits {
            allow_fast_mode: false,
            max_reasoning_level: None,
        };
        let denied_fast = Err(ResolutionError::FastModeNotAllowed);
        for (route, body, expected) in [
            (
                Route::OpenAiChatCompletions,
                r#"{"service_tier":"fast"}"#,
                denied_fast.clone(),
            ),
            (
                Route::OpenAiResponses,
                r#"{"service_tier":"ultrafast"}"#,
                denied_fast.clone(),
            ),
            (
                Route::OpenAiResponsesCompact,
                r#"{"service_tier":"priority"}"#,
                denied_fast.clone(),
            ),
            (Route::OpenAiResponses, r#"{"service_tier":"flex"}"#, Ok(())),
            (
                Route::AnthropicMessages,
                r#"{"speed":"fast"}"#,
                denied_fast.clone(),
            ),
            (
                Route::OpenAiChatCompletions,
                r#"{"speed":"fast"}"#,
                denied_fast.clone(),
            ),
            (
                Route::OpenAiChatCompletions,
                r#"{"service_tier":"default","service_tier":"fast"}"#,
                denied_fast,
            ),
        ] {
            assert_eq!(check(route, no_fast, body), expected, "{body}");
        }

        let future: RequestPolicyLimits = serde_json::from_str(
            r#"{"allow_fast_mode":true,"max_reasoning_level":"supermax","future_field":123}"#,
        )
        .unwrap();
        assert_eq!(future.max_reasoning_level, Some(ReasoningLevelCap::Unknown));
        assert_eq!(check(Route::OpenAiChatCompletions, future, "{}"), Ok(()));
        assert_eq!(
            check(
                Route::OpenAiChatCompletions,
                future,
                r#"{"reasoning_effort":"low"}"#
            ),
            Err(ResolutionError::ReasoningLevelNotAllowed)
        );
    }
}
