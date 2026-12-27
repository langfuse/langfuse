use serde_json::{Value, json};

use super::*;
use crate::{
    capture::{ProviderFacts, RelayOutcome},
    resolution::ApiFormat,
};

fn xai_chat_completion(usage: Value) -> InferenceFacts {
    let mut inference = ProviderFacts {
        usage_details: Some(usage),
        ..ProviderFacts::default()
    };
    inference
        .model_parameters
        .insert("service_tier".into(), json!("priority"));
    InferenceFacts {
        api_format: ApiFormat::OpenAiChatCompletions,
        start_time_unix_ms: 0,
        duration_ms: 0,
        first_byte_ms: None,
        completion_start_ms: None,
        http_status: Some(200),
        retry_after_ms: None,
        upstream_model: None,
        request_body_bytes: 0,
        response_body_bytes: 0,
        metadata: json!({ "provider": "xai" }),
        outcome: RelayOutcome::Eof,
        client_disconnected: false,
        usage_estimated: false,
        charged_cost_details: None,
        spend_uncharged_reason: None,
        rejection: None,
        inference,
    }
}

fn model(pricing_tiers: Vec<PricingTierWithPrices>) -> ModelWithPrices {
    ModelWithPrices {
        model: None,
        pricing_tiers,
    }
}

fn tiers() -> Vec<PricingTierWithPrices> {
    let prices = |factor: f64| {
        json!({
            "input": 0.001 * factor,
            "input_cached_tokens": 0.0001 * factor,
            "output": 0.002 * factor,
            "output_reasoning_tokens": 0.002 * factor,
        })
    };
    serde_json::from_value(json!([
        { "id": "standard", "name": "Standard", "is_default": true, "priority": 0, "conditions": [], "prices": prices(1.0) },
        {
            "id": "priority", "name": "Priority", "is_default": false, "priority": 1,
            "conditions": [{ "source": "model_parameters", "key": "service_tier", "values": ["priority"] }],
            "prices": prices(2.0),
        },
    ]))
    .unwrap()
}

#[test]
fn prices_provider_usage_as_langfuse_ingests_it() {
    // xAI leaves reasoning out of `completion_tokens` and overlaps `text_tokens`
    // with `cached_tokens`; both are corrected before pricing.
    let usage = json!({
        "prompt_tokens": 100,
        "completion_tokens": 20,
        "total_tokens": 150,
        "prompt_tokens_details": { "cached_tokens": 40, "text_tokens": 60 },
        "completion_tokens_details": { "reasoning_tokens": 30 },
    });
    let inferred = generation_cost(
        &xai_chat_completion(usage.clone()),
        &Map::new(),
        &model(tiers()),
    )
    .unwrap();
    // Priority tier: 60 input, 40 cached, 20 output and 30 reasoning tokens.
    let total = inferred.total.unwrap();
    assert!((total - 0.328).abs() < 1e-12, "{total}");
    assert!(!inferred.provided);
    assert_eq!(inferred.details.get("total"), Some(&total));

    let mut billed = usage;
    billed["cost_in_usd_ticks"] = json!(2_000_000_000_u64);
    let provided =
        generation_cost(&xai_chat_completion(billed), &Map::new(), &model(tiers())).unwrap();
    let total = provided.total.unwrap();
    assert!((total - 0.2).abs() < 1e-12, "{total}");
    assert!(provided.provided);
}

#[test]
fn matches_metadata_tiers_against_the_ingested_generation_metadata() {
    let tiers: Vec<PricingTierWithPrices> = serde_json::from_value(json!([
        { "id": "standard", "name": "Standard", "is_default": true, "priority": 0, "conditions": [], "prices": { "input": 0.001 } },
        {
            "id": "team", "name": "Team", "is_default": false, "priority": 1,
            "conditions": [{ "source": "metadata", "key": "langfuse.gateway.api_key.metadata.team", "values": ["research"] }],
            "prices": { "input": 0.01 },
        },
    ]))
    .unwrap();
    let facts = xai_chat_completion(json!({
        "prompt_tokens": 100,
        "completion_tokens": 0,
        "total_tokens": 100,
    }));
    let metadata = json!({ "langfuse.gateway.api_key.metadata.team": "research" });
    let cost = generation_cost(&facts, metadata.as_object().unwrap(), &model(tiers))
        .and_then(|cost| cost.total)
        .unwrap();
    assert!((cost - 1.0).abs() < 1e-12, "{cost}");
}

