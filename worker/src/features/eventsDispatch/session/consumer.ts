import type { z } from "zod";
import {
  createTranscriptStorage,
  instrumentAsync,
  isInternalEvalEnvironment,
  isSessionEvalsProjectEnabled,
  loadSessionTranscript,
  logger,
  recordDistribution,
  recordIncrement,
  traceException,
  type EventsDispatchSessionEventSchema,
} from "@langfuse/shared/src/server";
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
      reason: "rules" | "read" | "input_storage" | "enqueue";
    };

const READ_TIMEOUT_S = 60;

const inputStorage = createTranscriptStorage();

/**
 * Reads one session, stores its transcript and enqueues one eval job per
 * assignment. Failures end in the outcome; this never throws.
 */
function dispatchSession(
  session: DispatchSession,
  assignments: SessionTranscriptEvalAssignment[],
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
      });
      const finish = (result: SessionOutcome) => {
        span.setAttribute("langfuse.events_dispatch.outcome", result.outcome);
        if ("reason" in result)
          span.setAttribute("langfuse.events_dispatch.reason", result.reason);
        if (result.outcome === "too_large" || result.outcome === "failed")
          logger.warn("Events dispatch did not evaluate session", {
            projectId,
            sessionId,
            revision,
            ...result,
          });
        return result;
      };
      const ruleIds = session.ruleIds ?? [];
      const selected = assignments.filter(({ evaluationRule }) =>
        ruleIds.includes(evaluationRule.id),
      );
      if (selected.length === 0)
        return finish({ outcome: "skipped", reason: "no_rules" });

      const startedAt = performance.now();
      let loaded;
      try {
        loaded = await loadSessionTranscript({
          projectId,
          sessionId,
          timestamp: new Date(session.minStart),
          caps: {
            maxEventBytes: sessionDispatchConfig.maxSessionBytes,
            maxResultBytes: sessionDispatchConfig.maxBatchBytes,
            maxExecutionTimeS: READ_TIMEOUT_S,
          },
        });
      } catch (error) {
        traceException(error, span);
        return finish({ outcome: "failed", reason: "read" });
      } finally {
        recordDistribution(
          "langfuse.session_dispatch.load_duration_ms",
          performance.now() - startedAt,
        );
      }
      if (loaded.unavailableReason === "no_messages")
        return finish({ outcome: "skipped", reason: "no_messages" });
      if (loaded.unavailableReason !== null)
        return finish({
          outcome: "too_large",
          reason: loaded.unavailableReason,
        });
      const { transcript, traceContext } = loaded;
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
        await enqueueSessionTranscriptEvals(reference, selected, stored.key);
      } catch (error) {
        traceException(error, span);
        return finish({ outcome: "failed", reason: "enqueue" });
      }
      return finish({ outcome: "enqueued" });
    },
  );
}

/** Dispatches one project's sessions in order, reading one session at a time. */
async function dispatchProjectSessions(
  projectId: string,
  sessions: DispatchSession[],
): Promise<SessionOutcome[]> {
  if (!isSessionEvalsProjectEnabled(projectId))
    return sessions.map((): SessionOutcome => ({
      outcome: "skipped",
      reason: "not_enabled",
    }));
  const ruleIds = [
    ...new Set(sessions.flatMap((session) => session.ruleIds ?? [])),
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
      return sessions.map((): SessionOutcome => ({
        outcome: "failed",
        reason: "rules",
      }));
    }
  }
  const outcomes: SessionOutcome[] = [];
  for (const session of sessions)
    outcomes.push(await dispatchSession(session, assignments));
  return outcomes;
}

/**
 * Stores each ready session's transcript and enqueues one session-transcript
 * eval job per active session rule it recorded. Per-session failures are
 * outcomes, not job failures: a retry would read every session again.
 */
export async function processSessionDispatchJob(
  event: z.infer<typeof EventsDispatchSessionEventSchema>,
): Promise<Record<string, number>> {
  const byProject = new Map<string, DispatchSession[]>();
  for (const session of event.payload.sessions)
    byProject.set(session.projectId, [
      ...(byProject.get(session.projectId) ?? []),
      session,
    ]);
  const totals: Record<string, number> = {};
  for (const [projectId, sessions] of byProject)
    for (const result of await dispatchProjectSessions(projectId, sessions)) {
      recordIncrement("langfuse.events_dispatch.session_outcomes", 1, result);
      totals[result.outcome] = (totals[result.outcome] ?? 0) + 1;
    }
  return totals;
}
