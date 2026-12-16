//! Per-request rate limits (RPM) enforced on the gateway's dedicated Redis
//! (`LANGFUSE_AI_GATEWAY_REDIS_URL`). Every matching rule must admit the
//! request; all keys for an organization share a `{organizationId}` hash tag
//! so one Cluster-safe Lua token-bucket call checks and updates every counter
//! atomically in a single round trip.
use std::{collections::HashMap, sync::Arc};

use serde::Deserialize;
use tokio::sync::OnceCell;

use crate::{
    redis_store::{Breaker, GatewayRedis},
    resolution::{GatewayRateLimitExceeded, ResolutionError, ResolvedRequestContext},
};

/// Twice the 60-second bucket refill period. Every write sets this TTL so idle
/// counters always expire on the `noeviction` gateway Redis.
const COUNTER_TTL_SECONDS: u64 = 120;

/// Atomic all-or-nothing token-bucket admission with continuous lazy refill.
///
/// `KEYS`: `gateway-rl:{<orgId>}:<counter_key>` for each matched rule.
/// `ARGV`: `[ttl_secs, rpm_1, rpm_2, ...]`.
///
/// Returns `{admitted (1|0), denied_index_1based, retry_after_ms}`.
/// When any rule is denied, no counter is decremented and `retry_after_ms` comes
/// from the latest-resetting breached rule.
const TOKEN_BUCKET_LUA: &str = r"
local t = redis.call('TIME')
local now_ms = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local ttl = tonumber(ARGV[1])
local count = #KEYS

local tokens_list = {}
local denied_index = 0
local max_retry_ms = 0

for i = 1, count do
  local rpm = tonumber(ARGV[i + 1])
  local raw = redis.call('GET', KEYS[i])
  local tokens = rpm
  if raw then
    local sep = string.find(raw, ' ', 1, true)
    if sep then
      local stored = tonumber(string.sub(raw, 1, sep - 1))
      local last_ms = tonumber(string.sub(raw, sep + 1))
      if stored and last_ms then
        local elapsed = now_ms - last_ms
        if elapsed < 0 then elapsed = 0 end
        tokens = math.min(rpm, stored + elapsed * (rpm / 60000.0))
      end
    end
  end
  tokens_list[i] = tokens
  if tokens < 1.0 then
    local needed = 1.0 - tokens
    local retry_ms = math.ceil((needed * 60000.0) / rpm)
    if retry_ms > max_retry_ms or denied_index == 0 then
      max_retry_ms = retry_ms
      denied_index = i
    end
  end
end

if denied_index > 0 then
  return {0, denied_index, max_retry_ms}
end

for i = 1, count do
  local remaining = math.max(0.0, tokens_list[i] - 1.0)
  redis.call('SET', KEYS[i], string.format('%.6f %d', remaining, now_ms), 'EX', ttl)
end

return {1, 0, 0}
";

/// Metric enforced by a resolved rate limit counter.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GatewayRateLimitMetric {
    Requests,
}

/// Rolling window of a resolved rate limit counter.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GatewayRateLimitWindow {
    Minute,
}

/// A resolved rate-limit counter returned by Web `/resolve` for a request.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(crate) struct GatewayRateLimit {
    pub key: String,
    pub policy_id: String,
    pub name: String,
    #[serde(deserialize_with = "crate::resolution::string_enum")]
    pub metric: GatewayRateLimitMetric,
    #[serde(deserialize_with = "crate::resolution::string_enum")]
    pub window: GatewayRateLimitWindow,
    pub limit: u32,
}

impl GatewayRateLimit {
    pub(crate) fn is_valid(&self) -> bool {
        !self.key.trim().is_empty()
            && !self.policy_id.trim().is_empty()
            && !self.name.trim().is_empty()
            && self.limit > 0
    }
}

#[derive(Clone, Default)]
pub(crate) struct RateLimits {
    redis: Option<Arc<GatewayRedis>>,
    breaker: Arc<Breaker>,
    script_sha: Arc<OnceCell<String>>,
}

impl RateLimits {
    pub(crate) fn new(redis: Option<Arc<GatewayRedis>>) -> Self {
        Self {
            redis,
            breaker: Arc::new(Breaker::new()),
            script_sha: Arc::new(OnceCell::new()),
        }
    }

