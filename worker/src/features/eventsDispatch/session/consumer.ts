import type { z } from "zod";
import {
  assembleSessionTranscript,
  createTranscriptStorage,
  getEventsDispatchSessionEventStream,
  getEventsDispatchSessionSizes,
  instrumentAsync,
  isInternalEvalEnvironment,
  isSessionEvalsProjectEnabled,
  logger,
  MAX_OBSERVATIONS_PER_SESSION,
  recordDistribution,
  recordIncrement,
  traceException,
  type EventsDispatchEventRow,
  type EventsDispatchSessionEventSchema,
  type EventsDispatchSessionSize,
} from "@langfuse/shared/src/server";
import { toTraceEventObservation } from "../trace/events";
import { sessionDispatchConfig } from "./config";
import {
  enqueueSessionTranscriptEvals,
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
      reason:
        | "not_enabled"
        | "no_rules"
        | "no_messages"
        | "internal_environment";
    }
  | {
      outcome: "too_large";
      reason: "too_large" | "too_many_observations" | "transcript_characters";
    }
  | {
      outcome: "failed";
      reason: "rules" | "read" | "assembly" | "input_storage" | "enqueue";
    };
type ReadableSession = {
  session: DispatchSession;
  assignments: SessionTranscriptEvalAssignment[];
};
type ReadMode = "batch" | "fallback";

// The client socket timeout sits above the server limit so ClickHouse reports the cause.
const SIZE_TIMEOUT_S = 30;
const READ_TIMEOUT_MS = 60_000;
// No per-session fallback read starts later than this after the job started.
const READ_BUDGET_MS = 3 * 60_000;

const inputStorage = createTranscriptStorage();

const sessionKey = (projectId: string, sessionId: string) =>
  JSON.stringify([projectId, sessionId]);

function settle(session: DispatchSession, result: SessionOutcome) {
  if (result.outcome === "too_large" || result.outcome === "failed")
    logger.warn("Events dispatch did not evaluate session", {
      projectId: session.projectId,
      sessionId: session.sessionId,
      revision: session.revision,
      ...result,
    });
  return result;
}

/** Keeps sessions of enabled projects with an active recorded rule; the rest end here, before ClickHouse. */
async function selectSessions(sessions: DispatchSession[]) {
  const readable: ReadableSession[] = [];
  const outcomes: SessionOutcome[] = [];
  const byProject = new Map<string, DispatchSession[]>();
  for (const session of sessions)
    byProject.set(session.projectId, [
      ...(byProject.get(session.projectId) ?? []),
      session,
    ]);
  for (const [projectId, projectSessions] of byProject) {
    if (!isSessionEvalsProjectEnabled(projectId)) {
      outcomes.push(
        ...projectSessions.map((): SessionOutcome => ({
          outcome: "skipped",
          reason: "not_enabled",
        })),
      );
      continue;
    }
    const ruleIds = [
      ...new Set(projectSessions.flatMap((session) => session.ruleIds ?? [])),
    ];
    let assignments: SessionTranscriptEvalAssignment[] = [];
    if (ruleIds.length > 0) {
      try {
        assignments = await loadSessionEvalAssignments(projectId, ruleIds);
      } catch (error) {
        logger.warn("Events dispatch could not load session rules", {
          projectId,
          error: error instanceof Error ? error.message : String(error),
        });
        outcomes.push(
          ...projectSessions.map((): SessionOutcome => ({
            outcome: "failed",
            reason: "rules",
          })),
        );
        continue;
      }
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
        return settle(session, result);
      };
      // Rows written after the size check can pass the cap.
      if (rows.length > MAX_OBSERVATIONS_PER_SESSION)
        return finish({
          outcome: "too_large",
          reason: "too_many_observations",
        });

      // Assembly is synchronous; yielding first lets the ClickHouse socket drain between sessions.
      await new Promise((resolve) => setImmediate(resolve));
      let assembled;
      try {
        assembled = assembleSessionTranscript(
          { sessionId, timestamp: new Date(session.minStart) },
          rows.map(toTraceEventObservation),
        );
      } catch (error) {
        traceException(error, span);
        return finish({ outcome: "failed", reason: "assembly" });
      }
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

      const reference = { projectId, sessionId, revision };
      let stored;
      try {
        stored = await inputStorage.put(reference, {
          transcript,
          executionIssues: [],
          traceContext,
        });
      } catch (error) {
        traceException(error, span);
        return finish({ outcome: "failed", reason: "input_storage" });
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

      try {
        await enqueueSessionTranscriptEvals(reference, assignments, stored.key);
      } catch (error) {
        traceException(error, span);
        return finish({ outcome: "failed", reason: "enqueue" });
      }
      return finish({ outcome: "enqueued" });
    },
  );
}

