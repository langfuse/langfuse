import { randomUUID } from "node:crypto";
import type { z } from "zod";
import {
  assembleSessionTranscript,
  createTranscriptStorage,
  getEventsDispatchSessionEventStream,
  getEventsDispatchSessionSizes,
  instrumentAsync,
  isInternalEvalEnvironment,
  logger,
  MAX_OBSERVATIONS_PER_SESSION,
  recordDistribution,
  recordIncrement,
  traceException,
  type EventsDispatchEventRow,
  type EventsDispatchSessionEventSchema,
  type EventsDispatchSessionSize,
} from "@langfuse/shared/src/server";
import {
  evalScript,
  REDIS_BATCH_SIZE,
  RESTORE_RECORDING_SCRIPT,
} from "../readiness";
import { toTraceEventObservation } from "../trace/events";
import { sessionDispatchConfig } from "./config";
import { sessionMaps } from "./recording";
import {
  enqueueSessionTranscriptEval,
  loadSessionEvalAssignments,
  type SessionTranscriptEvalAssignment,
} from "./transcriptEval";

type DispatchSession = z.infer<
  typeof EventsDispatchSessionEventSchema
>["payload"]["sessions"][number];
type SessionOutcome =
  | { outcome: "enqueued" }
  | {
      outcome: "skipped";
      reason: "no_rules" | "no_messages" | "internal_environment";
    }
  | {
      outcome: "too_large";
      reason: "too_large" | "too_many_observations" | "transcript_characters";
    }
  | {
      outcome: "failed";
      reason: "rules" | "input_storage" | "enqueue";
      session: DispatchSession;
      retryRuleIds: string[];
    };
type ReadableSession = {
  session: DispatchSession;
  assignments: SessionTranscriptEvalAssignment[];
};

// Backoff before the first, second and third retry; a fourth failure drops the session.
const RETRY_BACKOFF_MS = [5, 15, 45].map((minutes) => minutes * 60_000);
// The client socket timeout sits above the server limit so ClickHouse reports the cause.
const SIZE_TIMEOUT_S = 30;
const READ_TIMEOUT_MS = 60_000;

const inputStorage = createTranscriptStorage();

const sessionKey = (projectId: string, sessionId: string) =>
  JSON.stringify([projectId, sessionId]);

/** Keeps sessions with an active recorded rule; the rest end here, before ClickHouse. */
async function selectSessions(sessions: DispatchSession[]) {
  const readable: ReadableSession[] = [];
  const outcomes: SessionOutcome[] = [];
  const byProject = new Map<string, DispatchSession[]>();
  for (const session of sessions) {
    if ((session.ruleIds ?? []).length === 0) {
      outcomes.push({ outcome: "skipped", reason: "no_rules" });
      continue;
    }
    byProject.set(session.projectId, [
      ...(byProject.get(session.projectId) ?? []),
      session,
    ]);
  }
  for (const [projectId, projectSessions] of byProject) {
    const ruleIds = [
      ...new Set(projectSessions.flatMap((session) => session.ruleIds ?? [])),
    ];
    let assignments: SessionTranscriptEvalAssignment[];
    try {
      assignments = await loadSessionEvalAssignments(projectId, ruleIds);
    } catch (error) {
      logger.warn("Events dispatch could not load session rules", {
        projectId,
        error: error instanceof Error ? error.message : String(error),
      });
      outcomes.push(
        ...projectSessions.map((session): SessionOutcome => ({
          outcome: "failed",
          reason: "rules",
          session,
          retryRuleIds: session.ruleIds ?? [],
        })),
      );
      continue;
    }
    for (const session of projectSessions) {
      const ruleIds = session.ruleIds ?? [];
      const selected = assignments.filter(({ evaluationRule }) =>
        ruleIds.includes(evaluationRule.id),
      );
      if (selected.length === 0)
        outcomes.push({ outcome: "skipped", reason: "no_rules" });
      else readable.push({ session, assignments: selected });
    }
  }
  return { readable, outcomes };
}

/**
 * Assembles one session's transcript, stores it and enqueues one eval job per
 * assignment. Failures end in the outcome; this never throws.
 */