    /// Checks and consumes one request from every matching rate limit counter.
    ///
    /// When `LANGFUSE_AI_GATEWAY_REDIS_URL` is unset, rules do not enforce.
    /// When Redis is transiently unreachable, enforcement fails open and logs a
    /// warning plus metric so a Redis hiccup does not block all traffic.
    pub(crate) async fn check(
        &self,
        context: &ResolvedRequestContext,
    ) -> Result<(), ResolutionError> {
        let raw_limits = context.rate_limits();
        if raw_limits.is_empty() {
            return Ok(());
        }
        let organization_id = context.attribution().organization_id().as_str();
        let Some(redis) = &self.redis else {
            tracing::warn!(
                organization_id,
                rule_count = raw_limits.len(),
                "request matches rate limits but LANGFUSE_AI_GATEWAY_REDIS_URL is not set; skipping enforcement"
            );
            return Ok(());
        };

        let limits = deduplicate_limits(raw_limits);
        let (keys, args) = build_eval_args(organization_id, &limits);
        let outcome: Result<(i64, i64, i64), _> = redis
            .eval_lua(
                &self.breaker,
                "rate_limit.check",
                TOKEN_BUCKET_LUA,
                &self.script_sha,
                &keys,
                &args,
            )
            .await;

        let Ok((admitted, denied_index, retry_ms)) = outcome else {
            crate::observability::rate_limit_unavailable(organization_id);
            return Ok(());
        };

        if admitted == 1 {
            return Ok(());
        }

        let breached = usize::try_from(denied_index)
            .ok()
            .and_then(|index| index.checked_sub(1))
            .and_then(|index| limits.get(index))
            .copied()
            .or_else(|| limits.first().copied());
        let Some(breached) = breached else {
            return Ok(());
        };

        let retry_after_secs = ms_to_retry_after_secs(retry_ms);
        crate::observability::rate_limit_exceeded(organization_id);

        Err(ResolutionError::GatewayRateLimited(Box::new(
            GatewayRateLimitExceeded::new(
                breached.policy_id.clone(),
                format_exceeded_message(breached, retry_after_secs),
                organization_id.to_owned(),
                retry_after_secs,
                breached.limit,
            ),
        )))
    }
}

pub(crate) fn counter_key(organization_id: &str, counter_key: &str) -> String {
    format!("gateway-rl:{{{organization_id}}}:{counter_key}")
}

fn deduplicate_limits(limits: &[GatewayRateLimit]) -> Vec<&GatewayRateLimit> {
    let mut index_by_key: HashMap<&str, usize> = HashMap::with_capacity(limits.len());
    let mut result: Vec<&GatewayRateLimit> = Vec::with_capacity(limits.len());
    for limit in limits {
        if let Some(&existing_index) = index_by_key.get(limit.key.as_str()) {
            if let Some(existing) = result.get_mut(existing_index)
                && limit.limit < existing.limit
            {
                *existing = limit;
            }
        } else {
            index_by_key.insert(limit.key.as_str(), result.len());
            result.push(limit);
        }
    }
    result
}

fn build_eval_args(organization_id: &str, limits: &[&GatewayRateLimit]) -> (Vec<String>, Vec<u64>) {
    let keys = limits
        .iter()
        .map(|limit| counter_key(organization_id, &limit.key))
        .collect();
    let mut args = Vec::with_capacity(limits.len() + 1);
    args.push(COUNTER_TTL_SECONDS);
    for limit in limits {
        args.push(u64::from(limit.limit));
    }
    (keys, args)
}

fn ms_to_retry_after_secs(ms: i64) -> u64 {
    let clamped = u64::try_from(ms).unwrap_or(0);
    clamped.div_ceil(1_000).max(1)
}

fn format_exceeded_message(limit: &GatewayRateLimit, retry_after_secs: u64) -> String {
    let unit = match (limit.metric, limit.limit) {
        (GatewayRateLimitMetric::Requests, 1) => "request",
        (GatewayRateLimitMetric::Requests, _) => "requests",
    };
    let window = match limit.window {
        GatewayRateLimitWindow::Minute => "minute",
    };
    format!(
        "Rate limit \"{}\" exceeded ({} {unit} per {window}). Retry after {retry_after_secs}s.",
        limit.name, limit.limit
    )
}

#[cfg(test)]
mod tests;
