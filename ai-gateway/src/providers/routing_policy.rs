//! Virtual model target ordering and fallback classification.
use axum::http::{HeaderMap, StatusCode};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::resolution::{RoutingPlan, RoutingStrategy, RoutingTarget};

struct StepRoutingContext<'a> {
    virtual_model_id: &'a str,
    step_index: usize,
    routing_key: &'a str,
}

trait StepRouter {
    fn order_targets(&self, ctx: &StepRoutingContext<'_>, targets: &[RoutingTarget]) -> Vec<usize>;
}

struct WeightedRouter;

impl StepRouter for WeightedRouter {
    fn order_targets(&self, ctx: &StepRoutingContext<'_>, targets: &[RoutingTarget]) -> Vec<usize> {
        if targets.len() <= 1 {
            return (0..targets.len()).collect();
        }
        let seed = format!(
            "{}:{}:{}",
            ctx.virtual_model_id, ctx.step_index, ctx.routing_key
        );
        let start = pick_weighted_start(targets, normalized_hash(&seed));
        (start..targets.len()).chain(0..start).collect()
    }
}

fn router_for(strategy: RoutingStrategy) -> &'static dyn StepRouter {
    match strategy {
        RoutingStrategy::Weighted => &WeightedRouter,
    }
}

/// Resolves the session-pinned routing key for weighted target selection,
/// falling back to `fallback_seed` when no session identity is present.
pub(crate) fn routing_key(
    headers: &HeaderMap,
    client_metadata: Option<&Map<String, Value>>,
    fallback_seed: &str,
) -> String {
    crate::telemetry::session_id_from_request(headers, client_metadata)
        .unwrap_or_else(|| fallback_seed.to_owned())
}

/// Orders target indices within a single routing step using that step's
/// configured [`StepRouter`].
pub(crate) fn order_step_targets(
    plan: &RoutingPlan,
    step_index: usize,
    routing_key: &str,
) -> Vec<usize> {
    let Some(step) = plan.steps.get(step_index) else {
        return Vec::new();
    };
    let ctx = StepRoutingContext {
        virtual_model_id: &plan.virtual_model.id,
        step_index,
        routing_key,
    };
    router_for(step.strategy).order_targets(&ctx, &step.targets)
}

/// Whether an upstream HTTP response status should trigger fallback to the next
/// candidate in a virtual model routing plan.
pub(crate) fn should_fallback_status(status: StatusCode) -> bool {
    status.is_server_error()
        || matches!(
            status,
            StatusCode::UNAUTHORIZED
                | StatusCode::PAYMENT_REQUIRED
                | StatusCode::FORBIDDEN
                | StatusCode::REQUEST_TIMEOUT
                | StatusCode::TOO_MANY_REQUESTS
        )
}

#[expect(
    clippy::cast_precision_loss,
    reason = "step weights are small integers so u64 to f64 is exact"
)]
fn pick_weighted_start(targets: &[RoutingTarget], sample: f64) -> usize {
    let total_weight: u64 = targets.iter().map(|target| u64::from(target.weight)).sum();
    if total_weight == 0 {
        return 0;
    }
    let mut cumulative = 0u64;
    let total = total_weight as f64;
    for (index, target) in targets.iter().enumerate() {
        cumulative = cumulative.saturating_add(u64::from(target.weight));
        if sample < (cumulative as f64) / total {
            return index;
        }
    }
    targets.len().saturating_sub(1)
}

