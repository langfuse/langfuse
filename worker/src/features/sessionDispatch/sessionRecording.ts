import { createHash, randomUUID } from "node:crypto";
import calculateSlot from "cluster-key-slot";
import {
  getShardIndex,
  getTracingReadinessSettings,
  logger,
  recordIncrement,
  redis,
} from "@langfuse/shared/src/server";
import { sessionDispatchConfig } from "./config";

const REDIS_BATCH_SIZE = 50;
const CLEANUP_SIZE = 100;
const SLOT_COUNT = 16_384;
const shardTags = new Map<string, string>();

export type SessionSpanActivity = {
  sessionId: string;
  spanStartTimeISO: string;
  /** Already filtered and sampled; [] still records activity. */
  ruleIds: readonly string[];
  /** Estimated bytes for dispatch after the writer accepts the post-overflow row. */
  serializedEventBytes: number;
};

export function getSessionDispatchShard(member: string): number {
  return getShardIndex(member, sessionDispatchConfig.shardCount);
}

/** Tag whose slot sits mid-range in this shard's share of the slot space, so shards spread evenly over masters. */
/** @internal */
export function getSessionRecordingTag(shard: number): string {
  const count = sessionDispatchConfig.shardCount;
  const cached = shardTags.get(`${count}:${shard}`);
  if (cached !== undefined) return cached;
  const width = SLOT_COUNT / count;
  const low = Math.floor((shard + 0.375) * width);
  const high = Math.ceil((shard + 0.625) * width);
  for (let suffix = 0; ; suffix++) {
    const tag = `{session-dispatch:${shard}:${suffix.toString(36)}}`;
    const slot = calculateSlot(tag);
    if (slot >= low && slot < high) {
      shardTags.set(`${count}:${shard}`, tag);
      return tag;
    }
  }
}

export function getSessionRecordingKeys(shard: number) {
  const tag = getSessionRecordingTag(shard);
  return {
    pending: `${tag}:pending`,
    due: `${tag}:due`,
  };
}

/**
 * One string key per session with a native TTL. A fixed 16-byte SHA-256 prefix
 * keeps arbitrary project/session identifiers out of the retained key; due and
 * pending keep the full identity.
 */
export function getSessionRecordingBoundsKey(
  shard: number,
  member: string,
): Buffer {
  return Buffer.concat([
    Buffer.from(`${getSessionRecordingTag(shard)}:b:`),
    createHash("sha256").update(member).digest().subarray(0, 16),
  ]);
}

