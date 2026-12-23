import { createHash } from "node:crypto";
import calculateSlot from "cluster-key-slot";
import { getShardIndex, recordGauge, redis } from "@langfuse/shared/src/server";

export const CLEANUP_SIZE = 100;
export const REDIS_BATCH_SIZE = 50;
const SLOT_COUNT = 16_384;
const BOUNDS_SAMPLE_SIZE = 20;

/** The map settings a domain's config provides; tests reassign them at runtime. */
type DispatchMapConfig = {
  shardCount: number;
  pendingTtlMs: number;
  dispatchIntervalMs: number;
  boundsTtlMs: number;
};

// A fixed 128-bit identity keeps arbitrary project/item identifiers out of the
// retained map. Due/state keep the full identifiers for dispatch.
function hashDispatchMember(member: string): Buffer {
  return createHash("sha256").update(member).digest().subarray(0, 16);
}

/** One domain's sharded Redis maps: per shard a `pending` hash and a `due` index, plus one bounds key per member. */
export class DispatchMaps {
  private readonly shardTags = new Map<string, string>();

  constructor(
    private readonly tagPrefix: string,
    readonly config: DispatchMapConfig,
  ) {}

  shard(member: string): number {
    return getShardIndex(member, this.config.shardCount);
  }

  /** Tag whose slot sits mid-range in this shard's share of the slot space, so shards spread evenly over masters. */
  tag(shard: number): string {
    const count = this.config.shardCount;
    const cached = this.shardTags.get(`${count}:${shard}`);
    if (cached !== undefined) return cached;
    const width = SLOT_COUNT / count;
    const low = Math.floor((shard + 0.375) * width);
    const high = Math.ceil((shard + 0.625) * width);
    for (let suffix = 0; ; suffix++) {
      const tag = `{${this.tagPrefix}:${shard}:${suffix.toString(36)}}`;
      const slot = calculateSlot(tag);
      if (slot >= low && slot < high) {
        this.shardTags.set(`${count}:${shard}`, tag);
        return tag;
      }
    }
  }

  keys(shard: number) {
    const tag = this.tag(shard);
    return {
      pending: `${tag}:pending`,
      due: `${tag}:due`,
    };
  }

  /** One string key per member with a native TTL; the raw 16-byte member hash keeps the key short. */
  boundsKey(shard: number, member: string): Buffer {
    return Buffer.concat([
      Buffer.from(`${this.tag(shard)}:b:`),
      hashDispatchMember(member),
    ]);
  }
}

const scriptHashes = new Map<string, string>();

export async function evalScript(
  script: string,
  keys: (string | Buffer)[],
  args: (string | number | Buffer)[],
): Promise<unknown> {
  if (!redis) throw new Error("Events dispatch requires Redis");
  let hash = scriptHashes.get(script);
  if (hash === undefined) {
    hash = createHash("sha1").update(script).digest("hex");
    scriptHashes.set(script, hash);
  }
  try {
    return await redis.evalsha(hash, keys.length, ...keys, ...args);
  } catch (error) {
    // SCRIPT FLUSH or a promoted primary can have an empty script cache.
    // A cache miss cannot have applied any updates; other failures propagate.
    if (!(error instanceof Error) || !error.message.startsWith("NOSCRIPT"))
      throw error;
    return redis.eval(script, keys.length, ...keys, ...args);
  }
}

// Trace and session dispatch run these exact strings, and the text sets each script's SHA-1.
// Fork a script for one domain rather than editing it when their needs diverge.

const EXPIRE_PENDING_SCRIPT = `
  local function expirePending(pendingKey, dueKey, now, retention)
    local expired = redis.call('ZRANGE', dueKey, '-inf', now - retention,
      'BYSCORE', 'LIMIT', 0, ${CLEANUP_SIZE})
    for _, member in ipairs(expired) do
      redis.call('HDEL', pendingKey, member)
      redis.call('ZREM', dueKey, member)
    end
    return #expired
  end
`;

