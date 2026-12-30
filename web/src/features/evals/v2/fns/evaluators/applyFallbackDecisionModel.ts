import type { JudgeModel } from "@/src/features/evals/v2/judgeModel";

/** Use the saved choice. Fill an empty decision-model choice from the connection list. */
export function applyFallbackDecisionModel<
  T extends { type: string; selectedModel: JudgeModel | null },
>(state: T, fallback: JudgeModel | null): T {
  if (
    state.type !== "DECISION_MODEL" ||
    state.selectedModel != null ||
    fallback == null
  ) {
    return state;
  }
  return { ...state, selectedModel: fallback };
}
