import {
  EvalTargetObject,
  type ObservationEvalTargetObject,
} from "@langfuse/shared";

/** Trace and session rules keep their scope only while the user can create it. */
export function resolveInitialRuleTarget({
  initialTargetObject,
  targetObject,
  traceEvalsAvailable,
  sessionEvalsAvailable,
}: {
  initialTargetObject?: EvalTargetObject;
  targetObject?:
    | ObservationEvalTargetObject
    | typeof EvalTargetObject.TRACE_TRANSCRIPT;
  traceEvalsAvailable: boolean;
  sessionEvalsAvailable: boolean;
}): EvalTargetObject {
  if (
    sessionEvalsAvailable &&
    initialTargetObject === EvalTargetObject.SESSION_TRANSCRIPT
  )
    return EvalTargetObject.SESSION_TRANSCRIPT;
  if (
    traceEvalsAvailable &&
    (initialTargetObject === EvalTargetObject.TRACE_TRANSCRIPT ||
      targetObject === EvalTargetObject.TRACE_TRANSCRIPT)
  )
    return EvalTargetObject.TRACE_TRANSCRIPT;
  return targetObject === undefined ||
    targetObject === EvalTargetObject.TRACE_TRANSCRIPT
    ? EvalTargetObject.EVENT
    : targetObject;
}
