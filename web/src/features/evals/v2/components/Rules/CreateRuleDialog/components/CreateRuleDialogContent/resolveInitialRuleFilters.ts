import {
  isTranscriptTargetObject,
  type EvalTargetObject,
  type FilterState,
} from "@langfuse/shared";

/** Observation rules start on root spans; trace and session rules start with no filter. */
export function resolveInitialRuleFilters(
  initialFilter?: FilterState,
  targetObject?: EvalTargetObject,
): FilterState {
  if (targetObject !== undefined && isTranscriptTargetObject(targetObject))
    return initialFilter ?? [];
  return (
    initialFilter ?? [
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ]
  );
}