#[test]
fn a_spent_user_limit_rejects_the_key_and_counts_across_the_users_keys() {
    let limit = |id: &str, scope: &str| -> SpendLimit {
        serde_json::from_value(json!({
            "id": id, "scope": scope, "interval": "total", "limit_usd": 10,
            "counting_started_at": 0,
        }))
        .unwrap()
    };
    let key_limit = limit("key-limit", "api_key");
    let user_limit = limit("user-limit", "user");
    let now = DateTime::<Utc>::from(SystemTime::now());
    let usage = |limit, counted| {
        LimitUsage::new(
            limit,
            Window::current("org", limit, now),
            Some(counted),
            Vec::new(),
        )
    };

    let key = usage(&key_limit, 2.0);
    let user = usage(&user_limit, 12.0);
    // The counter is keyed by the limit alone, so every key of the user adds to it.
    assert_eq!(
        user.window.counter.key,
        "gateway-spend:{org}:user-limit:0:0"
    );
    let exceeded = [key, user]
        .into_iter()
        .find(LimitUsage::is_exceeded)
        .unwrap();
    assert_eq!(exceeded.limit.id, "user-limit");
    assert_eq!(
        exceeded.rejection(now).message(),
        "This key's user has spent $12.00 of its $10.00 total budget. An admin can raise or remove the budget."
    );
}

#[test]
fn a_spent_group_limit_rejects_members_of_the_group() {
    let limit: SpendLimit = serde_json::from_value(json!({
        "id": "group-limit", "scope": "group", "interval": "monthly", "limit_usd": 500,
        "counting_started_at": 0,
    }))
    .unwrap();
    let now = DateTime::<Utc>::from(SystemTime::now());
    let usage = LimitUsage::new(
        &limit,
        Window::current("org", &limit, now),
        Some(500.0),
        Vec::new(),
    );
    assert!(usage.is_exceeded());
    let expected = "A group this user belongs to has spent $500.00 of its $500.00 monthly budget.";
    assert!(usage.rejection(now).message().starts_with(expected));
}

#[test]
fn a_spent_organization_limit_rejects_every_key_of_the_organization() {
    let limit: SpendLimit = serde_json::from_value(json!({
        "id": "org-limit", "scope": "organization", "interval": "total", "limit_usd": 10,
        "counting_started_at": 0,
    }))
    .unwrap();
    let now = DateTime::<Utc>::from(SystemTime::now());
    let usage = LimitUsage::new(
        &limit,
        Window::current("org", &limit, now),
        Some(10.0),
        Vec::new(),
    );
    assert!(usage.is_exceeded());
    assert_eq!(
        usage.rejection(now).message(),
        "This organization has spent $10.00 of its $10.00 total budget. An admin can raise or remove the budget."
    );
}

#[test]
fn alert_thresholds_trigger_only_highest_unreported_threshold_and_respect_opt_out() {
    let defaulted: SpendLimit = serde_json::from_value(json!({
        "id": "defaulted", "scope": "api_key", "interval": "total", "limit_usd": 100,
        "counting_started_at": 0,
    }))
    .unwrap();
    assert_eq!(defaulted.alert_thresholds, vec![100]);

    let limit: SpendLimit = serde_json::from_value(json!({
        "id": "warn-limit", "scope": "api_key", "interval": "total", "limit_usd": 100,
        "counting_started_at": 0, "alert_thresholds": [85, 95, 100],
    }))
    .unwrap();
    let now = DateTime::<Utc>::from(SystemTime::now());
    let make_counted = |alerted: &[u8]| {
        let window = Window::current("org", &limit, now);
        let thresholds = limit
            .alert_thresholds
            .iter()
            .copied()
            .map(|percent| AlertThreshold {
                percent,
                flag: window.counter.alerted_flag(limit.limit_usd, percent),
                alerted: alerted.contains(&percent),
            })
            .collect();
        LimitUsage::new(&limit, window, Some(0.0), thresholds).counted()
    };

    assert_eq!(make_counted(&[]).into_unreported_alert(84.99), None);
    let warn_85 = make_counted(&[]).into_unreported_alert(85.0).unwrap();
    assert_eq!(warn_85.threshold_percent, 85);
    assert_eq!(
        warn_85.alerted_flag,
        "gateway-spend:{org}:warn-limit:0:0:alerted:100:85"
    );

    // Jumping across 85% and 95% in one request reports only 95%.
    let warn_95 = make_counted(&[]).into_unreported_alert(96.0).unwrap();
    assert_eq!(warn_95.threshold_percent, 95);
    assert_eq!(make_counted(&[95]).into_unreported_alert(97.0), None);

    // 100% keeps the legacy Redis flag suffix.
    let exceeded = make_counted(&[85, 95])
        .into_unreported_alert(100.0)
        .unwrap();
    assert_eq!(exceeded.threshold_percent, 100);
    assert_eq!(
        exceeded.alerted_flag,
        "gateway-spend:{org}:warn-limit:0:0:alerted:100"
    );

    // Empty thresholds suppress alerts even past 100%.
    let silent = LimitUsage::new(
        &limit,
        Window::current("org", &limit, now),
        Some(120.0),
        Vec::new(),
    );
    assert!(silent.is_exceeded());
    assert_eq!(silent.unreported_alert(), None);
}

