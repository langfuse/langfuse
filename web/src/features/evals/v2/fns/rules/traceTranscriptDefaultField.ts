import { TRACE_TRANSCRIPT_EVAL_COLUMN } from "@langfuse/shared";

import type { VariableFieldState } from "@/src/features/evals/v2/types/variableMapping";

let cachedDefaultField: VariableFieldState | undefined;

/** A trace variable's default binding: the first thread's messages. */
export function traceTranscriptDefaultField(): VariableFieldState {
  if (cachedDefaultField === undefined) {
    cachedDefaultField = {
      selectedColumnId: TRACE_TRANSCRIPT_EVAL_COLUMN,
      jsonSelector: "$[0].messages",
    };
  }
  return cachedDefaultField;
}