function dispatchSession(
  { session, assignments }: ReadableSession,
  rows: EventsDispatchEventRow[],
): Promise<SessionOutcome> {
  const { projectId, sessionId, revision } = session;
  const allRuleIds = [
    ...new Set(assignments.map(({ evaluationRule }) => evaluationRule.id)),
  ];
  return instrumentAsync(
    { name: "events-dispatch-session" },
    async (span): Promise<SessionOutcome> => {
      span.setAttributes({
        "langfuse.project.id": projectId,
        "langfuse.session.id": sessionId,
        "langfuse.events_dispatch.revision": revision,
        "langfuse.events_dispatch.failed_count": session.failedCount,
        "langfuse.events_dispatch.estimated_bytes":
          session.serializedEventBytes,
        "langfuse.events_dispatch.observation_count": rows.length,
      });
      const finish = (result: SessionOutcome) => {
        span.setAttribute("langfuse.events_dispatch.outcome", result.outcome);
        if ("reason" in result)
          span.setAttribute("langfuse.events_dispatch.reason", result.reason);
        return result;
      };

      // Assembly is synchronous; yielding first lets the ClickHouse socket drain between sessions.
      await new Promise((resolve) => setImmediate(resolve));
      const reference = { projectId, sessionId, revision };
      let stored;
      try {
        const assembled = assembleSessionTranscript(
          { sessionId, timestamp: new Date(session.minStart) },
          rows.map(toTraceEventObservation),
        );
        if (assembled.unavailableReason === "no_messages")
          return finish({ outcome: "skipped", reason: "no_messages" });
        if (assembled.unavailableReason !== null)
          return finish({
            outcome: "too_large",
            reason: assembled.unavailableReason,
          });
        const { transcript, traceContext } = assembled;
        if (isInternalEvalEnvironment(traceContext.environment))
          return finish({ outcome: "skipped", reason: "internal_environment" });
        stored = await inputStorage.put(reference, {
          transcript,
          executionIssues: [],
          traceContext,
        });
      } catch (error) {
        traceException(error, span);
        return finish({
          outcome: "failed",
          reason: "input_storage",
          session,
          retryRuleIds: allRuleIds,
        });
      }
      recordDistribution(
        "langfuse.session_dispatch.transcript_json_characters",
        stored.jsonLength,
      );
      if (stored.outcome === "too_large")
        return finish({
          outcome: "too_large",
          reason: "transcript_characters",
        });

      const failedRuleIds = new Set<string>();
      await Promise.all(
        assignments.map((assignment) =>
          enqueueSessionTranscriptEval(reference, assignment, stored.key).catch(
            (error) => {
              traceException(error, span);
              failedRuleIds.add(assignment.evaluationRule.id);
            },
          ),
        ),
      );
      // Only failed rules retry; the others already hold this revision's executions.
      if (failedRuleIds.size > 0)
        return finish({
          outcome: "failed",
          reason: "enqueue",
          session,
          retryRuleIds: [...failedRuleIds],
        });
      return finish({ outcome: "enqueued" });
    },
  );
}

function recordRead(
  query: "size" | "payload",
  startedAt: number,
  failed: boolean,
) {
  recordDistribution(
    "langfuse.session_dispatch.read_duration_ms",
    performance.now() - startedAt,
    { query },
  );
  if (failed)
    recordIncrement("langfuse.session_dispatch.read_failures", 1, { query });
}

/** Streams one payload read and dispatches each session as soon as its rows end. */
async function streamSessions(
  read: Array<{ entry: ReadableSession; size: EventsDispatchSessionSize }>,
  outcomes: SessionOutcome[],
): Promise<void> {
  const unstarted = new Map(
    read.map(({ entry }) => [
      sessionKey(entry.session.projectId, entry.session.sessionId),
      entry,
    ]),
  );
  const tasks: Promise<void>[] = [];
  const start = (key: string, rows: EventsDispatchEventRow[]) => {
    const entry = unstarted.get(key)!;
    unstarted.delete(key);
    tasks.push(
      dispatchSession(entry, rows).then((result) => {
        outcomes.push(result);
      }),
    );
  };
  const startedAt = performance.now();
  let failed = true;
  try {
    let current: EventsDispatchEventRow[] = [];
    let currentKey: string | undefined;
    for await (const row of getEventsDispatchSessionEventStream(
      read.map(({ size }) => size),
      {
        maxExecutionTimeS: READ_TIMEOUT_MS / 1000,
        requestTimeoutMs: READ_TIMEOUT_MS + 10_000,
        maxResultBytes: sessionDispatchConfig.maxBatchBytes,
      },
    )) {
      const key = sessionKey(row.project_id, row.session_id);
      if (currentKey !== undefined && key !== currentKey) {
        start(currentKey, current);
        current = [];
      }
      currentKey = key;
      current.push(row);
    }
    // Reaching EOF completes the last session; a failed stream must not dispatch it.
    if (currentKey !== undefined) start(currentKey, current);
    failed = false;
  } finally {
    recordRead("payload", startedAt, failed);
    // Started sessions finish even when the read fails; a job retry maps them to the same executions.
    await Promise.all(tasks);
  }
  // Sized sessions whose rows were gone by the payload read.
  outcomes.push(
    ...[...unstarted.values()].map((): SessionOutcome => ({
      outcome: "skipped",
      reason: "no_messages",
    })),
  );
}

/**
 * Sizes the sessions in one events_core query, then reads those within the
 * caps from events_full, in one read unless their exact bytes exceed the
 * per-read cap. A failed query throws.
 */