/// Deterministic SHA-256 hash normalized into `[0.0, 1.0]` (`u32 / u32::MAX`),
/// matching Langfuse's `isInSample` trace sampling hash.
fn normalized_hash(seed: &str) -> f64 {
    let digest = Sha256::digest(seed.as_bytes());
    let mut bytes = [0u8; 4];
    for (slot, byte) in bytes.iter_mut().zip(digest.iter().copied()) {
        *slot = byte;
    }
    let hash_int = u32::from_be_bytes(bytes);
    f64::from(hash_int) / f64::from(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dummy_target(model: &str, weight: u32) -> RoutingTarget {
        let json = serde_json::json!({
            "connection": {
                "id": format!("conn-{model}"),
                "name": format!("conn-{model}"),
                "provider": "openai",
                "provider_model": model,
                "api_format": "openai.chat-completions",
                "base_url": "https://api.openai.com/v1",
                "extra_headers": {},
                "auth": { "type": "Bearer", "token": "sk-test" }
            },
            "pricing": null,
            "weight": weight
        });
        serde_json::from_value(json).expect("valid routing target")
    }

    #[test]
    fn weighted_selection_is_deterministic_per_session() {
        let targets = vec![dummy_target("gpt-5", 70), dummy_target("gpt-4.1", 30)];
        let ctx = StepRoutingContext {
            virtual_model_id: "vm-1",
            step_index: 0,
            routing_key: "session-abc",
        };

        let first = WeightedRouter.order_targets(&ctx, &targets);
        let second = WeightedRouter.order_targets(&ctx, &targets);

        assert_eq!(first, second);
        assert_eq!(first.len(), 2);
    }

    #[test]
    fn weighted_selection_approximates_configured_split_across_sessions() {
        let targets = vec![
            dummy_target("primary-70", 70),
            dummy_target("secondary-30", 30),
        ];
        let mut primary_count = 0usize;
        let total_sessions = 1000usize;

        for i in 0..total_sessions {
            let key = format!("sess-{i}");
            let ctx = StepRoutingContext {
                virtual_model_id: "vm-split",
                step_index: 0,
                routing_key: &key,
            };
            let ordered = WeightedRouter.order_targets(&ctx, &targets);
            if ordered[0] == 0 {
                primary_count += 1;
            }
        }

        // Expect ~700 +/- 60 for 1000 independent SHA-256 session hashes.
        assert!(
            (640..=760).contains(&primary_count),
            "expected ~70% primary picks, got {primary_count}/{total_sessions}"
        );
    }

    #[test]
    fn codex_body_client_metadata_pins_session_routing() {
        let plan: RoutingPlan = serde_json::from_value(serde_json::json!({
            "virtual_model": { "id": "vm-codex", "slug": "coding" },
            "steps": [{
                "strategy": "weighted",
                "targets": [
                    {
                        "connection": {
                            "id": "conn-a",
                            "name": "a",
                            "provider": "openai",
                            "provider_model": "gpt-5",
                            "api_format": "openai.responses",
                            "base_url": "https://api.openai.com/v1",
                            "extra_headers": {},
                            "auth": { "type": "Bearer", "token": "sk-test" }
                        },
                        "pricing": null,
                        "weight": 50
                    },
                    {
                        "connection": {
                            "id": "conn-b",
                            "name": "b",
                            "provider": "openai",
                            "provider_model": "gpt-4.1",
                            "api_format": "openai.responses",
                            "base_url": "https://api.openai.com/v1",
                            "extra_headers": {},
                            "auth": { "type": "Bearer", "token": "sk-test" }
                        },
                        "pricing": null,
                        "weight": 50
                    }
                ]
            }]
        }))
        .expect("valid routing plan");

        let mut headers = HeaderMap::new();
        headers.insert("user-agent", "codex_cli_rs/0.1.0".parse().unwrap());
        let mut client_metadata = Map::new();
        client_metadata.insert(
            "x-codex-turn-metadata".into(),
            Value::String("{\"turn\":1}".into()),
        );
        client_metadata.insert("thread_id".into(), Value::String("thread-42".into()));

        let first_key = routing_key(&headers, Some(&client_metadata), "req-1");
        let second_key = routing_key(&headers, Some(&client_metadata), "req-2");
        assert_eq!(first_key, "codex:thread-42");
        assert_eq!(second_key, "codex:thread-42");
        assert_eq!(
            order_step_targets(&plan, 0, &first_key),
            order_step_targets(&plan, 0, &second_key)
        );

        let mut other_metadata = client_metadata.clone();
        other_metadata.insert("thread_id".into(), Value::String("thread-99".into()));
        assert_eq!(
            routing_key(&headers, Some(&other_metadata), "req-1"),
            "codex:thread-99"
        );
    }

    #[test]
    fn fallback_status_classification_matches_retryable_upstream_errors() {
        assert!(should_fallback_status(StatusCode::TOO_MANY_REQUESTS));
        assert!(should_fallback_status(StatusCode::INTERNAL_SERVER_ERROR));
        assert!(should_fallback_status(StatusCode::BAD_GATEWAY));
        assert!(should_fallback_status(StatusCode::SERVICE_UNAVAILABLE));
        assert!(should_fallback_status(StatusCode::GATEWAY_TIMEOUT));
        assert!(should_fallback_status(StatusCode::UNAUTHORIZED));
        assert!(should_fallback_status(StatusCode::FORBIDDEN));
        assert!(should_fallback_status(StatusCode::REQUEST_TIMEOUT));

        assert!(!should_fallback_status(StatusCode::OK));
        assert!(!should_fallback_status(StatusCode::BAD_REQUEST));
        assert!(!should_fallback_status(StatusCode::NOT_FOUND));
        assert!(!should_fallback_status(StatusCode::UNPROCESSABLE_ENTITY));
    }
}
