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
import { sessionDispatchConfig } from "./config";

const sessionMaps = new DispatchMaps("session-dispatch", sessionDispatchConfig);

export type SessionSpanActivity = {
  sessionId: string;
  spanStartTimeISO: string;
  /** Already filtered and sampled; [] still records activity. */
  ruleIds: readonly string[];
  /** Estimated bytes for dispatch after the writer accepts the post-overflow row. */
  serializedEventBytes: number;
};

export function getSessionDispatchShard(member: string): number {
  return sessionMaps.shard(member);
}

/** @internal */
export function getSessionRecordingTag(shard: number): string {
  return sessionMaps.tag(shard);
}

export function getSessionRecordingKeys(shard: number) {
  return sessionMaps.keys(shard);
}

/** One string key per session with a native TTL; the raw 16-byte session hash keeps the key short. */
export function getSessionRecordingBoundsKey(
  shard: number,
  member: string,
): Buffer {
  return sessionMaps.boundsKey(shard, member);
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
      const expired = Number(await evalScript(RECORD_SCRIPT, keys, args));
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
