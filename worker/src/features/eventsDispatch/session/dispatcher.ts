import type { z } from "zod";
import {
  EventsDispatchSessionSchema,
  logger,
  QueueJobs,
  recordDistribution,
  recordIncrement,
} from "@langfuse/shared/src/server";
import {
  type DispatchPlanner,
  type DispatchQueue,
  EventsDispatcher,
  type ExclusionReason,
} from "../dispatcher";
import { toLimit } from "../trace/batchSelection";
import { isSessionDispatchEnabled, sessionDispatchConfig } from "./config";
import {
  isExperimentSession,
  SESSION_EXPERIMENT_JOB_PRIORITY,
} from "./experiment";
import { sessionMaps } from "./recording";

type DispatchedSession = z.infer<typeof EventsDispatchSessionSchema>;
type PendingSession = {
  member: string;
  due: number;
  estimates: { serializedEventBytes: number };
  session: DispatchedSession;
};

function batchFill(size: number): "singleton" | "full" | "partial" {
  if (size === 1) return "singleton";
  if (size === sessionDispatchConfig.maxBatchSize) return "full";
  return "partial";
}

/** Fills jobs in order up to the session and byte budgets; a session above half the byte budget goes alone. */
function packSessions(entries: readonly PendingSession[]): PendingSession[][] {
  const { maxBatchSize } = sessionDispatchConfig;
  const maxBatchBytes = toLimit(sessionDispatchConfig.maxBatchBytes);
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
export class SessionDispatcher extends EventsDispatcher<
  PendingSession,
  DispatchedSession
> {
  constructor() {
    super({
      name: "SessionDispatcher",
      metricName: "session_dispatcher",
      lockKey: "{session-dispatch}:dispatcher",
      maps: sessionMaps,
      messages: {
        drainTimeout:
          "Session dispatcher drain timed out after 5 seconds; continuing shutdown",
        missingRedis: "Session dispatch requires Redis",
      },
      metrics: {
        dispatcherItems: "langfuse.session_dispatch.dispatcher_sessions",
        spanAttributes: {
          fetched: "session_dispatch.fetched_sessions",
          hydrated: "session_dispatch.hydrated_sessions",
          enqueued: "session_dispatch.enqueued_sessions",
        },
        expired: "langfuse.session_dispatch.expired_sessions",
        snapshotSize: "langfuse.session_dispatch.snapshot_size",
        pending: "langfuse.session_dispatch.pending_sessions",
        ready: "langfuse.session_dispatch.ready_sessions",
        oldestDueAge: "langfuse.session_dispatch.oldest_due_age_ms",
        skipped: "langfuse.session_dispatch.skipped_sessions",
        excluded: "langfuse.session_dispatch.excluded_sessions",
        reactivated: "langfuse.session_dispatch.reactivated_sessions",
      },
    });
  }

  protected isEnabled(): boolean {
    return isSessionDispatchEnabled();
  }

  protected maxItemBytes(): number {
    return toLimit(sessionDispatchConfig.maxSessionBytes);
  }

  protected parseEntry({
    member,
    projectId,
    id: sessionId,
    due,
    state,
  }: {
    member: string;
    projectId: string;
    id: string;
    due: number;
    state: string;
  }): PendingSession {
    const session = EventsDispatchSessionSchema.parse({
      ...JSON.parse(state),
      projectId,
      sessionId,
    });
    return {
      member,
      due,
      estimates: { serializedEventBytes: session.serializedEventBytes },
      session,
    };
  }

  protected itemOf(entry: PendingSession): DispatchedSession {
    return entry.session;
  }

  protected createPlanner(
    enqueue: (batch: PendingSession[]) => Promise<void>,
  ): DispatchPlanner<PendingSession> {
    return {
      dispatchWindow: async (ready) => {
        for (const batch of packSessions(ready)) {
          if (this.stopping) return;
          await enqueue(batch);
        }
      },
    };
  }

  protected async enqueueJob(
    queue: DispatchQueue,
    id: string,
    sessions: DispatchedSession[],
    batch: PendingSession[],
  ): Promise<void> {
    await queue.add(
      QueueJobs.EventsDispatchSessionJob,
      {
        id,
        timestamp: new Date(),
        name: QueueJobs.EventsDispatchSessionJob,
        payload: { sessions },
      },
      {
        jobId: id,
        priority: sessions.every(isExperimentSession)
          ? SESSION_EXPERIMENT_JOB_PRIORITY
          : undefined,
      },
    );
    recordDistribution("langfuse.session_dispatch.batch_size", batch.length);
    recordIncrement("langfuse.session_dispatch.dispatched_batches", 1, {
      fill: batchFill(batch.length),
    });
    recordDistribution(
      "langfuse.session_dispatch.estimated_serialized_event_bytes",
      sessions.reduce((sum, session) => sum + session.serializedEventBytes, 0),
      { scope: "batch" },
    );
  }

  protected logExclusion(entry: PendingSession, reason: ExclusionReason): void {
    logger.warn("Session dispatch excluded session", {
      projectId: entry.session.projectId,
      reason,
      estimatedSerializedEventBytes: entry.session.serializedEventBytes,
      eventTimeEnvelopeMs: entry.session.maxStart - entry.session.minStart,
    });
  }
}
