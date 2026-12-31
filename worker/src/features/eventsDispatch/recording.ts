import { randomUUID } from "node:crypto";
import { recordIncrement, redis } from "@langfuse/shared/src/server";
import {
  type DispatchMaps,
  evalScript,
  RECORD_SCRIPT,
  REDIS_BATCH_SIZE,
} from "./readiness";

type SpanActivity = {
  spanStartTimeISO: string;
  ruleIds: readonly string[];
  serializedEventBytes: number;
};

/** One domain's recording setup, with the metric names and errors it reports. */
export type ActivityRecording<A extends SpanActivity> = {
  maps: DispatchMaps;
  idOf: (span: A) => string;
  resolveIdleMs: (projectId: string) => Promise<number>;
  metrics: {
    eventUpdates: string;
    serializedEventBytes: string;
    tracked: string;
    expired: string;
  };
  errors: { missingRedis: string; invalidIdleMs: string };
};

type ActivityUpdate = {
  minStart: number;
  maxStart: number;
  eventUpdateCount: number;
  serializedEventBytes: number;
  rules: Set<string>;
};

function recordTrackingVolume(
  metrics: ActivityRecording<SpanActivity>["metrics"],
  stage: "admitted" | "recorded",
  updates: Iterable<{ eventUpdateCount: number; serializedEventBytes: number }>,
): void {
  let events = 0;
  let bytes = 0;
  for (const update of updates) {
    events += update.eventUpdateCount;
    bytes += update.serializedEventBytes;
  }
  recordIncrement(metrics.eventUpdates, events, { stage });
  recordIncrement(metrics.serializedEventBytes, bytes, { stage });
}

/** Merge batch activity into Redis bounds, pending, and due; no resampling. */
export async function recordActivity<A extends SpanActivity>(
  { maps, idOf, resolveIdleMs, metrics, errors }: ActivityRecording<A>,
  projectId: string,
  activity: readonly A[],
): Promise<void> {
  // Aggregate this batch locally; Lua merges it with other batches and workers.
  const updatesById = new Map<string, ActivityUpdate>();
  for (const span of activity) {
    const start = Date.parse(span.spanStartTimeISO);
    if (!Number.isFinite(start)) continue;
    const id = idOf(span);
    const previous = updatesById.get(id);
    if (previous) {
      previous.minStart = Math.min(previous.minStart, start);
      previous.maxStart = Math.max(previous.maxStart, start);
      previous.eventUpdateCount++;
      previous.serializedEventBytes += span.serializedEventBytes;
      for (const ruleId of span.ruleIds) previous.rules.add(ruleId);
    } else {
      updatesById.set(id, {
        minStart: start,
        maxStart: start,
        eventUpdateCount: 1,
        serializedEventBytes: span.serializedEventBytes,
        rules: new Set(span.ruleIds),
      });
    }
  }
  if (updatesById.size === 0) return;
  recordTrackingVolume(metrics, "admitted", updatesById.values());
  if (!redis) throw new Error(errors.missingRedis);

  const idleMs = await resolveIdleMs(projectId);
  if (!Number.isSafeInteger(idleMs) || idleMs <= 0)
    throw new Error(errors.invalidIdleMs);

  const shards = new Map<number, ({ member: string } & ActivityUpdate)[]>();
  for (const [id, update] of updatesById) {
    const member = JSON.stringify([projectId, id]);
    const shard = maps.shard(member);
    const entries = shards.get(shard) ?? [];
    entries.push({ member, ...update });
    shards.set(shard, entries);
  }

  for (const [shard, entries] of shards) {
    const { pending, due } = maps.keys(shard);
    for (let offset = 0; offset < entries.length; offset += REDIS_BATCH_SIZE) {
      const chunk = entries.slice(offset, offset + REDIS_BATCH_SIZE);
      const keys = [
        pending,
        due,
        ...chunk.map(({ member }) => maps.boundsKey(shard, member)),
      ];
      const args = [
        idleMs,
        maps.config.boundsTtlMs,
        maps.config.pendingTtlMs,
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
      recordTrackingVolume(metrics, "recorded", chunk);
      recordIncrement(metrics.tracked, chunk.length);
      recordIncrement(metrics.expired, expired, { source: "ingestion" });
    }
  }
}