#[test]
fn prices_anthropic_token_names_with_the_generic_prices_of_older_claude_models() {
    let mut facts = xai_chat_completion(json!({ "input_tokens": 100, "output_tokens": 20 }));
    facts.api_format = ApiFormat::AnthropicMessages;
    facts.metadata = json!({ "provider": "anthropic" });
    facts.inference.model_parameters.clear();
    let tiers: Vec<PricingTierWithPrices> = serde_json::from_value(json!([
        { "id": "standard", "name": "Standard", "is_default": true, "priority": 0, "conditions": [], "prices": { "input": 0.001, "output": 0.002 } },
    ]))
    .unwrap();
    let cost = generation_cost(&facts, &Map::new(), &model(tiers)).unwrap();
    let total = cost.total.unwrap();
    assert!((total - 0.14).abs() < 1e-12, "{total}");
}

#[test]
fn only_total_counters_that_may_have_been_written_long_enough_ago_are_restored() {
    let now = DateTime::<Utc>::from(SystemTime::now());
    let days_ago = |days: i64| (now - chrono::Duration::days(days)).timestamp_millis();
    let limit = |interval: &str, active_since: Option<i64>| -> SpendLimit {
        serde_json::from_value(json!({
            "id": "default:key", "scope": "api_key", "interval": interval, "limit_usd": 10,
            "counting_started_at": days_ago(365), "active_since": active_since,
        }))
        .unwrap()
    };

    assert!(Window::may_have_expired(&limit("total", None), now));
    assert!(Window::may_have_expired(
        &limit("total", Some(days_ago(31))),
        now
    ));
    // A key three days old under a year-old default never wrote its counter.
    assert!(!Window::may_have_expired(
        &limit("total", Some(days_ago(3))),
        now
    ));
    assert!(!Window::may_have_expired(&limit("monthly", None), now));
}

#[test]
fn uncharged_reason_distinguishes_unpriced_cancelled_provider_failed_and_zero_cost() {
    let priced = model(tiers());
    let unpriced = model(Vec::new());
    let unpriced_usage = GenerationCost {
        details: UsageCostType::new(),
        total: None,
        provided: false,
        has_usage: true,
    };

    let mut facts = xai_chat_completion(json!({}));
    facts.inference.usage_details = None;
    facts.inference.provider_status = Some("failed".into());
    assert_eq!(
        uncharged_reason(&facts, None, &priced, Provider::OpenAi),
        Some("provider_failed")
    );

    facts.outcome = RelayOutcome::Cancelled;
    assert_eq!(
        uncharged_reason(&facts, None, &priced, Provider::OpenAi),
        Some("cancelled")
    );
    assert_eq!(
        uncharged_reason(&facts, None, &unpriced, Provider::OpenRouter),
        Some("cancelled")
    );

    facts.outcome = RelayOutcome::Eof;
    assert_eq!(
        uncharged_reason(&facts, Some(&unpriced_usage), &priced, Provider::OpenAi),
        Some("zero_cost")
    );

    // Cancelled stream on an unpriced provider-billed-cost model with estimated tokens
    // reports `unpriced_cancelled`; other providers, priced models, completed streams,
    // and non-estimated usage keep `zero_cost`.
    facts.inference.provider_status = None;
    facts.outcome = RelayOutcome::Cancelled;
    facts.usage_estimated = true;
    assert_eq!(
        uncharged_reason(
            &facts,
            Some(&unpriced_usage),
            &unpriced,
            Provider::OpenRouter
        ),
        Some("unpriced_cancelled")
    );
    assert_eq!(
        uncharged_reason(&facts, Some(&unpriced_usage), &unpriced, Provider::OpenAi),
        Some("zero_cost")
    );
    assert_eq!(
        uncharged_reason(&facts, Some(&unpriced_usage), &priced, Provider::OpenRouter),
        Some("zero_cost")
    );

    facts.usage_estimated = false;
    assert_eq!(
        uncharged_reason(
            &facts,
            Some(&unpriced_usage),
            &unpriced,
            Provider::OpenRouter
        ),
        Some("zero_cost")
    );

    facts.outcome = RelayOutcome::Eof;
    facts.usage_estimated = true;
    assert_eq!(
        uncharged_reason(
            &facts,
            Some(&unpriced_usage),
            &unpriced,
            Provider::OpenRouter
        ),
        Some("zero_cost")
    );

    facts.inference.provider_status = Some("completed".into());
    facts.usage_estimated = false;
    assert_eq!(
        uncharged_reason(&facts, None, &priced, Provider::OpenAi),
        Some("no_usage")
    );
}
