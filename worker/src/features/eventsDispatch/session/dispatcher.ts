import { createHash } from "node:crypto";
import type { z } from "zod";
import {
  EventsDispatchQueue,
  EventsDispatchSessionSchema,
  getCurrentSpan,
  logger,
  QueueJobs,
  recordDistribution,
  recordGauge,
  recordIncrement,
  redis,
} from "@langfuse/shared/src/server";
import { PeriodicExclusiveRunner } from "../../../utils/PeriodicExclusiveRunner";
import { isSessionDispatchEnabled, sessionDispatchConfig } from "./config";
import {
  ACKNOWLEDGE_RECORDING_SCRIPT,
  evalScript,
  HYDRATE_RECORDING_SCRIPT,
} from "../readiness";
import {
  getSessionDispatchShard,
  getSessionRecordingBoundsKey,
  getSessionRecordingKeys,
} from "./recording";

const CHUNK_SIZE = 1_000;
// Per-shard/run candidate cap; excess stays due for the next run.
const DISPATCH_CANDIDATE_LIMIT = 10_000;
const REDIS_CHUNK_SIZE = 50;
// Older recorded starts (e.g. SDKs sending 0) widen the session read to a full-table scan.
const MAX_SESSION_START_AGE_MS = 365 * 24 * 60 * 60_000;

type PendingSession = {
  member: string;
  session: z.infer<typeof EventsDispatchSessionSchema>;
};
type ExclusionReason = "serialized_bytes" | "start_too_old";

function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

function getExclusionReason({
  session,
}: PendingSession): ExclusionReason | undefined {
  if (session.minStart < Date.now() - MAX_SESSION_START_AGE_MS)
    return "start_too_old";
  if (session.serializedEventBytes > sessionDispatchConfig.maxSessionBytes)
    return "serialized_bytes";
  return undefined;
}

function batchFill(size: number): "singleton" | "full" | "partial" {
  if (size === 1) return "singleton";
  if (size === sessionDispatchConfig.maxBatchSize) return "full";
  return "partial";
}

