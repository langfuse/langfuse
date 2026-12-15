//! Per-request rate limits (RPM) enforced on the gateway's dedicated Redis
//! (`LANGFUSE_AI_GATEWAY_REDIS_URL`). Every matching rule must admit the
//! request; all keys for an organization share a `{organizationId}` hash tag
//! so one Cluster-safe Lua token-bucket call checks and updates every counter
//! atomically in a single round trip.
use std::{collections::HashMap, sync::Arc};

use serde::Deserialize;

use crate::{
    redis_store::GatewayRedis,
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
/// Returns `{admitted (1|0), denied_index_1based, retry_after_ms, limit, remaining, reset_ms}`.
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
  local tightest_limit = tonumber(ARGV[denied_index + 1])
  local tightest_remaining = math.max(0, math.floor(tokens_list[denied_index]))
  return {0, denied_index, max_retry_ms, tightest_limit, tightest_remaining, max_retry_ms}
end

local tightest_limit = tonumber(ARGV[2])
local first_rem = math.max(0.0, tokens_list[1] - 1.0)
local tightest_remaining = math.floor(first_rem)
local tightest_reset_ms = math.ceil(((tightest_limit - first_rem) * 60000.0) / tightest_limit)

for i = 1, count do
  local rpm = tonumber(ARGV[i + 1])
  local remaining_f = math.max(0.0, tokens_list[i] - 1.0)
  redis.call('SET', KEYS[i], string.format('%.6f %d', remaining_f, now_ms), 'EX', ttl)
  local remaining = math.floor(remaining_f)
  if remaining < tightest_remaining or (remaining == tightest_remaining and rpm < tightest_limit) then
    tightest_limit = rpm
    tightest_remaining = remaining
    tightest_reset_ms = math.ceil(((rpm - remaining_f) * 60000.0) / rpm)
  end
end

return {1, 0, 0, tightest_limit, tightest_remaining, tightest_reset_ms}
";

/// A resolved RPM counter returned by Web `/resolve` for a request.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub(crate) struct GatewayRateLimit {
    pub key: String,
    pub policy_id: String,
    pub name: String,
    pub requests_per_minute: u32,
}

impl GatewayRateLimit {
    pub(crate) fn is_valid(&self) -> bool {
        !self.key.trim().is_empty()
            && !self.policy_id.trim().is_empty()
            && !self.name.trim().is_empty()
            && self.requests_per_minute > 0
    }
}

#[derive(Clone, Default)]
pub(crate) struct RateLimits {
    redis: Option<Arc<GatewayRedis>>,
}

impl RateLimits {
    pub(crate) fn new(redis: Option<Arc<GatewayRedis>>) -> Self {
        Self { redis }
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
        let cmd = build_eval_command(organization_id, &limits);
        let outcome: Result<(i64, i64, i64, i64, i64, i64), _> =
            redis.query_cmd("rate_limit.check", &cmd).await;

        let Ok((admitted, denied_index, retry_ms, limit_val, remaining_val, reset_ms)) = outcome
        else {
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
        let reset_secs = ms_to_retry_after_secs(reset_ms);
        let limit = u32::try_from(limit_val).unwrap_or(breached.requests_per_minute);
        let remaining = u32::try_from(remaining_val).unwrap_or(0);

        crate::observability::rate_limit_exceeded(organization_id);

        Err(ResolutionError::GatewayRateLimited(Box::new(
            GatewayRateLimitExceeded::new(
                breached.policy_id.clone(),
                format_exceeded_message(breached, retry_after_secs),
                organization_id.to_owned(),
                retry_after_secs,
                limit,
                remaining,
                reset_secs,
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
                && limit.requests_per_minute < existing.requests_per_minute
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

fn build_eval_command(organization_id: &str, limits: &[&GatewayRateLimit]) -> redis::Cmd {
    let mut cmd = redis::cmd("EVAL");
    cmd.arg(TOKEN_BUCKET_LUA).arg(limits.len());
    for limit in limits {
        cmd.arg(counter_key(organization_id, &limit.key));
    }
    cmd.arg(COUNTER_TTL_SECONDS);
    for limit in limits {
        cmd.arg(limit.requests_per_minute);
    }
    cmd
}

fn ms_to_retry_after_secs(ms: i64) -> u64 {
    let clamped = u64::try_from(ms).unwrap_or(0);
    clamped.div_ceil(1_000).max(1)
}

fn format_exceeded_message(limit: &GatewayRateLimit, retry_after_secs: u64) -> String {
    let unit = if limit.requests_per_minute == 1 {
        "request"
    } else {
        "requests"
    };
    format!(
        "Rate limit \"{}\" exceeded ({} {unit} per minute). Retry after {retry_after_secs}s.",
        limit.name, limit.requests_per_minute
    )
}

#[cfg(test)]
mod tests;
