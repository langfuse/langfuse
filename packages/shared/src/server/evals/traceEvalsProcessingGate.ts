import { JobConfigState, prisma } from "../../db";
import { TRANSCRIPT_EVAL_TYPES } from "../../features/evals/traceTranscriptEval";
import { EvalTargetObject } from "../../features/evals/types";
import { createProcessingGate, maxRuleSampling } from "./createProcessingGate";

const gate = createProcessingGate({
  label: "trace evals",
  cacheKeyPrefix: "langfuse:trace-evals:processing-active",
  lookupSampling: async (projectId) =>
    maxRuleSampling(
      await prisma.evaluationRule.findMany({
        where: {
          projectId,
          targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
          status: JobConfigState.ACTIVE,
          assignments: {
            some: {
              projectId,
              evaluator: {
                projectId,
                blockedAt: null,
                type: { in: [...TRANSCRIPT_EVAL_TYPES] },
              },
            },
          },
        },
        select: { sampling: true },
      }),
    ),
});

/**
 * The share of the project's new traces that enter trace-batch processing for
 * trace evals: the largest sampling rate of the active transcript rules that
 * run at least one judge or decision-model evaluator that is not blocked;
 * otherwise 0. The answer is cached in Redis.
 * A failed or timed-out lookup returns the last known rate; without one it
 * caches 0 briefly and propagates.
 */
export function getTraceEvalsProcessingSampling(
  projectId: string,
): Promise<number> {
  return gate.getSampling(projectId);
}

/** Whether any new traces of the project enter trace-batch processing for trace evals. */
export async function isTraceEvalsProcessingActive(
  projectId: string,
): Promise<boolean> {
  return (await getTraceEvalsProcessingSampling(projectId)) > 0;
}

/** Call after a committed change to the project's evaluation rules or evaluators. */
export function invalidateTraceEvalsProcessingActive(
  projectId: string,
): Promise<void> {
  return gate.invalidate(projectId);
}
