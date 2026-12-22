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
import { scheduleTraceTranscriptEvals } from "./traceTranscriptEval/scheduleTraceTranscriptEvals";
import { prepareTraceDispatchRules } from "../traceDispatch/traceDispatchRules";
import {
  recordTraceActivity,
  type TraceSpanActivity,
} from "../traceDispatch/traceRuleRecording";
import {
  noSessionEvalRules,
  prepareSessionDispatchRules,
  selectSessionDispatchRules,
  type SessionEvalRules,
} from "../sessionDispatch/sessionDispatchRules";
import {
  recordSessionActivity,
  type SessionSpanActivity,
} from "../sessionDispatch/sessionRecording";

/** Prepare rules and own the trace and session activity buffers for one ingestion batch. */
export function createEvalSchedulerDeps(
  projectId: string,
  rules: EvalRules,
  sessionEvalRules: SessionEvalRules = noSessionEvalRules,
) {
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

  return {
    ...createObservationEvalSchedulerDeps(),
    traceTranscriptRules,
    sessionSamplingRate: sessionEvalRules.samplingRate,
    sessionRules: prepareSessionDispatchRules(
      projectId,
      sessionEvalRules.rules,
    ),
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

type ScheduledEvals = {
  /** Trace rule IDs to record after the event write; undefined skips recording. */
  traceRuleIds: readonly string[] | undefined;
  /** Present when the observation's session is admitted to session recording. */
  session?: { sessionId: string; ruleIds: readonly string[] };
};

/**
 * Match transcript rules and schedule observation evals.
 * Return the selections to record after the event write.
 */
export async function scheduleEvals({
  parseObservation,
  environment,
  traceActivity,
  rules,
  schedulerDeps,
  buildFailureContext,
}: {
  /** Called only when an evaluation rule needs the observation. */
  parseObservation: () => ObservationForScheduling;
  environment: string;
  /** Present only for sampled direct event writes. */
  traceActivity?: Omit<TraceSpanActivity, "ruleIds" | "serializedEventBytes">;
  rules: EvalRules;
  schedulerDeps: EvalSchedulerDeps;
  /** Read identifiers on failure, without requiring observation conversion. */
  buildFailureContext: () => SchedulingFailureContext;
}): Promise<ScheduledEvals> {
  const internal = isInternalEvalEnvironment(environment);
  if (internal) traceActivity = undefined;
  const selectSessions = !internal && schedulerDeps.sessionSamplingRate > 0;
  let matchedRuleIds: readonly string[] | undefined =
    traceActivity && rules.traceTranscriptRules.length === 0 ? [] : undefined;
  let session: ScheduledEvals["session"];
  if (
    rules.observationRules.length === 0 &&
    !(traceActivity && rules.traceTranscriptRules.length > 0) &&
    !selectSessions
  ) {
    return { traceRuleIds: matchedRuleIds };
  }

  try {
    const { observation, loadSnapshot } = parseObservation();
    if (traceActivity && rules.traceTranscriptRules.length > 0) {
      matchedRuleIds = await matchTranscriptRules(
        { observation, traceActivity, schedulerDeps },
        buildFailureContext,
      );
    }
    if (selectSessions) {
      session = matchSessionRules(
        observation,
        schedulerDeps,
        buildFailureContext,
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
    reportSchedulingFailure(
      error,
      rules,
      buildFailureContext(),
      Boolean(traceActivity && rules.traceTranscriptRules.length > 0),
    );
  }
  return { traceRuleIds: matchedRuleIds, session };
}

function matchSessionRules(
  observation: ObservationForScheduling["observation"],
  schedulerDeps: EvalSchedulerDeps,
  buildFailureContext: () => SchedulingFailureContext,
) {
  try {
    return selectSessionDispatchRules(
      observation,
      schedulerDeps.sessionSamplingRate,
      schedulerDeps.sessionRules,
    );
  } catch (error) {
    logger.warn("Failed to match session transcript rules", {
      error,
      ...buildFailureContext(),
    });
  }
}

async function matchTranscriptRules(
  params: Parameters<typeof scheduleTraceTranscriptEvals>[0],
  buildFailureContext: () => SchedulingFailureContext,
) {
  try {
    return await scheduleTraceTranscriptEvals(params);
  } catch (error) {
    logger.warn("Failed to match trace transcript rules", {
      error,
      ...buildFailureContext(),
    });
  }
}

function reportSchedulingFailure(
  error: unknown,
  rules: EvalRules,
  context: SchedulingFailureContext,
  matchesTraceRules: boolean,
): void {
  if (rules.observationRules.length > 0) {
    traceException(error);
    logger.error("Failed to schedule observation evals", { error, ...context });
  } else if (matchesTraceRules) {
    logger.warn("Failed to normalize observation for trace transcript rules", {
      error,
      ...context,
    });
  } else {
    logger.warn(
      "Failed to normalize observation for session transcript rules",
      { error, ...context },
    );
  }
}
