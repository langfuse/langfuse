/* oxlint-disable no-param-reassign -- baseline before rule enablement */
import {
  logger,
  isInternalEvalEnvironment,
  traceException,
  recordDistribution,
  recordIncrement,
} from "@langfuse/shared/src/server";
import { createObservationEvalSchedulerDeps } from "./observationEval/createSchedulerDeps";
import {
  isObservationAllowedForQueuedObservationEvals,
  scheduleObservationEvals,
} from "./observationEval/scheduleObservationEvals";
import type { ObservationForScheduling } from "./observationEval/types";
import type { EvalRules } from "./fetchEvalRules";
import type { TranscriptDispatchRule } from "./transcriptDispatchRules";
import {
  getMatchingTraceDispatchRuleIds,
  prepareTraceDispatchRules,
} from "../eventsDispatch/trace/rules";
import {
  recordTraceActivity,
  type TraceSpanActivity,
} from "../eventsDispatch/trace/recording";
import {
  getMatchingSessionDispatchRuleIds,
  prepareSessionDispatchRules,
} from "../eventsDispatch/session/rules";
import {
  isSessionExperimentProject,
  SESSION_EXPERIMENT_MARKER,
} from "../eventsDispatch/session/experiment";
import {
  recordSessionActivity,
  type SessionSpanActivity,
} from "../eventsDispatch/session/recording";

/** Prepare rules and own the trace and session activity buffers for one ingestion batch. */
export function createEvalSchedulerDeps(projectId: string, rules: EvalRules) {
  // The caller flushes these buffers before returning.
  const traceActivity: TraceSpanActivity[] = [];
  const sessionActivity: SessionSpanActivity[] = [];
  const traceTranscriptRules = prepareTraceDispatchRules(
    projectId,
    rules.traceTranscriptRules,
  ).catch((error) => {
    // Recording-only failures must not mark ingestion as failed.
    logger.warn("Failed to prepare trace transcript rules", {
      projectId,
      error,
    });
    return [];
  });
  let sessionTranscriptRules: TranscriptDispatchRule[] = [];
  try {
    sessionTranscriptRules = prepareSessionDispatchRules(
      projectId,
      rules.sessionTranscriptRules,
    );
  } catch (error) {
    logger.warn("Failed to prepare session transcript rules", {
      projectId,
      error,
    });
  }

  return {
    ...createObservationEvalSchedulerDeps(),
    traceTranscriptRules,
    sessionTranscriptRules,
    isSessionExperiment: isSessionExperimentProject(projectId),
    collectTraceActivity: (activity: TraceSpanActivity): void => {
      traceActivity.push(activity);
    },
    flushTraceActivity: async (): Promise<void> => {
      if (traceActivity.length === 0) return;
      const startedAt = performance.now();
      let outcome = "success";
      try {
        await recordTraceActivity(projectId, traceActivity);
        traceActivity.length = 0;
      } catch (error) {
        outcome = "error";
        logger.warn("Failed to record trace rule selections", {
          projectId,
          error,
        });
      } finally {
        recordIncrement("langfuse.trace_dispatch.recording_batches", 1, {
          outcome,
        });
        recordDistribution(
          "langfuse.trace_dispatch.recording_duration_ms",
          performance.now() - startedAt,
          { outcome, unit: "milliseconds" },
        );
      }
    },
    collectSessionActivity: (activity: SessionSpanActivity): void => {
      sessionActivity.push(activity);
    },
    flushSessionActivity: async (): Promise<void> => {
      if (sessionActivity.length === 0) return;
      const startedAt = performance.now();
      let outcome = "success";
      try {
        await recordSessionActivity(projectId, sessionActivity);
        sessionActivity.length = 0;
      } catch (error) {
        outcome = "error";
        logger.warn("Failed to record session rule selections", {
          projectId,
          error,
        });
      } finally {
        recordIncrement("langfuse.session_dispatch.recording_batches", 1, {
          outcome,
        });
        recordDistribution(
          "langfuse.session_dispatch.recording_duration_ms",
          performance.now() - startedAt,
          { outcome, unit: "milliseconds" },
        );
      }
    },
  };
}

export type EvalSchedulerDeps = ReturnType<typeof createEvalSchedulerDeps>;

type SchedulingFailureContext = {
  projectId: string;
  observationId: string;
  fileKey?: string;
};

