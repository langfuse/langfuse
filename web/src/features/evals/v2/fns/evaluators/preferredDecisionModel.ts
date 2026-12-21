import { TEXT_ADAPTER_DECISION_MODEL_IDS } from "@langfuse/shared";

import type { JudgeModel } from "@/src/features/evals/v2/judgeModel";

import {
  decisionModelsByProvider,
  type DecisionModelConnection,
} from "@/src/features/evals/v2/fns/evaluators/decisionModelsByProvider";

/**
 * OpenAI is the default decision provider, then Google AI Studio. The first
 * allowlisted model a connection actually offers wins. TypeSafe is never
 * chosen for the user.
 */
export function preferredDecisionModel(
  connections: readonly DecisionModelConnection[],
): JudgeModel | null {
  const modelsByProvider = decisionModelsByProvider(connections);
  for (const model of Object.values(TEXT_ADAPTER_DECISION_MODEL_IDS).flat()) {
    for (const [provider, models] of modelsByProvider) {
      if (models.includes(model)) return { provider, model };
    }
  }
  return null;
}
