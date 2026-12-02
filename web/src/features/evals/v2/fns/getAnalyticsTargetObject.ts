import { TopicsTargetObject } from "@langfuse/shared";
import type { EvalAnalyticsTargetObject } from "@/src/features/evals/v2/types/evalOnboardingAnalytics";

/** Analytics groups every target that is not a trace transcript as `observation`. */
export function getAnalyticsTargetObject(
  targetObject: string | undefined,
): EvalAnalyticsTargetObject {
  return targetObject === TopicsTargetObject
    ? TopicsTargetObject
    : "observation";
}
