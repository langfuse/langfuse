use super::*;

#[test]
fn deduplicate_keeps_strictest_limit_and_preserves_order() {
    let make = |key: &str, name: &str, rpm: u32| GatewayRateLimit {
        key: key.to_owned(),
        policy_id: format!("pol-{key}"),
        name: name.to_owned(),
        metric: GatewayRateLimitMetric::Requests,
        window: GatewayRateLimitWindow::Minute,
        limit: rpm,
    };
    let limits = vec![
        make("k1", "Rule A", 120),
        make("k2", "Rule B", 60),
        make("k1", "Rule A tighter", 30),
    ];
    let deduped = deduplicate_limits(&limits);
    assert_eq!(deduped.len(), 2);
    assert_eq!(deduped[0].key, "k1");
    assert_eq!(deduped[0].limit, 30);
    assert_eq!(deduped[1].key, "k2");
    assert_eq!(deduped[1].limit, 60);
}
