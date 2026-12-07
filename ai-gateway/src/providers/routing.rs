//! Virtual model target ordering and fallback classification.
use axum::http::{HeaderMap, StatusCode};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::resolution::{RoutingPlan, RoutingStep, RoutingStrategy, RoutingTarget};

/// Resolves the ordered sequence of `(step_index, target_index)` pairs to try
/// for a virtual model routing plan.
///
/// Steps execute in order; targets within each weighted step are ordered
/// deterministically by the caller's session ID (falling back to `fallback_seed`
/// when no session identity is present in headers or body `client_metadata`).
pub(crate) fn plan_candidate_indices(
    plan: &RoutingPlan,
    headers: &HeaderMap,
    client_metadata: Option<&Map<String, Value>>,
    fallback_seed: &str,
) -> Vec<(usize, usize)> {
    let session_id = crate::telemetry::session_id_from_request(headers, client_metadata);
    let routing_key = session_id.as_deref().unwrap_or(fallback_seed);

    let mut indices = Vec::new();
    for (step_index, step) in plan.steps.iter().enumerate() {
        for target_index in
            order_step_indices(&plan.virtual_model.id, step_index, step, routing_key)
        {
            indices.push((step_index, target_index));
        }
    }
    indices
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

fn order_step_indices(
    virtual_model_id: &str,
    step_index: usize,
    step: &RoutingStep,
    routing_key: &str,
) -> Vec<usize> {
    match step.strategy {
        RoutingStrategy::Weighted => {
            order_weighted_indices(virtual_model_id, step_index, &step.targets, routing_key)
        }
    }
}

/// Orders target indices within a weighted step deterministically without
/// replacement using SHA-256 first-4-bytes normalization.
fn order_weighted_indices(
    virtual_model_id: &str,
    step_index: usize,
    targets: &[RoutingTarget],
    routing_key: &str,
) -> Vec<usize> {
    if targets.len() <= 1 {
        return (0..targets.len()).collect();
    }

    let mut remaining: Vec<usize> = (0..targets.len()).collect();
    let mut ordered = Vec::with_capacity(targets.len());
    let mut round = 0usize;

    while remaining.len() > 1 {
        let total_weight: u64 = remaining
            .iter()
            .filter_map(|&index| targets.get(index))
            .map(|target| u64::from(target.weight))
            .sum();
        if total_weight == 0 {
            break;
        }
        let seed = format!("{virtual_model_id}:{step_index}:{round}:{routing_key}");
        let sample = normalized_hash(&seed);
        let picked_pos = pick_weighted_position(&remaining, targets, total_weight, sample);
        ordered.push(remaining.remove(picked_pos));
        round += 1;
    }
    ordered.extend(remaining);
    ordered
}

#[expect(
    clippy::cast_precision_loss,
    reason = "step weights are small integers (<= 5 * 100) so u64 to f64 is exact"
)]
fn pick_weighted_position(
    remaining: &[usize],
    targets: &[RoutingTarget],
    total_weight: u64,
    sample: f64,
) -> usize {
    let mut cumulative = 0u64;
    let total = total_weight as f64;
    for (position, &target_index) in remaining.iter().enumerate() {
        let Some(target) = targets.get(target_index) else {
            continue;
        };
        cumulative = cumulative.saturating_add(u64::from(target.weight));
        if sample < (cumulative as f64) / total {
            return position;
        }
    }
    remaining.len().saturating_sub(1)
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

        let first = order_weighted_indices("vm-1", 0, &targets, "session-abc");
        let second = order_weighted_indices("vm-1", 0, &targets, "session-abc");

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
            let ordered = order_weighted_indices("vm-split", 0, &targets, &format!("sess-{i}"));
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
        client_metadata.insert("thread_id".into(), Value::String("thread-42".into()));

        let first = plan_candidate_indices(&plan, &headers, Some(&client_metadata), "req-1");
        let second = plan_candidate_indices(&plan, &headers, Some(&client_metadata), "req-2");
        assert_eq!(first, second);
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
