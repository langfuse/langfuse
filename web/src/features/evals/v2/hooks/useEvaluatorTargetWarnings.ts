import { EvalTargetObject } from "@langfuse/shared";
import { useShallow } from "zustand/react/shallow";

import { findUnreadableAssignments } from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";

/** Warnings for attached evaluators whose mapping reads data the target does not provide, keyed by evaluator id. */
export function useEvaluatorTargetWarnings(): Record<string, string> {
  return useRuleSetupStore(
    useShallow((state) =>
      Object.fromEntries(
        findUnreadableAssignments(state).map(({ evaluatorId, variables }) => [
          evaluatorId,
          mappingWarning(
            variables,
            state.targetObject === EvalTargetObject.TRACE_TRANSCRIPT,
          ),
        ]),
      ),
    ),
  );
}

function mappingWarning(variables: string[], isTraceTranscript: boolean) {
  const names = variables.map((variable) => `{{${variable}}}`).join(", ");
  return isTraceTranscript
    ? `Traces only provide threads. Map ${names} to trace threads.`
    : `This mapping reads trace threads, which observations do not provide. Map ${names} to observation fields.`;
}
