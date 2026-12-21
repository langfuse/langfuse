import type { BooleanCriteriaDraft } from "@/src/components/BooleanCriteriaEditor/BooleanCriteriaEditor";
import { GATEWAY_DECISION_MODEL_DEFAULT_THRESHOLD } from "@/src/features/ai-gateway/types/gatewayGuardrail";

export type DecisionModelQuestionFormDraft = {
  id: string;
  question: string;
  criteria: BooleanCriteriaDraft;
  threshold: number;
};

/** Normalizes raw or partially filled decision-model questions into form drafts. */
export function toDecisionModelQuestionDrafts(
  value: unknown,
): DecisionModelQuestionFormDraft[] {
  if (!Array.isArray(value) || value.length === 0) {
    return [
      {
        id: "q_1",
        question: "",
        criteria: { true: "", false: "" },
        threshold: GATEWAY_DECISION_MODEL_DEFAULT_THRESHOLD,
      },
    ];
  }
  return value.map((entry, index) => {
    const record =
      entry && typeof entry === "object"
        ? (entry as Record<string, unknown>)
        : {};
    const criteria =
      record.criteria && typeof record.criteria === "object"
        ? (record.criteria as Record<string, unknown>)
        : {};
    return {
      id:
        typeof record.id === "string" && record.id.trim().length > 0
          ? record.id
          : `q_${index + 1}`,
      question: typeof record.question === "string" ? record.question : "",
      criteria: {
        true: typeof criteria.true === "string" ? criteria.true : "",
        false: typeof criteria.false === "string" ? criteria.false : "",
      },
      threshold:
        typeof record.threshold === "number" &&
        Number.isFinite(record.threshold)
          ? record.threshold
          : GATEWAY_DECISION_MODEL_DEFAULT_THRESHOLD,
    };
  });
}