// KEYS: pending, due, then one bounds key per member.
// ARGV: idle time, bounds TTL, pending TTL, then per member: member, min start, max start, revision, rules JSON, bytes.
export const RECORD_SCRIPT = `
  ${EXPIRE_PENDING_SCRIPT}
  local pendingKey, dueKey = KEYS[1], KEYS[2]
  local clock = redis.call('TIME')
  local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
  -- Readiness uses recording time plus idle interval, not the spans' start times.
  local due = now + tonumber(ARGV[1])
  local boundsTtl = tonumber(ARGV[2])
  local pendingTtl = tonumber(ARGV[3])
  local wrotePending = false
  for key = 3, #KEYS do
    -- Each bounds key has six matching arguments.
    local i = 4 + (key - 3) * 6
    local member = ARGV[i]
    local minStart = tonumber(ARGV[i + 1])
    local maxStart = tonumber(ARGV[i + 2])
    local incomingRules = cjson.decode(ARGV[i + 4])
    local serializedEventBytes = tonumber(ARGV[i + 5])

    -- 1. Merge bounds and refresh this trace's TTL, including nonmatches.
    local previousBounds = redis.call('GET', KEYS[key])
    if previousBounds then
      local bounds = cmsgpack.unpack(previousBounds)
      minStart = math.min(minStart, bounds[1])
      maxStart = math.max(maxStart, bounds[2])
      serializedEventBytes = serializedEventBytes + bounds[3]
    end
    redis.call('SET', KEYS[key], cmsgpack.pack({
      minStart, maxStart, serializedEventBytes
    }), 'PX', boundsTtl)

    -- 2. Merge pending selections; discard expired or incomplete state.
    local previousPending = redis.call('HGET', pendingKey, member)
    local pending = previousPending and cjson.decode(previousPending)
    local priorDue = tonumber(redis.call('ZSCORE', dueKey, member))
    if (pending or priorDue) and (not previousBounds or not priorDue or priorDue + pendingTtl <= now) then
      pending = nil
      redis.call('HDEL', pendingKey, member)
      redis.call('ZREM', dueKey, member)
    end
    if pending or #incomingRules > 0 then
      local rules = {}
      local seen = {}
      for _, id in ipairs(pending and pending.rules or {}) do
        if not seen[id] then table.insert(rules, id); seen[id] = true end
      end
      for _, id in ipairs(incomingRules) do
        if not seen[id] then table.insert(rules, id); seen[id] = true end
      end
      redis.call('HSET', pendingKey, member, cjson.encode({
        revision = ARGV[i + 3], rules = rules,
        failed_cnt = pending and pending.failed_cnt or 0
      }))
      -- 3. Postpone pending traces on every arrival, including nonmatches.
      redis.call('ZADD', dueKey, due, member)
      wrotePending = true
    end
  end
  -- Expire inactive shards without shortening pending deadlines.
  local function extendExpiry(key, deadline)
    if redis.call('PEXPIRETIME', key) < deadline then
      redis.call('PEXPIREAT', key, string.format('%.0f', deadline))
    end
  end
  -- Bound pending storage even when the dispatcher is paused during recording.
  local expired = expirePending(pendingKey, dueKey, now, pendingTtl)
  if wrotePending then
    extendExpiry(pendingKey, due + pendingTtl)
    extendExpiry(dueKey, due + pendingTtl)
  end
  return expired
`;