async function readSessions(
  entries: ReadableSession[],
  outcomes: SessionOutcome[],
): Promise<void> {
  const startedAt = performance.now();
  let sizes;
  try {
    sizes = await getEventsDispatchSessionSizes(
      entries.map(({ session }) => session),
      { maxExecutionTimeS: SIZE_TIMEOUT_S },
    );
  } catch (error) {
    recordRead("size", startedAt, true);
    throw error;
  }
  recordRead("size", startedAt, false);
  const sizeByKey = new Map(
    sizes.map((size) => [sessionKey(size.projectId, size.sessionId), size]),
  );
  const reads: Array<
    Array<{ entry: ReadableSession; size: EventsDispatchSessionSize }>
  > = [];
  let readBytes = 0;
  for (const entry of entries) {
    const { session } = entry;
    const size = sizeByKey.get(
      sessionKey(session.projectId, session.sessionId),
    );
    if (!size) {
      outcomes.push({ outcome: "skipped", reason: "no_messages" });
      continue;
    }
    if (size.observationCount > MAX_OBSERVATIONS_PER_SESSION) {
      outcomes.push({ outcome: "too_large", reason: "too_many_observations" });
      continue;
    }
    if (size.eventBytes > sessionDispatchConfig.maxSessionBytes) {
      outcomes.push({ outcome: "too_large", reason: "too_large" });
      continue;
    }
    const last = reads.at(-1);
    if (
      last &&
      readBytes + size.eventBytes <= sessionDispatchConfig.maxBatchBytes
    ) {
      last.push({ entry, size });
      readBytes += size.eventBytes;
    } else {
      reads.push([{ entry, size }]);
      readBytes = size.eventBytes;
    }
  }
  for (const read of reads) await streamSessions(read, outcomes);
}

/** Returns failed sessions to the pending map with backoff; drops them after the last retry. */
async function restoreFailedSessions(
  failed: { session: DispatchSession; ruleIds: string[] }[],
): Promise<void> {
  const results = { restored: 0, merged: 0, expired: 0, dropped: 0 };
  const shards = new Map<number, typeof failed>();
  for (const entry of failed) {
    const { projectId, sessionId, failedCount } = entry.session;
    if (failedCount >= RETRY_BACKOFF_MS.length) {
      results.dropped++;
      logger.warn("Events dispatch dropped session after retries", {
        projectId,
        sessionId,
        failedCount,
      });
      continue;
    }
    const shard = sessionMaps.shard(sessionKey(projectId, sessionId));
    shards.set(shard, [...(shards.get(shard) ?? []), entry]);
  }
  for (const [shard, entries] of shards) {
    const { pending, due } = sessionMaps.keys(shard);
    for (let offset = 0; offset < entries.length; offset += REDIS_BATCH_SIZE) {
      const chunk = entries.slice(offset, offset + REDIS_BATCH_SIZE);
      const members = chunk.map(({ session }) =>
        sessionKey(session.projectId, session.sessionId),
      );
      const codes = (await evalScript(
        RESTORE_RECORDING_SCRIPT,
        [
          pending,
          due,
          ...members.map((member) => sessionMaps.boundsKey(shard, member)),
        ],
        [
          sessionDispatchConfig.pendingTtlMs,
          ...chunk.flatMap(({ session, ruleIds }, index) => [
            members[index],
            session.revision,
            // A fresh revision stores the retry's transcript under a new key.
            randomUUID(),
            JSON.stringify(ruleIds),
            session.failedCount + 1,
            RETRY_BACKOFF_MS[session.failedCount],
          ]),
        ],
      )) as number[];
      for (const code of codes)
        results[(["expired", "restored", "merged"] as const)[Number(code)]]++;
    }
  }
  for (const [result, count] of Object.entries(results))
    if (count > 0)
      recordIncrement("langfuse.events_dispatch.restored_sessions", count, {
        result,
      });
}

/**
 * Stores each ready session's transcript and enqueues one session-transcript
 * eval job per active session rule it recorded. All sessions share one size
 * query and, within the per-read byte cap, one payload read. Per-session
 * failures return to Redis; a failed read throws so BullMQ retries the whole job.
 */
export async function processSessionDispatchJob(
  event: z.infer<typeof EventsDispatchSessionEventSchema>,
): Promise<Record<string, number>> {
  const { readable, outcomes } = await selectSessions(event.payload.sessions);
  if (readable.length > 0) await readSessions(readable, outcomes);
  const failed = outcomes.flatMap((result) =>
    result.outcome === "failed"
      ? [{ session: result.session, ruleIds: result.retryRuleIds }]
      : [],
  );
  if (failed.length > 0) await restoreFailedSessions(failed);
  const totals: Record<string, number> = {};
  for (const result of outcomes) {
    recordIncrement("langfuse.events_dispatch.session_outcomes", 1, {
      outcome: result.outcome,
      ...("reason" in result ? { reason: result.reason } : {}),
    });
    totals[result.outcome] = (totals[result.outcome] ?? 0) + 1;
  }
  return totals;
}