/** The project's session idle time, capped to the pending window minus one dispatch interval. */
async function resolveSessionIdleMs(projectId: string): Promise<number> {
  let sessionIdleMs: number | null = null;
  try {
    ({ sessionIdleMs } = await getTracingReadinessSettings(projectId));
  } catch (error) {
    recordIncrement("langfuse.session_dispatch.idle_time_read_failures", 1);
    logger.warn("Failed to read session idle time, using the default", {
      projectId,
      error,
    });
  }
  return Math.min(
    sessionIdleMs ?? sessionDispatchConfig.defaultIdleMs,
    sessionDispatchConfig.pendingTtlMs -
      sessionDispatchConfig.dispatchIntervalMs,
  );
}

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
const RECORD_SCRIPT = `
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

    -- 1. Merge bounds and refresh this session's TTL, including nonmatches.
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
      -- 3. Postpone pending sessions on every arrival, including nonmatches.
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
export const HYDRATE_SESSION_SCRIPT = `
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
export const ACKNOWLEDGE_SESSION_SCRIPT = `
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

const recordingScriptHashes = new Map(
  [RECORD_SCRIPT, HYDRATE_SESSION_SCRIPT, ACKNOWLEDGE_SESSION_SCRIPT].map(
    (script) => [script, createHash("sha1").update(script).digest("hex")],
  ),
);

export async function evalRecording(
  script: string,
  keys: (string | Buffer)[],
  args: (string | number)[],
) {
  if (!redis) throw new Error("Session rule recording requires Redis");
  try {
    return await redis.evalsha(
      recordingScriptHashes.get(script)!,
      keys.length,
      ...keys,
      ...args,
    );
  } catch (error) {
    // A cache miss cannot have applied any updates; other failures propagate.
    if (!(error instanceof Error) || !error.message.startsWith("NOSCRIPT"))
      throw error;
    return redis.eval(script, keys.length, ...keys, ...args);
  }
}

function recordTrackingVolume(
  stage: "admitted" | "recorded",
  updates: Iterable<{ eventUpdateCount: number; serializedEventBytes: number }>,
): void {
  let events = 0;
  let bytes = 0;
  for (const update of updates) {
    events += update.eventUpdateCount;
    bytes += update.serializedEventBytes;
  }
  recordIncrement("langfuse.session_dispatch.event_updates", events, { stage });
  recordIncrement("langfuse.session_dispatch.serialized_event_bytes", bytes, {
    stage,
  });
}

/**
 * Accepted spans of admitted sessions, flushed once per ingestion batch.
 * Merges batch activity into Redis bounds, pending, and due; no resampling.
 */
export async function recordSessionActivity(
  projectId: string,
  activity: readonly SessionSpanActivity[],
): Promise<void> {
  // Aggregate this batch locally; Lua merges it with other batches and workers.
  const updatesBySession = new Map<
    string,
    {
      minStart: number;
      maxStart: number;
      eventUpdateCount: number;
      serializedEventBytes: number;
      rules: Set<string>;
    }
  >();
  for (const span of activity) {
    const start = Date.parse(span.spanStartTimeISO);
    if (!Number.isFinite(start)) continue;
    const previous = updatesBySession.get(span.sessionId);
    if (previous) {
      previous.minStart = Math.min(previous.minStart, start);
      previous.maxStart = Math.max(previous.maxStart, start);
      previous.eventUpdateCount++;
      previous.serializedEventBytes += span.serializedEventBytes;
      for (const ruleId of span.ruleIds) previous.rules.add(ruleId);
    } else {
      updatesBySession.set(span.sessionId, {
        minStart: start,
        maxStart: start,
        eventUpdateCount: 1,
        serializedEventBytes: span.serializedEventBytes,
        rules: new Set(span.ruleIds),
      });
    }
  }
  if (updatesBySession.size === 0) return;
  recordTrackingVolume("admitted", updatesBySession.values());
  if (!redis) throw new Error("Session rule recording requires Redis");

  const idleMs = await resolveSessionIdleMs(projectId);
  if (!Number.isSafeInteger(idleMs) || idleMs <= 0)
    throw new Error("Session idle time must be a positive integer");

  const shards = new Map<
    number,
    {
      member: string;
      minStart: number;
      maxStart: number;
      eventUpdateCount: number;
      serializedEventBytes: number;
      rules: Set<string>;
    }[]
  >();
  for (const [sessionId, update] of updatesBySession) {
    const member = JSON.stringify([projectId, sessionId]);
    const shard = getSessionDispatchShard(member);
    const entries = shards.get(shard) ?? [];
    entries.push({ member, ...update });
    shards.set(shard, entries);
  }

  for (const [shard, entries] of shards) {
    const { pending, due } = getSessionRecordingKeys(shard);
    for (let offset = 0; offset < entries.length; offset += REDIS_BATCH_SIZE) {
      const chunk = entries.slice(offset, offset + REDIS_BATCH_SIZE);
      const keys = [
        pending,
        due,
        ...chunk.map(({ member }) =>
          getSessionRecordingBoundsKey(shard, member),
        ),
      ];
      const args = [
        idleMs,
        sessionDispatchConfig.boundsTtlMs,
        sessionDispatchConfig.pendingTtlMs,
        ...chunk.flatMap(
          ({ member, minStart, maxStart, rules, serializedEventBytes }) => [
            member,
            minStart,
            maxStart,
            randomUUID(),
            JSON.stringify([...rules]),
            serializedEventBytes,
          ],
        ),
      ];
      const expired = Number(await evalRecording(RECORD_SCRIPT, keys, args));
      // Count each acknowledged chunk, even if a later chunk fails.
      recordTrackingVolume("recorded", chunk);
      recordIncrement(
        "langfuse.session_dispatch.tracked_sessions",
        chunk.length,
      );
      recordIncrement("langfuse.session_dispatch.expired_sessions", expired, {
        source: "ingestion",
      });
    }
  }
}
