use super::*;

fn limit(key: &str, name: &str, rpm: u32) -> GatewayRateLimit {
    GatewayRateLimit {
        key: key.to_owned(),
        policy_id: format!("pol-{key}"),
        name: name.to_owned(),
        metric: GatewayRateLimitMetric::Requests,
        window: GatewayRateLimitWindow::Minute,
        limit: rpm,
    }
}

#[test]
fn counter_keys_use_org_hash_tag_under_gateway_rl_prefix() {
    assert_eq!(
        counter_key("org-123", "rl-1:key:k1:model:c1:gpt-4o:requests:minute"),
        "gateway-rl:{org-123}:rl-1:key:k1:model:c1:gpt-4o:requests:minute"
    );
}

#[test]
fn deduplicate_keeps_strictest_rpm_and_preserves_order() {
    let limits = vec![
        limit("k1", "Rule A", 120),
        limit("k2", "Rule B", 60),
        limit("k1", "Rule A tighter", 30),
    ];
    let deduped = deduplicate_limits(&limits);
    assert_eq!(deduped.len(), 2);
    assert_eq!(deduped[0].key, "k1");
    assert_eq!(deduped[0].limit, 30);
    assert_eq!(deduped[1].key, "k2");
    assert_eq!(deduped[1].limit, 60);
}

#[test]
fn retry_after_rounds_up_to_at_least_one_second() {
    assert_eq!(ms_to_retry_after_secs(-500), 1);
    assert_eq!(ms_to_retry_after_secs(0), 1);
    assert_eq!(ms_to_retry_after_secs(1), 1);
    assert_eq!(ms_to_retry_after_secs(1_000), 1);
    assert_eq!(ms_to_retry_after_secs(1_001), 2);
    assert_eq!(ms_to_retry_after_secs(30_000), 30);
}

#[test]
fn message_handles_singular_and_plural_requests() {
    assert_eq!(
        format_exceeded_message(&limit("k1", "Strict", 1), 60),
        "Rate limit \"Strict\" exceeded (1 request per minute). Retry after 60s."
    );
    assert_eq!(
        format_exceeded_message(&limit("k2", "Default per key", 120), 2),
        "Rate limit \"Default per key\" exceeded (120 requests per minute). Retry after 2s."
    );
}

#[tokio::test]
async fn lua_token_bucket_enforces_all_rules_atomically_with_ttl_when_redis_configured() {
    let Ok(url) = std::env::var("LANGFUSE_AI_GATEWAY_REDIS_URL") else {
        return;
    };
    let config = crate::config::SpendCountersConfig {
        nodes: vec![url],
        cluster: false,
    };
    let redis = Arc::new(GatewayRedis::new(config));
    let breaker = Breaker::new();
    let sha_cache = OnceCell::new();
    let org_id = format!("test-rl-{}", uuid::Uuid::now_v7());

    // Two rules: fast (60 RPM -> 1s refill) and slow (2 RPM -> 30s refill).
    let fast = limit("fast", "Fast rule", 60);
    let slow = limit("slow", "Slow rule", 2);
    let both = [&fast, &slow];
    let (keys, args) = build_eval_args(&org_id, &both);

    // First 2 requests pass both rules (first loads SHA, second uses cached EVALSHA).
    for _ in 0..2 {
        let (admitted, denied_index, retry_ms): (i64, i64, i64) = redis
            .eval_lua(
                &breaker,
                "test.eval",
                TOKEN_BUCKET_LUA,
                &sha_cache,
                &keys,
                &args,
            )
            .await
            .unwrap();
        assert_eq!((admitted, denied_index, retry_ms), (1, 0, 0));
    }
    assert!(sha_cache.get().is_some());

    // Third request is denied by the slow rule, does NOT deduct from fast rule,
    // and returns ~30s retry_after.
    let (admitted, denied_index, retry_ms): (i64, i64, i64) = redis
        .eval_lua(
            &breaker,
            "test.eval",
            TOKEN_BUCKET_LUA,
            &sha_cache,
            &keys,
            &args,
        )
        .await
        .unwrap();
    assert_eq!(admitted, 0);
    assert_eq!(denied_index, 2);
    let retry_secs = ms_to_retry_after_secs(retry_ms);
    assert!(
        (25..=30).contains(&retry_secs),
        "expected ~30s retry_after, got {retry_secs}s"
    );

    // Every written key carries a short TTL <= COUNTER_TTL_SECONDS for noeviction Redis.
    let fast_key = counter_key(&org_id, &fast.key);
    let slow_key = counter_key(&org_id, &slow.key);
    let mut ttl_pipe = redis::pipe();
    ttl_pipe.cmd("TTL").arg(&fast_key).cmd("TTL").arg(&slow_key);
    let (fast_ttl, slow_ttl): (i64, i64) = redis
        .query_pipeline(&breaker, "test.ttl", &ttl_pipe)
        .await
        .unwrap();
    assert!(fast_ttl > 0 && fast_ttl <= i64::try_from(COUNTER_TTL_SECONDS).unwrap());
    assert!(slow_ttl > 0 && slow_ttl <= i64::try_from(COUNTER_TTL_SECONDS).unwrap());

    // Clean up test keys.
    let mut del_pipe = redis::pipe();
    del_pipe.cmd("DEL").arg(&fast_key).arg(&slow_key).ignore();
    let _: () = redis
        .query_pipeline(&breaker, "test.del", &del_pipe)
        .await
        .unwrap();
}
