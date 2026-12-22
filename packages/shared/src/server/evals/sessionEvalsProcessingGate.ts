import { JobConfigState, prisma } from "../../db";
import { TRANSCRIPT_EVAL_TYPES } from "../../features/evals/traceTranscriptEval";
import { EvalTargetObject } from "../../features/evals/types";
import { createProcessingGate, maxRuleSampling } from "./createProcessingGate";
import { isSessionEvalsProjectEnabled } from "./sessionEvalsConfig";

const gate = createProcessingGate({
  label: "session evals",
  cacheKeyPrefix: "langfuse:session-evals:processing-active",
  lookupSampling: async (projectId) =>
    maxRuleSampling(
      await prisma.evaluationRule.findMany({
        where: {
          projectId,
          targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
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
 * The share of the project's sessions that enter session recording for
 * session evals: 0 unless the project is on the session evals allowlist,
 * otherwise the largest sampling rate of the active session rules that run at
 * least one evaluator that is not blocked. The answer is cached in Redis.
 * A failed or timed-out lookup returns the last known rate; without one it
 * caches 0 briefly and propagates.
 */
export async function getSessionEvalsProcessingSampling(
  projectId: string,
): Promise<number> {
  if (!isSessionEvalsProjectEnabled(projectId)) return 0;
  return gate.getSampling(projectId);
}

/** Call after a committed change to the project's evaluation rules or evaluators. */
export function invalidateSessionEvalsProcessingActive(
  projectId: string,
): Promise<void> {
  return gate.invalidate(projectId);
}