// Read readiness, revision and retained bounds atomically before enqueueing.
// KEYS: due, pending, then one bounds key per member; ARGV: cutoff, pending TTL, then the members.
export const HYDRATE_RECORDING_SCRIPT = `
  local clock = redis.call('TIME')
  local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
  local result = {}
  for key = 3, #KEYS do
    local member = ARGV[key]
    local due = tonumber(redis.call('ZSCORE', KEYS[1], member))
    if due and due <= tonumber(ARGV[1]) and due > now - tonumber(ARGV[2]) then
      local pending = redis.call('HGET', KEYS[2], member)
      local packedBounds = pending and redis.call('GET', KEYS[key])
      if pending and packedBounds then
        local bounds = cmsgpack.unpack(packedBounds)
        local record = cjson.decode(pending)
        table.insert(result, member)
        table.insert(result, cjson.encode({
          revision = record.revision,
          minStart = bounds[1], maxStart = bounds[2],
          serializedEventBytes = bounds[3],
          -- cjson encodes an empty table as an object, so omit empty rules.
          ruleIds = (record.rules and #record.rules > 0) and record.rules or nil,
          failedCount = record.failed_cnt or 0
        }))
        table.insert(result, tostring(due))
      else
        -- Orphans must not keep occupying the oldest-due candidate window.
        redis.call('HDEL', KEYS[2], member)
        redis.call('ZREM', KEYS[1], member)
      end
    end
  end
  return result
`;

// Enqueue acknowledgement preserves newer arrivals and leaves bounds untouched.
// KEYS: due, pending; ARGV: member and revision pairs. Returns 1 per removed member, else 0.
export const ACKNOWLEDGE_RECORDING_SCRIPT = `
  local result = {}
  for i = 1, #ARGV, 2 do
    local pending = redis.call('HGET', KEYS[2], ARGV[i])
    if pending and cjson.decode(pending).revision == ARGV[i + 1] then
      redis.call('HDEL', KEYS[2], ARGV[i])
      redis.call('ZREM', KEYS[1], ARGV[i])
      table.insert(result, 1)
    else
      table.insert(result, 0)
    end
  end
  return result
`;

// Return traces whose processing failed after enqueueing.
// KEYS: pending, due, then one bounds key per member.
// ARGV: pending TTL, then per member: member, failed revision, fresh revision, rules JSON, failed count, backoff.
// Returns per member: 0 bounds expired, 1 restored, 2 merged into newer pending state.
export const RESTORE_RECORDING_SCRIPT = `
  local pendingKey, dueKey = KEYS[1], KEYS[2]
  local clock = redis.call('TIME')
  local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
  local pendingTtl = tonumber(ARGV[1])
  local latestDue = 0
  local result = {}
  for key = 3, #KEYS do
    local i = 2 + (key - 3) * 6
    local member = ARGV[i]
    if redis.call('EXISTS', KEYS[key]) == 0 then
      table.insert(result, 0)
    else
      local previous = redis.call('HGET', pendingKey, member)
      local pending = previous and cjson.decode(previous)
      local rules = {}
      local seen = {}
      for _, id in ipairs(pending and pending.rules or {}) do
        if not seen[id] then table.insert(rules, id); seen[id] = true end
      end
      for _, id in ipairs(cjson.decode(ARGV[i + 3])) do
        if not seen[id] then table.insert(rules, id); seen[id] = true end
      end
      -- The failed revision is still pending when the dispatcher has not acknowledged it yet;
      -- replacing it keeps that acknowledgement from deleting the retry.
      if pending and pending.revision ~= ARGV[i + 1] then
        -- Newer activity owns revision, due and failures; keep the failed rules.
        pending.rules = rules
        redis.call('HSET', pendingKey, member, cjson.encode(pending))
        table.insert(result, 2)
      else
        local due = now + tonumber(ARGV[i + 5])
        redis.call('HSET', pendingKey, member, cjson.encode({
          revision = ARGV[i + 2], rules = rules,
          failed_cnt = tonumber(ARGV[i + 4])
        }))
        redis.call('ZADD', dueKey, due, member)
        latestDue = math.max(latestDue, due)
        table.insert(result, 1)
      end
    end
  end
  if latestDue > 0 then
    for _, key in ipairs({ pendingKey, dueKey }) do
      if redis.call('PEXPIRETIME', key) < latestDue + pendingTtl then
        redis.call('PEXPIREAT', key, string.format('%.0f', latestDue + pendingTtl))
      end
    end
  end
  return result
`;