/** Fills jobs in order up to the session and byte budgets; a session above half the byte budget goes alone. */
function packSessions(entries: readonly PendingSession[]): PendingSession[][] {
  const { maxBatchSize, maxBatchBytes } = sessionDispatchConfig;
  const batches: PendingSession[][] = [];
  let batch: PendingSession[] = [];
  let batchBytes = 0;
  for (const entry of entries) {
    const bytes = entry.session.serializedEventBytes;
    if (bytes * 2 > maxBatchBytes) {
      batches.push([entry]);
      continue;
    }
    if (batch.length === maxBatchSize || batchBytes + bytes > maxBatchBytes) {
      batches.push(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(entry);
    batchBytes += bytes;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/** Enqueues idle sessions from the session maps as `events-dispatch-session-job`s on `events-dispatch-queue`. */
export class SessionDispatcher extends PeriodicExclusiveRunner {
  private stopping = false;
  private activeDispatch: Promise<void> | null = null;

  constructor() {
    super({
      name: "SessionDispatcher",
      metricName: "session_dispatcher",
      lockKey: "{session-dispatch}:dispatcher",
      lockTtlSeconds: 60,
      onUnavailable: "fail",
    });
  }

  protected get defaultIntervalMs(): number {
    return sessionDispatchConfig.dispatchIntervalMs;
  }

  public override stop(): void {
    this.stopping = true;
    super.stop();
  }

  public async drain(): Promise<void> {
    this.stop();
    if (!this.activeDispatch) return;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.activeDispatch,
        new Promise<void>((resolve) => {
          timeout = setTimeout(() => {
            logger.warn(
              "Session dispatcher drain timed out after 5 seconds; continuing shutdown",
            );
            resolve();
          }, 5_000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  protected async execute(): Promise<number | void> {
    if (!isSessionDispatchEnabled() || this.stopping || this.activeDispatch)
      return;
    const startedAt = Date.now();
    const dispatch = this.withLock(async () => {
      const counts = { fetched: 0, hydrated: 0, enqueued: 0 };
      try {
        await this.dispatchDue(counts);
      } finally {
        for (const [stage, count] of Object.entries(counts)) {
          recordDistribution(
            "langfuse.session_dispatch.dispatcher_sessions",
            count,
            { stage },
          );
          getCurrentSpan()?.setAttribute(
            `session_dispatch.${stage}_sessions`,
            count,
          );
        }
      }
    }).then(() => {});
    this.activeDispatch = dispatch;
    try {
      await dispatch;
    } finally {
      this.activeDispatch = null;
    }
    // PeriodicRunner waits this delay after completion; keep the start cadence.
    return Math.max(0, this.defaultIntervalMs - (Date.now() - startedAt));
  }

  private async dispatchDue(counts: {
    fetched: number;
    hydrated: number;
    enqueued: number;
  }): Promise<void> {
    if (!redis) throw new Error("Session dispatch requires Redis");
    const queue = EventsDispatchQueue.getInstance();
    if (!queue) throw new Error("Events dispatch queue is unavailable");
    const { pendingTtlMs, shardCount } = sessionDispatchConfig;
    const totals = { pending: 0, ready: 0, oldestAge: 0 };
    const candidates: {
      member: string;
      projectId: string;
      shard: number;
      cutoff: number;
      due: number;
    }[] = [];
    for (let shard = 0; shard < shardCount; shard++) {
      if (this.stopping) return;
      await this.extendLockOnProgress();
      const { due } = getSessionRecordingKeys(shard);
      // Due scores come from Redis time, so the cutoff does too.
      const [seconds, micros] = await redis.time();
      const now = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000);
      const from = `(${now - pendingTtlMs}`;
      const [pending, ready, dueMembers] = await Promise.all([
        redis.zcount(due, from, "+inf"),
        redis.zcount(due, from, now),
        redis.zrange(
          due,
          from,
          now,
          "BYSCORE",
          "LIMIT",
          0,
          DISPATCH_CANDIDATE_LIMIT,
          "WITHSCORES",
        ),
      ]);
      totals.pending += pending;
      totals.ready += ready;
      if (dueMembers.length > 0)
        totals.oldestAge = Math.max(
          totals.oldestAge,
          now - Number(dueMembers[1]),
        );
      counts.fetched += dueMembers.length / 2;
      for (let index = 0; index < dueMembers.length; index += 2) {
        const member = dueMembers[index];
        candidates.push({
          member,
          projectId: (JSON.parse(member) as [string, string])[0],
          shard,
          cutoff: now,
          due: Number(dueMembers[index + 1]),
        });
      }
    }
    // The lease moves between workers, so report totals rather than per-shard series.
    recordGauge("langfuse.session_dispatch.pending_sessions", totals.pending);
    recordGauge("langfuse.session_dispatch.ready_sessions", totals.ready);
    recordGauge(
      "langfuse.session_dispatch.oldest_due_age_ms",
      totals.oldestAge,
    );
    if (this.stopping) return;

    // Keep each project's due sessions together across shards so they share jobs.
    candidates.sort(
      (a, b) =>
        compareStrings(a.projectId, b.projectId) ||
        a.due - b.due ||
        compareStrings(a.member, b.member),
    );

    const acknowledge = async (
      batch: readonly PendingSession[],
    ): Promise<boolean[]> => {
      const removed = Array<boolean>(batch.length).fill(false);
      const groups = new Map<
        number,
        { entry: PendingSession; index: number }[]
      >();
      batch.forEach((entry, index) => {
        const shard = getSessionDispatchShard(entry.member);
        const group = groups.get(shard) ?? [];
        group.push({ entry, index });
        groups.set(shard, group);
      });
      for (const [shard, group] of groups) {
        const { due, pending } = getSessionRecordingKeys(shard);
        for (
          let offset = 0;
          offset < group.length;
          offset += REDIS_CHUNK_SIZE
        ) {
          const chunk = group.slice(offset, offset + REDIS_CHUNK_SIZE);
          const flags = (await evalScript(
            ACKNOWLEDGE_RECORDING_SCRIPT,
            [due, pending],
            chunk.flatMap(({ entry: { member, session } }) => [
              member,
              session.revision,
            ]),
          )) as number[];
          chunk.forEach(({ index }, position) => {
            removed[index] = Number(flags[position]) === 1;
          });
        }
      }
      return removed;
    };

    const enqueued: PendingSession[] = [];
    const flushEnqueued = async () => {
      if (enqueued.length === 0) return;
      const removed = await acknowledge(enqueued.splice(0));
      recordIncrement(
        "langfuse.session_dispatch.reactivated_sessions",
        removed.filter((wasRemoved) => !wasRemoved).length,
      );
    };

    // Excluded sessions leave Redis like dispatched ones. A session whose
    // revision changed before acknowledgement stays pending for a later run.
    const exclude = async (
      excluded: readonly { entry: PendingSession; reason: ExclusionReason }[],
    ) => {
      if (excluded.length === 0) return;
      await this.extendLockOnProgress(true);
      if (this.stopping) return;
      const removed = await acknowledge(excluded.map(({ entry }) => entry));
      for (const [index, { entry, reason }] of excluded.entries()) {
        if (!removed[index]) continue;
        recordIncrement("langfuse.session_dispatch.excluded_sessions", 1, {
          reason,
        });
        logger.warn("Session dispatch excluded session", {
          projectId: entry.session.projectId,
          reason,
          estimatedSerializedEventBytes: entry.session.serializedEventBytes,
          eventTimeEnvelopeMs: entry.session.maxStart - entry.session.minStart,
        });
      }
    };

    const enqueue = async (batch: PendingSession[]) => {
      await this.extendLockOnProgress(true);
      if (this.stopping) return;
      const sessions = batch.map(({ session }) => session);
      const id = createHash("sha256")
        .update(JSON.stringify(sessions))
        .digest("hex");
      // Stable IDs reduce duplicate delivery if enqueue succeeds but ACK fails.
      await queue.add(
        QueueJobs.EventsDispatchSessionJob,
        {
          id,
          timestamp: new Date(),
          name: QueueJobs.EventsDispatchSessionJob,
          payload: { sessions },
        },
        { jobId: id },
      );
      enqueued.push(...batch);
      counts.enqueued += batch.length;
      recordDistribution("langfuse.session_dispatch.batch_size", batch.length);
      recordIncrement("langfuse.session_dispatch.dispatched_batches", 1, {
        fill: batchFill(batch.length),
      });
      recordDistribution(
        "langfuse.session_dispatch.estimated_serialized_event_bytes",
        sessions.reduce(
          (sum, session) => sum + session.serializedEventBytes,
          0,
        ),
        { scope: "batch" },
      );
    };

    for (
      let offset = 0;
      offset < candidates.length && !this.stopping;
      offset += CHUNK_SIZE
    ) {
      await this.extendLockOnProgress();
      const window = candidates.slice(offset, offset + CHUNK_SIZE);
      const byShard = new Map<number, typeof window>();
      for (const candidate of window) {
        const group = byShard.get(candidate.shard) ?? [];
        group.push(candidate);
        byShard.set(candidate.shard, group);
      }
      const hydratedByMember = new Map<string, string>();
      for (const [shard, group] of byShard) {
        const { due, pending } = getSessionRecordingKeys(shard);
        for (let start = 0; start < group.length; start += REDIS_CHUNK_SIZE) {
          await this.extendLockOnProgress();
          const chunk = group.slice(start, start + REDIS_CHUNK_SIZE);
          const part = (await evalScript(
            HYDRATE_RECORDING_SCRIPT,
            [
              due,
              pending,
              ...chunk.map(({ member }) =>
                getSessionRecordingBoundsKey(shard, member),
              ),
            ],
            [
              group[0].cutoff,
              pendingTtlMs,
              ...chunk.map(({ member }) => member),
            ],
          )) as string[];
          counts.hydrated += part.length / 3;
          for (let index = 0; index < part.length; index += 3) {
            hydratedByMember.set(part[index], part[index + 1]);
          }
        }
      }
      recordIncrement(
        "langfuse.session_dispatch.skipped_sessions",
        window.length - hydratedByMember.size,
      );

      const ready: PendingSession[] = [];
      const excluded: { entry: PendingSession; reason: ExclusionReason }[] = [];
      for (const { member } of window) {
        const hydrated = hydratedByMember.get(member);
        if (!hydrated) continue;
        const [projectId, sessionId] = JSON.parse(member) as [string, string];
        const entry: PendingSession = {
          member,
          session: EventsDispatchSessionSchema.parse({
            ...JSON.parse(hydrated),
            projectId,
            sessionId,
          }),
        };
        const reason = getExclusionReason(entry);
        if (reason) excluded.push({ entry, reason });
        else ready.push(entry);
      }
      await exclude(excluded);
      if (this.stopping) return;

      try {
        for (const batch of packSessions(ready)) {
          if (this.stopping) return;
          await enqueue(batch);
        }
      } finally {
        await flushEnqueued();
      }
    }
  }
}
