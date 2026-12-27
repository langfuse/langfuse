import { EvalTargetObject } from "@langfuse/shared";
import { useShallow } from "zustand/react/shallow";

import { ruleMappingTargetLabel } from "@/src/features/evals/v2/fns/rules/ruleMappingTargetLabel";
import { findUnreadableAssignments } from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";

/** Warnings for attached evaluators whose mapping reads data the target does not provide, keyed by evaluator id. */
export function useEvaluatorTargetWarnings(): Record<string, string> {
  return useRuleSetupStore(
    useShallow((state) =>
      Object.fromEntries(
        findUnreadableAssignments(state).map(({ evaluatorId, variables }) => [
          evaluatorId,
          mappingWarning(variables, state.targetObject),
        ]),
      ),
    ),
  );
}

function mappingWarningReason(targetObject: EvalTargetObject) {
  if (targetObject === EvalTargetObject.TRACE_TRANSCRIPT)
    return "Traces only provide threads.";
  if (targetObject === EvalTargetObject.SESSION_TRANSCRIPT)
    return "Sessions only provide threads.";
  return "This mapping reads trace threads, which observations do not provide.";
}

function mappingWarning(variables: string[], targetObject: EvalTargetObject) {
  const names = variables.map((variable) => `{{${variable}}}`).join(", ");
  return `${mappingWarningReason(targetObject)} Map ${names} to ${ruleMappingTargetLabel(targetObject)}.`;
}
