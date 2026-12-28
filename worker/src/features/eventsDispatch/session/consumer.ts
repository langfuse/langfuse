import { randomUUID } from "node:crypto";
import type { z } from "zod";
import {
  assembleSessionTranscript,
  createTranscriptStorage,
  getEventsDispatchSessionEventStream,
  instrumentAsync,
  isInternalEvalEnvironment,
  logger,
  recordDistribution,
  recordIncrement,
  traceException,
  type EventsDispatchEventRow,
  type EventsDispatchSessionEventSchema,
} from "@langfuse/shared/src/server";
import {
  evalScript,
  REDIS_BATCH_SIZE,
  RESTORE_RECORDING_SCRIPT,
} from "../readiness";
import {
  toTraceEventObservation,
  traceEventPayloadBytes,
} from "../trace/events";
import { sessionDispatchConfig } from "./config";
import {
  getSessionExperimentSamplingRate,
  SESSION_EXPERIMENT_MARKER,
} from "./experiment";
import { sessionMaps } from "./recording";
import {
  enqueueSessionTranscriptEval,
  loadSessionEvalAssignments,
  type SessionTranscriptEvalAssignment,
} from "./transcriptEval";

type DispatchSession = z.infer<
  typeof EventsDispatchSessionEventSchema
>["payload"]["sessions"][number];
type SessionOverflow = "too_many_observations" | "too_many_bytes";
type SessionOutcome =
  | { outcome: "enqueued" }
  /** An experiment session, read and assembled but not stored. */
  | { outcome: "built" }
  | {
      outcome: "skipped";
      reason:
        | "no_rules"
        | "no_messages"
        | "internal_environment"
        | "experiment_off";
    }
  | {
      outcome: "too_large";
      reason: "too_large" | SessionOverflow | "transcript_characters";
    }
  | {
      outcome: "failed";
      reason: "rules" | "input_storage" | "enqueue";
      session: DispatchSession;
      retryRuleIds: string[];
    };
type ReadableSession = {
  session: DispatchSession;
  /** Empty for an experiment session. */
  assignments: SessionTranscriptEvalAssignment[];
};

// Backoff before the first, second and third retry; a fourth failure drops the session.
const RETRY_BACKOFF_MS = [5, 15, 45].map((minutes) => minutes * 60_000);
// The client socket timeout sits above the server limit so ClickHouse reports the cause.
const READ_TIMEOUT_MS = 60_000;

const inputStorage = createTranscriptStorage();

const sessionKey = (projectId: string, sessionId: string) =>
  JSON.stringify([projectId, sessionId]);

/** UTF-8 bytes of the columns a session transcript reads, tool columns included. */
function sessionRowBytes(row: EventsDispatchEventRow): number {
  let bytes = traceEventPayloadBytes(row);
  for (const [name, definition] of Object.entries(row.tool_definitions))
    bytes += Buffer.byteLength(name) + Buffer.byteLength(definition);
  for (const value of [...row.tool_calls, ...row.tool_call_names])
    bytes += Buffer.byteLength(value);
  return bytes;
}

/** The marker wins over rule IDs in the same session, so an experiment session never starts an eval. */
const isExperimentSession = (session: DispatchSession) =>
  (session.ruleIds ?? []).includes(SESSION_EXPERIMENT_MARKER);

/**
 * Keeps sessions with an active recorded rule and, while the experiment is on,
 * experiment sessions; the rest end here, before ClickHouse.
 */
