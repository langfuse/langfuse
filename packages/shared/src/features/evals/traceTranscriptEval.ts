import { type EvalTemplateType } from "@prisma/client";

import { toEvalVariables } from "../../server/transcript/eval-threads";
import { EvalTemplateTypeEnum } from "./types";
import { extractValueFromObject } from "./utilities";

/** The only source column a transcript eval variable can map to. */
export const TRANSCRIPT_EVAL_COLUMN = "threads";

/**
 * Evaluator types a trace or session transcript rule can run. Code evaluators
 * read the fixed threads variable instead of a user mapping.
 */
export const TRANSCRIPT_EVAL_TYPES = [
  EvalTemplateTypeEnum.LLM_AS_JUDGE,
  EvalTemplateTypeEnum.DECISION_MODEL,
  EvalTemplateTypeEnum.CODE,
] as const;

export function isTranscriptEvalType(type: EvalTemplateType) {
  return (TRANSCRIPT_EVAL_TYPES as readonly EvalTemplateType[]).includes(type);
}

type TranscriptEvalVariableMapping = {
  templateVariable: string;
  selectedColumnId: string;
  jsonSelector?: string | null;
};

/**
 * Transcript eval jobs read the transcript through a threads binding.
 * A mapping that is empty or names any other column is not executable.
 */
export function extractTranscriptEvalVariables(
  threads: unknown,
  variableMapping: readonly TranscriptEvalVariableMapping[],
):
  | { ok: true; variables: { var: string; value: unknown }[] }
  | { ok: false; error: string } {
  if (variableMapping.length === 0) {
    return {
      ok: false,
      error: "Transcript evaluation requires a threads variable.",
    };
  }
  if (
    variableMapping.some(
      (mapping) => mapping.selectedColumnId !== TRANSCRIPT_EVAL_COLUMN,
    )
  ) {
    return {
      ok: false,
      error: "Transcript evaluation only reads the threads column.",
    };
  }
  const projected = toEvalVariables(threads);
  return {
    ok: true,
    variables: variableMapping.map((mapping) => ({
      var: mapping.templateVariable,
      value: extractValueFromObject(
        { [TRANSCRIPT_EVAL_COLUMN]: projected },
        TRANSCRIPT_EVAL_COLUMN,
        mapping.jsonSelector ?? undefined,
      ).value,
    })),
  };
}
