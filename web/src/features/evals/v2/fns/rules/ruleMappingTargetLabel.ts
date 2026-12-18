import { EvalTargetObject } from "@langfuse/shared";

export function ruleMappingTargetLabel(targetObject: EvalTargetObject) {
  if (targetObject === EvalTargetObject.TRACE_TRANSCRIPT)
    return "trace threads";
  if (targetObject === EvalTargetObject.SESSION_TRANSCRIPT)
    return "session threads";
  return "observation fields";
}