async function selectSessions(sessions: DispatchSession[]) {
  const readable: ReadableSession[] = [];
  const outcomes: SessionOutcome[] = [];
  const byProject = new Map<string, DispatchSession[]>();
  for (const session of sessions) {
    if ((session.ruleIds ?? []).length === 0) {
      outcomes.push({ outcome: "skipped", reason: "no_rules" });
      continue;
    }
    if (isExperimentSession(session)) {
      // Sessions recorded before the rate went to 0 must not keep reading ClickHouse.
      if (getSessionExperimentSamplingRate() > 0)
        readable.push({ session, assignments: [] });
      else outcomes.push({ outcome: "skipped", reason: "experiment_off" });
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
 * assignment. An experiment session ends once assembled. Failures end in the
 * outcome; this never throws.
 */
function dispatchSession(
  { session, assignments }: ReadableSession,
  rows: EventsDispatchEventRow[],
  onAssembled: (durationMs: number) => void,
): Promise<SessionOutcome> {
  const { projectId, sessionId, revision } = session;
  const isExperiment = isExperimentSession(session);
  const allRuleIds = isExperiment
    ? [SESSION_EXPERIMENT_MARKER]
    : [...new Set(assignments.map(({ evaluationRule }) => evaluationRule.id))];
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

      // Recording skips internal environments; their rows sharing the session ID stay out too.
      const evaluated = rows.filter(
        (row) => !isInternalEvalEnvironment(row.environment),
      );
      if (evaluated.length === 0)
        return finish({ outcome: "skipped", reason: "internal_environment" });

      // Assembly is synchronous; yielding first lets the ClickHouse socket drain between sessions.
      await new Promise((resolve) => setImmediate(resolve));
      const reference = { projectId, sessionId, revision };
      let stored;
      try {
        const assemblyStartedAt = performance.now();
        const assembled = assembleSessionTranscript(
          { sessionId, timestamp: new Date(session.minStart) },
          evaluated.map(toTraceEventObservation),
        );
        const assemblyMs = performance.now() - assemblyStartedAt;
        onAssembled(assemblyMs);
        recordDistribution(
          "langfuse.session_dispatch.assembly_duration_ms",
          assemblyMs,
        );
        if (assembled.jsonLength !== undefined)
          recordDistribution(
            "langfuse.session_dispatch.transcript_json_characters",
            assembled.jsonLength,
          );
        if (assembled.unavailableReason === "no_messages")
          return finish({ outcome: "skipped", reason: "no_messages" });
        if (assembled.unavailableReason !== null)
          return finish({
            outcome: "too_large",
            reason: assembled.unavailableReason,
          });
        if (isExperiment) return finish({ outcome: "built" });
        const { transcript, traceContext } = assembled;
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

/**
 * Streams the readable sessions from events_full in one read and dispatches
 * each one as soon as its rows end. A session over the row or byte limit ends
 * as too large without being assembled. A failed read throws.
 */
async function readSessions(
  entries: ReadableSession[],
  outcomes: SessionOutcome[],
): Promise<void> {
  const unstarted = new Map(
    entries.map((entry) => [
      sessionKey(entry.session.projectId, entry.session.sessionId),
      entry,
    ]),
  );
  const tasks: Promise<void>[] = [];
  let assemblyMs = 0;
  const start = (
    key: string,
    rows: EventsDispatchEventRow[],
    observationCount: number,
    overflow: SessionOverflow | undefined,
  ) => {
    const entry = unstarted.get(key)!;
    unstarted.delete(key);
    recordDistribution(
      "langfuse.session_dispatch.observations",
      observationCount,
    );
    if (overflow) {
      outcomes.push({ outcome: "too_large", reason: overflow });
      return;
    }
    tasks.push(
      dispatchSession(entry, rows, (durationMs) => {
        assemblyMs += durationMs;
      }).then((result) => {
        outcomes.push(result);
      }),
    );
  };
  const startedAt = performance.now();
  let failed = true;
  try {
    let current: EventsDispatchEventRow[] = [];
    let currentKey: string | undefined;
    let currentBytes = 0;
    let observationCount = 0;
    let overflow: SessionOverflow | undefined;
    for await (const row of getEventsDispatchSessionEventStream(
      entries.map(({ session }) => session),
      {
        maxExecutionTimeS: READ_TIMEOUT_MS / 1000,
        requestTimeoutMs: READ_TIMEOUT_MS + 10_000,
      },
    )) {
      const key = sessionKey(row.project_id, row.session_id);
      if (currentKey !== undefined && key !== currentKey) {
        start(currentKey, current, observationCount, overflow);
        current = [];
        currentBytes = 0;
        observationCount = 0;
        overflow = undefined;
      }
      currentKey = key;
      observationCount++;
      if (overflow) continue;
      current.push(row);
      currentBytes += sessionRowBytes(row);
      if (current.length > sessionDispatchConfig.maxSessionRows)
        overflow = "too_many_observations";
      else if (currentBytes > sessionDispatchConfig.maxSessionBytes)
        overflow = "too_many_bytes";
      // The read cannot skip one session, so the rest of its rows stream past uncollected.
      if (overflow) current = [];
    }
    // Reaching EOF completes the last session; a failed stream must not dispatch it.
    if (currentKey !== undefined)
      start(currentKey, current, observationCount, overflow);
    failed = false;
  } finally {
    // Sessions assembled between rows blocked the read; the last one assembles after it.
    recordDistribution(
      "langfuse.session_dispatch.read_duration_ms",
      performance.now() - startedAt - assemblyMs,
      { query: "payload" },
    );
    if (failed)
      recordIncrement("langfuse.session_dispatch.read_failures", 1, {
        query: "payload",
      });
    // Started sessions finish even when the read fails; a job retry maps them to the same executions.
    await Promise.all(tasks);
  }
  // Sessions without rows in their recorded window.
  outcomes.push(
    ...[...unstarted.values()].map((): SessionOutcome => ({
      outcome: "skipped",
      reason: "no_messages",
    })),
  );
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
 * eval job per active session rule it recorded. Experiment sessions are only
 * read and assembled. All sessions share one events_full read. Per-session
 * failures return to Redis; a failed read throws so BullMQ retries the whole
 * job.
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
