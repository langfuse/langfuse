import { randomUUID } from "node:crypto";
import {
  getTracingReadinessSettings,
  logger,
  recordIncrement,
  redis,
} from "@langfuse/shared/src/server";
import {
  DispatchMaps,
  evalScript,
  RECORD_SCRIPT,
  REDIS_BATCH_SIZE,
} from "../readiness";
import { traceDispatchConfig } from "../config";

const traceMaps = new DispatchMaps("trace-dispatch", traceDispatchConfig);

export function getTraceDispatchShard(member: string): number {
  return traceMaps.shard(member);
}

/** @internal */
export function getRecordingTag(shard: number): string {
  return traceMaps.tag(shard);
}

export function getRecordingKeys(shard: number) {
  return traceMaps.keys(shard);
}

/** One string key per trace with a native TTL; the raw 16-byte trace hash keeps the key short. */
export function getRecordingBoundsKey(shard: number, member: string): Buffer {
  return traceMaps.boundsKey(shard, member);
}

/** Resolve the project's idle interval consistently for both trace writers. */
export async function resolveTraceIdleMs(projectId: string): Promise<number> {
  let traceIdleMs: number | null = null;
  try {
    ({ traceIdleMs } = await getTracingReadinessSettings(projectId));
  } catch (error) {
    recordIncrement("langfuse.trace_dispatch.idle_time_read_failures", 1);
    logger.warn("Failed to read trace idle time, using the default", {
      projectId,
      error,
    });
  }
  if (traceIdleMs === null) return traceDispatchConfig.defaultIdleMs;
  // Limit configured project idle time to the pending window minus one dispatch interval.
  const cap =
    traceDispatchConfig.pendingTtlMs - traceDispatchConfig.dispatchIntervalMs;
  return cap > 0 ? Math.min(traceIdleMs, cap) : traceIdleMs;
}

// Seeds already ingested traces. Unlike recording, bytes come from the stored
// trace, so the larger value wins, and a later due time is kept.
// KEYS: pending, due, then one bounds key per member.
// ARGV: bounds TTL, pending TTL, rules JSON, then per member: member, min start, max start, revision, bytes, due offset.
const SEED_SCRIPT = `
  local pendingKey, dueKey = KEYS[1], KEYS[2]
  local clock = redis.call('TIME')
  local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
  local boundsTtl = tonumber(ARGV[1])
  local pendingTtl = tonumber(ARGV[2])
  local seededRules = cjson.decode(ARGV[3])
  local latestDue = 0
  for key = 3, #KEYS do
    local i = 4 + (key - 3) * 6
    local member = ARGV[i]
    local due = now + tonumber(ARGV[i + 5])
    latestDue = math.max(latestDue, due)
    local minStart = tonumber(ARGV[i + 1])
    local maxStart = tonumber(ARGV[i + 2])
    local serializedEventBytes = tonumber(ARGV[i + 4])
    local previousBounds = redis.call('GET', KEYS[key])
    if previousBounds then
      local bounds = cmsgpack.unpack(previousBounds)
      minStart = math.min(minStart, bounds[1])
      maxStart = math.max(maxStart, bounds[2])
      serializedEventBytes = math.max(serializedEventBytes, bounds[3])
    end
    redis.call('SET', KEYS[key], cmsgpack.pack({
      minStart, maxStart, serializedEventBytes
    }), 'PX', boundsTtl)

    -- Keep live selections unless they are expired or incomplete, as recording does.
    local previousPending = redis.call('HGET', pendingKey, member)
    local pending = previousPending and cjson.decode(previousPending)
    local priorDue = tonumber(redis.call('ZSCORE', dueKey, member))
    if pending and (not previousBounds or not priorDue or priorDue + pendingTtl <= now) then
      pending = nil
    end
    local rules = {}
    local seen = {}
    for _, id in ipairs(pending and pending.rules or {}) do
      if not seen[id] then table.insert(rules, id); seen[id] = true end
    end
    for _, id in ipairs(seededRules) do
      if not seen[id] then table.insert(rules, id); seen[id] = true end
    end
    redis.call('HSET', pendingKey, member, cjson.encode({
      revision = ARGV[i + 3], rules = rules,
      failed_cnt = pending and pending.failed_cnt or 0
    }))
    redis.call('ZADD', dueKey, 'GT', due, member)
  end
  for _, key in ipairs({ pendingKey, dueKey }) do
    if redis.call('PEXPIRETIME', key) < latestDue + pendingTtl then
      redis.call('PEXPIREAT', key, string.format('%.0f', latestDue + pendingTtl))
    end
  end
`;