// Retain traces for a bounded time after readiness. Reuse the due index so
// cleanup needs no full hash scan. Whole-key expiry is an inactivity backstop.
const SNAPSHOT_EXPIRE_PENDING_SCRIPT = `
  local function expirePending(now, retention, limit)
    local expired = redis.call('ZRANGE', KEYS[1], '-inf', now - retention,
      'BYSCORE', 'LIMIT', 0, limit)
    for _, member in ipairs(expired) do
      redis.call('ZREM', KEYS[1], member)
      redis.call('HDEL', KEYS[2], member)
    end
    return #expired
  end
`;

// Cleanup stays bounded even when the dispatcher has accumulated a backlog.
// Keep the first Redis timestamp as the cutoff throughout this run.
export const SNAPSHOT_SCRIPT = `
  ${SNAPSHOT_EXPIRE_PENDING_SCRIPT}
  local clock = redis.call('TIME')
  local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
  local retention = tonumber(ARGV[1])
  local cutoff = tonumber(ARGV[2]) or now
  local expired = expirePending(now, retention, ${CLEANUP_SIZE})
  local pending = redis.call('ZCARD', KEYS[1])
  local ready = math.max(0, redis.call('ZCOUNT', KEYS[1], '-inf', cutoff)
    - redis.call('ZCOUNT', KEYS[1], '-inf', now - retention))
  local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {now, cutoff, pending, ready, first[2] or tostring(now), expired}
`;

// EVAL applies the shared client's key prefix and routes keys to their
// cluster slot. Raw MEMORY commands do not identify keys in ioredis metadata.
const MEMORY_SCRIPT = `
local result = {
  redis.call('MEMORY', 'USAGE', KEYS[1], 'SAMPLES', 5) or 0,
  redis.call('ZCARD', KEYS[1]),
  redis.call('MEMORY', 'USAGE', KEYS[2], 'SAMPLES', 5) or 0,
  redis.call('HLEN', KEYS[2])
}
return result
`;

const BOUNDS_MEMORY_SCRIPT = `
local result = {}
for i = 1, #KEYS do
  table.insert(result, redis.call('MEMORY', 'USAGE', KEYS[i]) or 0)
end
return result
`;

/** Bounds are one key per member without an index; sample the bounds of a few pending members per shard instead of scanning. */
export async function collectMapMemory(
  maps: DispatchMaps,
  metricPrefix: string,
  missingRedis: string,
): Promise<void> {
  if (!redis) throw new Error(missingRedis);
  const totals = [0, 0, 0, 0];
  let sampledBoundsBytes = 0;
  let sampledBoundsKeys = 0;
  for (let shard = 0; shard < maps.config.shardCount; shard++) {
    const { due, pending } = maps.keys(shard);
    const values = (await redis.eval(
      MEMORY_SCRIPT,
      2,
      due,
      pending,
    )) as number[];
    values.forEach((value, index) => (totals[index] += Number(value)));
    const members = (await redis.hrandfield(pending, BOUNDS_SAMPLE_SIZE)) as
      | string[]
      | null;
    if (!members || members.length === 0) continue;
    const keys = members.map((member) => maps.boundsKey(shard, member));
    const sizes = (await redis.eval(
      BOUNDS_MEMORY_SCRIPT,
      keys.length,
      ...keys,
    )) as number[];
    for (const size of sizes) {
      if (Number(size) > 0) {
        sampledBoundsBytes += Number(size);
        sampledBoundsKeys++;
      }
    }
  }
  // These are global snapshots emitted by each eligible worker. Aggregate
  // duplicate reporters with max/latest, never sum their identical gauges.
  ["due", "pending"].forEach((key, index) => {
    recordGauge(`${metricPrefix}.redis_key_bytes`, totals[index * 2], {
      key,
      shard: "total",
      unit: "bytes",
    });
    recordGauge(`${metricPrefix}.redis_key_entries`, totals[index * 2 + 1], {
      key,
      shard: "total",
      unit: "records",
    });
  });
  if (sampledBoundsKeys === 0) return;
  recordGauge(
    `${metricPrefix}.redis_key_bytes`,
    Math.round(sampledBoundsBytes / sampledBoundsKeys),
    { key: "bounds", shard: "sampled_mean", unit: "bytes" },
  );
}
