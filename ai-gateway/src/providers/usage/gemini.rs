use std::borrow::Cow;

use serde_json::{Map, Value, json};

use super::{ProviderUsage, UsageDetails};
use crate::resolution::ApiFormat;

pub(super) fn usage(api_format: ApiFormat, usage: &Value) -> ProviderUsage {
    let usage = if api_format == ApiFormat::OpenAiChatCompletions {
        with_zero_completion(usage)
    } else {
        Cow::Borrowed(usage)
    };
    let mut reported = ProviderUsage::standard(api_format, &usage);
    if let Some(UsageDetails::OpenAiCompletion(details)) = &mut reported.usage_details {
        count_thinking_as_output(details);
    }
    reported
}

/// Vertex AI's OpenAI-compatible endpoint omits `completion_tokens` when Gemini
/// emits zero visible candidate tokens (for example, when thinking exhausts
/// `max_tokens`). Default it to `0` when `prompt_tokens` and `total_tokens` are
/// present so `ProviderUsage::standard` accepts the usage and
/// `count_thinking_as_output` derives output from `total_tokens - prompt_tokens`.
fn with_zero_completion(usage: &Value) -> Cow<'_, Value> {
    let has_count = |key: &str| usage.get(key).is_some_and(Value::is_u64);
    let completion_missing = usage.get("completion_tokens").is_none_or(Value::is_null);
    if completion_missing && has_count("prompt_tokens") && has_count("total_tokens") {
        let mut filled = usage.clone();
        if let Some(fields) = filled.as_object_mut() {
            fields.insert("completion_tokens".into(), json!(0));
        }
        Cow::Owned(filled)
    } else {
        Cow::Borrowed(usage)
    }
}

/// Google's `completion_tokens` leaves out thinking tokens, which it bills as
/// output; only `total_tokens` counts them. Vertex AI's OpenAI-compatible
/// endpoint serves the same Gemini models; where the counts already add up,
/// usage passes through unchanged.
/// <https://discuss.ai.google.dev/t/gemini-3-6-flash-openai-compatible-token-limits-response-fields-and-auth-keys/183372>
fn count_thinking_as_output(usage: &mut Map<String, Value>) {
    let count = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
    let (prompt, total) = (count("prompt_tokens"), count("total_tokens"));
    if total > prompt + count("completion_tokens") {
        usage.insert("completion_tokens".into(), json!(total - prompt));
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::provider_usage;
    use crate::resolution::ApiFormat;

    #[test]
    fn vertex_chat_completions_usage_handles_missing_completion_tokens() {
        let missing_completion = json!({
            "prompt_tokens": 2500,
            "total_tokens": 10692,
            "prompt_tokens_details": { "cached_tokens": 1000 },
            "completion_tokens_details": { "reasoning_tokens": 8192 },
        });
        let null_completion = json!({
            "prompt_tokens": 2500,
            "completion_tokens": null,
            "total_tokens": 10692,
            "prompt_tokens_details": { "cached_tokens": 1000 },
            "completion_tokens_details": { "reasoning_tokens": 8192 },
        });

        for provider in ["vertex", "google_ai_studio"] {
            for raw in [&missing_completion, &null_completion] {
                let usage =
                    provider_usage(ApiFormat::OpenAiChatCompletions, Some(provider), raw, None)
                        .usage_details
                        .expect("Gemini chat usage without completion_tokens should parse");

                assert_eq!(
                    usage.to_json(),
                    json!({
                        "prompt_tokens": 2500,
                        "completion_tokens": 8192,
                        "total_tokens": 10692,
                        "prompt_tokens_details": { "cached_tokens": 1000 },
                        "completion_tokens_details": { "reasoning_tokens": 8192 },
                    }),
                    "{provider}"
                );

                let units = usage.usage_units();
                assert_eq!(units.get("input"), Some(&1500.0), "{provider}");
                assert_eq!(
                    units.get("input_cached_tokens"),
                    Some(&1000.0),
                    "{provider}"
                );
                assert_eq!(units.get("output"), Some(&0.0), "{provider}");
                assert_eq!(
                    units.get("output_reasoning_tokens"),
                    Some(&8192.0),
                    "{provider}"
                );
                assert_eq!(units.get("total"), Some(&10692.0), "{provider}");
            }
        }

        // Zero thinking tokens (e.g. content_filter before reasoning): completion stays 0.
        let zero_output = json!({
            "prompt_tokens": 2500,
            "total_tokens": 2500,
        });
        let usage = provider_usage(
            ApiFormat::OpenAiChatCompletions,
            Some("vertex"),
            &zero_output,
            None,
        )
        .usage_details
        .expect("zero-output usage should still record prompt tokens");
        assert_eq!(
            usage.to_json(),
            json!({
                "prompt_tokens": 2500,
                "completion_tokens": 0,
                "total_tokens": 2500,
            })
        );

        // Generic validation for other providers stays strict.
        assert!(
            provider_usage(
                ApiFormat::OpenAiChatCompletions,
                Some("openai"),
                &missing_completion,
                None,
            )
            .usage_details
            .is_none()
        );

        // Missing total_tokens or non-numeric completion_tokens remain rejected.
        for invalid in [
            json!({ "prompt_tokens": 2500 }),
            json!({
                "prompt_tokens": 2500,
                "completion_tokens": "invalid",
                "total_tokens": 10692,
            }),
        ] {
            assert!(
                provider_usage(
                    ApiFormat::OpenAiChatCompletions,
                    Some("vertex"),
                    &invalid,
                    None,
                )
                .usage_details
                .is_none()
            );
        }
    }
}