/** Rule IDs to record after the event write; undefined skips recording. */
type ScheduledEvals = {
  traceRuleIds?: readonly string[];
  sessionRuleIds?: readonly string[];
};

/**
 * Match transcript rules and schedule observation evals.
 * Return rule IDs for recording after the event write.
 */
export async function scheduleEvals({
  parseObservation,
  environment,
  traceActivity,
  sessionActivity,
  rules,
  schedulerDeps,
  buildFailureContext,
}: {
  /** Called only when an evaluation rule needs the observation. */
  parseObservation: () => ObservationForScheduling;
  environment: string;
  /** Present only for sampled direct event writes. */
  traceActivity?: Omit<TraceSpanActivity, "ruleIds" | "serializedEventBytes">;
  /** Present only for direct event writes of admitted sessions. */
  sessionActivity?: Omit<
    SessionSpanActivity,
    "ruleIds" | "serializedEventBytes"
  >;
  rules: EvalRules;
  schedulerDeps: EvalSchedulerDeps;
  /** Read identifiers on failure, without requiring observation conversion. */
  buildFailureContext: () => SchedulingFailureContext;
}): Promise<ScheduledEvals> {
  // Internal traces, including prompt experiments, never enter transcript recording.
  if (isInternalEvalEnvironment(environment)) {
    traceActivity = undefined;
    sessionActivity = undefined;
  }
  // Admitted spans without rules still record [], which updates bounds.
  let traceRuleIds: readonly string[] | undefined =
    traceActivity && rules.traceTranscriptRules.length === 0 ? [] : undefined;
  // Experiment spans record only the marker, even if session rules were fetched.
  const { isSessionExperiment } = schedulerDeps;
  const matchesSessionRules =
    !isSessionExperiment && rules.sessionTranscriptRules.length > 0;
  let sessionRuleIds: readonly string[] | undefined;
  if (sessionActivity && !matchesSessionRules)
    sessionRuleIds = isSessionExperiment ? [SESSION_EXPERIMENT_MARKER] : [];
  if (
    rules.observationRules.length === 0 &&
    !(traceActivity && rules.traceTranscriptRules.length > 0) &&
    !(sessionActivity && matchesSessionRules)
  ) {
    return { traceRuleIds, sessionRuleIds };
  }

  try {
    const { observation, loadSnapshot } = parseObservation();
    if (traceActivity && rules.traceTranscriptRules.length > 0) {
      traceRuleIds = await matchTranscriptRules(
        "trace",
        buildFailureContext,
        async () => {
          const traceRules = await schedulerDeps.traceTranscriptRules;
          return traceRules.length > 0
            ? getMatchingTraceDispatchRuleIds(observation, traceRules)
            : [];
        },
      );
    }
    if (sessionActivity && matchesSessionRules) {
      const { sessionId } = sessionActivity;
      sessionRuleIds = await matchTranscriptRules(
        "session",
        buildFailureContext,
        () =>
          getMatchingSessionDispatchRuleIds(
            observation,
            sessionId,
            schedulerDeps.sessionTranscriptRules,
          ),
      );
    }
    if (isObservationAllowedForQueuedObservationEvals(observation)) {
      await scheduleObservationEvals({
        observation,
        loadSnapshot,
        configs: rules.observationRules,
        schedulerDeps,
      });
    }
  } catch (error) {
    reportSchedulingFailure(error, rules, buildFailureContext());
  }
  return { traceRuleIds, sessionRuleIds };
}

/** A matching failure skips recording for this span; observation evals still run. */
async function matchTranscriptRules(
  kind: "trace" | "session",
  buildFailureContext: () => SchedulingFailureContext,
  match: () => readonly string[] | Promise<readonly string[]>,
): Promise<readonly string[] | undefined> {
  try {
    return await match();
  } catch (error) {
    logger.warn(`Failed to match ${kind} transcript rules`, {
      error,
      ...buildFailureContext(),
    });
  }
}

function reportSchedulingFailure(
  error: unknown,
  rules: EvalRules,
  context: SchedulingFailureContext,
): void {
  if (rules.observationRules.length > 0) {
    traceException(error);
    logger.error("Failed to schedule observation evals", { error, ...context });
  } else {
    logger.warn("Failed to normalize observation for transcript rules", {
      error,
      ...context,
    });
  }
}
