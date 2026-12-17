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
import type {
  ObservationEvalSchedulerDeps,
  ObservationForScheduling,
} from "./observationEval/types";
import type { EvalRules } from "./fetchEvalRules";
import { scheduleTraceTranscriptEvals } from "./traceTranscriptEval/scheduleTraceTranscriptEvals";
import { prepareTraceDispatchRules } from "../traceDispatch/traceDispatchRules";
import {
  recordTraceActivity,
  type TraceSpanActivity,
} from "../traceDispatch/traceRuleRecording";
import {
  fetchSessionDispatchRules,
  selectSessionDispatchRules,
} from "../sessionDispatch/sessionDispatchRules";
import {
  recordSessionActivity,
  type SessionSpanActivity,
} from "../sessionDispatch/sessionRecording";

/**
 * The durable writes of evaluation scheduling: the job execution row, the
 * observation snapshot, the queued job and the trace and session activity records.
 */
export type EvalWrites = ObservationEvalSchedulerDeps & {
  recordTraceActivity: typeof recordTraceActivity;
  recordSessionActivity: typeof recordSessionActivity;
};

export const productionEvalWrites = (): EvalWrites => ({
  ...createObservationEvalSchedulerDeps(),
  recordTraceActivity,
  recordSessionActivity,
});

/** Prepare rules and own the trace and session activity buffers for one ingestion batch. */
export function createEvalSchedulerDeps(
  projectId: string,
  rules: EvalRules,
  {
    recordTraceActivity: recordActivity,
    recordSessionActivity: recordSessions,
    ...observationWrites
  }: EvalWrites,
  sessionDispatchSamplingRate: number,
) {
  // The caller flushes this buffer before returning.
  const traceActivity: TraceSpanActivity[] = [];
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
  const sessionActivity: SessionSpanActivity[] = [];
  const sessionTranscriptRules =
    sessionDispatchSamplingRate > 0
      ? fetchSessionDispatchRules(projectId).catch((error) => {
          logger.warn("Failed to prepare session transcript rules", {
            projectId,
            error,
          });
          return [];
        })
      : Promise.resolve([]);

  return {
    ...observationWrites,
    traceTranscriptRules,
    sessionDispatchSamplingRate,
    sessionTranscriptRules,
    collectTraceActivity: (activity: TraceSpanActivity): void => {
      traceActivity.push(activity);
    },
    flushTraceActivity: async (): Promise<void> => {
      if (traceActivity.length === 0) return;
      const startedAt = performance.now();
      let outcome = "success";
      try {
        await recordActivity(projectId, traceActivity);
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
        await recordSessions(projectId, sessionActivity);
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
  const selectSessions =
    !internal && schedulerDeps.sessionDispatchSamplingRate > 0;
  let traceRuleIds: readonly string[] | undefined =
    traceActivity && rules.traceTranscriptRules.length === 0 ? [] : undefined;
  let session: ScheduledEvals["session"];
  if (
    rules.observationRules.length === 0 &&
    !(traceActivity && rules.traceTranscriptRules.length > 0) &&
    !selectSessions
  ) {
    return { traceRuleIds };
  }

  try {
    const { observation, loadSnapshot } = parseObservation();
    if (traceActivity && rules.traceTranscriptRules.length > 0) {
      traceRuleIds = await matchTranscriptRules(
        { observation, traceActivity, schedulerDeps },
        buildFailureContext,
      );
    }
    if (selectSessions) {
      session = await matchSessionRules(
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
    reportSchedulingFailure(error, rules, buildFailureContext());
  }
  return { traceRuleIds, session };
}

async function matchSessionRules(
  observation: ObservationForScheduling["observation"],
  schedulerDeps: EvalSchedulerDeps,
  buildFailureContext: () => SchedulingFailureContext,
) {
  try {
    return selectSessionDispatchRules(
      observation,
      schedulerDeps.sessionDispatchSamplingRate,
      await schedulerDeps.sessionTranscriptRules,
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
): void {
  if (rules.observationRules.length > 0) {
    traceException(error);
    logger.error("Failed to schedule observation evals", { error, ...context });
  } else {
    logger.warn("Failed to normalize observation for trace transcript rules", {
      error,
      ...context,
    });
  }
}
