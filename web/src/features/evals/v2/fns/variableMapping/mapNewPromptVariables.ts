import { extractVariables, isTranscriptTargetObject } from "@langfuse/shared";

import { variableFieldsForTarget } from "@/src/features/evals/v2/fns/rules/transcriptAssignments";
import type { EvaluatorSetupStoreState } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";

/** On a trace or session, prompt variables without a mapping get the target's default. */
export function mapNewPromptVariables(
  {
    targetObject,
    variableFields,
  }: Pick<EvaluatorSetupStoreState, "targetObject" | "variableFields">,
  prompt: string,
) {
  if (!isTranscriptTargetObject(targetObject)) return variableFields;
  const unmappedFields = Object.fromEntries(
    extractVariables(prompt).map((variable) => [
      variable,
      { selectedColumnId: null, jsonSelector: null },
    ]),
  );
  return {
    ...variableFieldsForTarget(targetObject, unmappedFields),
    ...variableFields,
  };
}
