import {
  EvalTargetObject,
  isTranscriptTargetObject,
  type ObservationEvalTargetObject,
} from "@langfuse/shared";

/** Trace and session rules keep their scope only while the user can create it. */
export function resolveInitialRuleTarget({
  initialTargetObject,
  requestedTargetObject,
  traceEvalsAvailable,
  sessionEvalsAvailable,
}: {
  initialTargetObject?: EvalTargetObject;
  requestedTargetObject?:
    | ObservationEvalTargetObject
    | typeof EvalTargetObject.TRACE_TRANSCRIPT
    | typeof EvalTargetObject.SESSION_TRANSCRIPT;
  traceEvalsAvailable: boolean;
  sessionEvalsAvailable: boolean;
}): EvalTargetObject {
  if (
    sessionEvalsAvailable &&
    (initialTargetObject === EvalTargetObject.SESSION_TRANSCRIPT ||
      requestedTargetObject === EvalTargetObject.SESSION_TRANSCRIPT)
  )
    return EvalTargetObject.SESSION_TRANSCRIPT;
  if (
    traceEvalsAvailable &&
    (initialTargetObject === EvalTargetObject.TRACE_TRANSCRIPT ||
      requestedTargetObject === EvalTargetObject.TRACE_TRANSCRIPT)
  )
    return EvalTargetObject.TRACE_TRANSCRIPT;
  // A requested transcript scope the user can't create falls back to Observation.
  if (
    requestedTargetObject === undefined ||
    isTranscriptTargetObject(requestedTargetObject)
  )
    return EvalTargetObject.EVENT;
  return requestedTargetObject;
}