/** Activity from an accepted direct event write. */
export type TraceSpanActivity = {
  traceId: string;
  spanStartTimeISO: string;
  /** Already filtered and sampled; [] still records activity. */
  ruleIds: readonly string[];
  /** Estimated bytes for dispatch after the writer accepts the post-overflow row. */
  serializedEventBytes: number;
};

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
  recordIncrement("langfuse.trace_dispatch.event_updates", events, { stage });
  recordIncrement("langfuse.trace_dispatch.serialized_event_bytes", bytes, {
    stage,
  });
}

/** Merge batch activity into Redis bounds, pending, and due; no resampling. */
export async function recordTraceActivity(
  projectId: string,
  activity: readonly TraceSpanActivity[],
): Promise<void> {
  // Aggregate this batch locally; Lua merges it with other batches and workers.
  const updatesByTrace = new Map<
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
    const previous = updatesByTrace.get(span.traceId);
    if (previous) {
      previous.minStart = Math.min(previous.minStart, start);
      previous.maxStart = Math.max(previous.maxStart, start);
      previous.eventUpdateCount++;
      previous.serializedEventBytes += span.serializedEventBytes;
      for (const ruleId of span.ruleIds) previous.rules.add(ruleId);
    } else {
      updatesByTrace.set(span.traceId, {
        minStart: start,
        maxStart: start,
        eventUpdateCount: 1,
        serializedEventBytes: span.serializedEventBytes,
        rules: new Set(span.ruleIds),
      });
    }
  }
  if (updatesByTrace.size === 0) return;
  recordTrackingVolume("admitted", updatesByTrace.values());
  if (!redis) throw new Error("Trace rule recording requires Redis");

  const idleMs = await resolveTraceIdleMs(projectId);
  if (!Number.isSafeInteger(idleMs) || idleMs <= 0)
    throw new Error("Trace idle time must be a positive integer");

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
  for (const [traceId, update] of updatesByTrace) {
    const member = JSON.stringify([projectId, traceId]);
    const shard = getTraceDispatchShard(member);
    const entries = shards.get(shard) ?? [];
    entries.push({ member, ...update });
    shards.set(shard, entries);
  }

  for (const [shard, entries] of shards) {
    const { pending, due } = getRecordingKeys(shard);
    for (let offset = 0; offset < entries.length; offset += REDIS_BATCH_SIZE) {
      const chunk = entries.slice(offset, offset + REDIS_BATCH_SIZE);
      const keys = [
        pending,
        due,
        ...chunk.map(({ member }) => getRecordingBoundsKey(shard, member)),
      ];
      const args = [
        idleMs,
        traceDispatchConfig.boundsTtlMs,
        traceDispatchConfig.pendingTtlMs,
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
      const expired = Number(await evalScript(RECORD_SCRIPT, keys, args));
      // Count each acknowledged chunk, even if a later chunk fails.
      recordTrackingVolume("recorded", chunk);
      recordIncrement("langfuse.trace_dispatch.tracked_traces", chunk.length);
      recordIncrement("langfuse.trace_dispatch.expired_traces", expired, {
        source: "ingestion",
      });
    }
  }
}

/**
 * Queues already ingested traces for rules, due evenly over [dueInMs, dueInMs + spreadMs)
 * from now, so their LLM calls do not all start at once; later live activity wins.
 */
export async function seedTraceDispatch(
  projectId: string,
  traces: readonly {
    traceId: string;
    minStart: number;
    maxStart: number;
    serializedEventBytes: number;
  }[],
  ruleIds: readonly string[],
  dueInMs: number,
  spreadMs = 0,
): Promise<void> {
  if (traces.length === 0) return;
  if (!redis) throw new Error("Trace rule recording requires Redis");
  const shards = new Map<
    number,
    ((typeof traces)[number] & { member: string; dueOffset: number })[]
  >();
  traces.forEach((trace, index) => {
    const member = JSON.stringify([projectId, trace.traceId]);
    const shard = getTraceDispatchShard(member);
    const dueOffset = dueInMs + Math.floor((index * spreadMs) / traces.length);
    shards.set(shard, [
      ...(shards.get(shard) ?? []),
      { ...trace, member, dueOffset },
    ]);
  });
  for (const [shard, entries] of shards) {
    const { pending, due } = getRecordingKeys(shard);
    for (let offset = 0; offset < entries.length; offset += REDIS_BATCH_SIZE) {
      const chunk = entries.slice(offset, offset + REDIS_BATCH_SIZE);
      await evalScript(
        SEED_SCRIPT,
        [
          pending,
          due,
          ...chunk.map(({ member }) => getRecordingBoundsKey(shard, member)),
        ],
        [
          traceDispatchConfig.boundsTtlMs,
          traceDispatchConfig.pendingTtlMs,
          JSON.stringify(ruleIds),
          ...chunk.flatMap((trace) => [
            trace.member,
            trace.minStart,
            trace.maxStart,
            randomUUID(),
            trace.serializedEventBytes,
            trace.dueOffset,
          ]),
        ],
      );
    }
  }
}