function recordRead(
  query: "size" | "payload",
  mode: ReadMode,
  startedAt: number,
  error?: unknown,
) {
  recordDistribution(
    "langfuse.session_dispatch.read_duration_ms",
    performance.now() - startedAt,
    { query, mode },
  );
  if (error === undefined) return;
  recordIncrement("langfuse.session_dispatch.read_failures", 1, {
    query,
    mode,
  });
  logger.warn("Events dispatch session read failed", {
    query,
    mode,
    error: error instanceof Error ? error.message : String(error),
  });
}

/**
 * Streams one payload read and dispatches each session as soon as its rows
 * end. Returns the sessions a failed read did not reach.
 */
async function streamSessions(
  read: Array<{ entry: ReadableSession; size: EventsDispatchSessionSize }>,
  mode: ReadMode,
  outcomes: SessionOutcome[],
): Promise<ReadableSession[]> {
  const entries = new Map(
    read.map(({ entry }) => [
      sessionKey(entry.session.projectId, entry.session.sessionId),
      entry,
    ]),
  );
  const started = new Set<string>();
  const tasks: Promise<void>[] = [];
  const start = (key: string, rows: EventsDispatchEventRow[]) => {
    started.add(key);
    tasks.push(
      dispatchSession(entries.get(key)!, rows).then((result) => {
        outcomes.push(result);
      }),
    );
  };
  const startedAt = performance.now();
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
  } catch (error) {
    recordRead("payload", mode, startedAt, error);
    await Promise.all(tasks);
    return [...entries].flatMap(([key, entry]) =>
      started.has(key) ? [] : [entry],
    );
  }
  recordRead("payload", mode, startedAt);
  await Promise.all(tasks);
  // Sized sessions whose rows were gone by the payload read.
  for (const key of entries.keys())
    if (!started.has(key))
      outcomes.push({ outcome: "skipped", reason: "no_messages" });
  return [];
}

/**
 * Sizes the sessions in one events_core query, then reads those within the
 * caps from events_full, in one read unless their exact bytes exceed the
 * per-read cap. Returns the sessions a failed query left unread.
 */
async function readSessions(
  entries: ReadableSession[],
  mode: ReadMode,
  outcomes: SessionOutcome[],
): Promise<ReadableSession[]> {
  let sizes;
  const startedAt = performance.now();
  try {
    sizes = await getEventsDispatchSessionSizes(
      entries.map(({ session }) => session),
      { maxExecutionTimeS: SIZE_TIMEOUT_S },
    );
  } catch (error) {
    recordRead("size", mode, startedAt, error);
    return entries;
  }
  recordRead("size", mode, startedAt);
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
      outcomes.push(
        settle(session, {
          outcome: "too_large",
          reason: "too_many_observations",
        }),
      );
      continue;
    }
    if (size.eventBytes > sessionDispatchConfig.maxSessionBytes) {
      outcomes.push(
        settle(session, { outcome: "too_large", reason: "too_large" }),
      );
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
  const unread: ReadableSession[] = [];
  for (const read of reads)
    unread.push(...(await streamSessions(read, mode, outcomes)));
  return unread;
}

/**
 * Stores each ready session's transcript and enqueues one session-transcript
 * eval job per active session rule it recorded. All sessions share one size
 * query and, within the per-read byte cap, one payload read; sessions a failed
 * query left unread are read one at a time within the job's read budget.
 * Per-session failures are outcomes, not job failures: a retry would read
 * every session again.
 */
export async function processSessionDispatchJob(
  event: z.infer<typeof EventsDispatchSessionEventSchema>,
): Promise<Record<string, number>> {
  const deadline = performance.now() + READ_BUDGET_MS;
  const { readable, outcomes } = await selectSessions(event.payload.sessions);
  const unread =
    readable.length > 0 ? await readSessions(readable, "batch", outcomes) : [];
  for (const entry of unread) {
    const read =
      performance.now() < deadline &&
      (await readSessions([entry], "fallback", outcomes)).length === 0;
    if (!read)
      outcomes.push(
        settle(entry.session, { outcome: "failed", reason: "read" }),
      );
  }
  const totals: Record<string, number> = {};
  for (const result of outcomes) {
    recordIncrement("langfuse.events_dispatch.session_outcomes", 1, result);
    totals[result.outcome] = (totals[result.outcome] ?? 0) + 1;
  }
  return totals;
}
