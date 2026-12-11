import type { CheckResult, FeatureFacts, TracingCheckResult } from "../types";

/** featureFacts joins the feature's own check and the tracing check: a yes from the feature wins, no traces means nothing to show, and an unanswered or failed check is never read as "no". */
export function featureFacts(checks: {
  feature: CheckResult;
  tracing: TracingCheckResult;
}): FeatureFacts {
  const { feature, tracing } = checks;
  if (feature.answer === true) {
    return {
      status: "known",
      hasTraces: true,
      isSetUp: true,
      isFromSession: false,
    };
  }
  // the feature's data comes from traces, so its own check can't change this
  if (tracing.answer === false) {
    return {
      status: "known",
      hasTraces: false,
      isSetUp: false,
      isFromSession: tracing.isFromSession,
    };
  }
  if (feature.answer === undefined) {
    return { status: feature.isError ? "error" : "loading" };
  }
  if (tracing.answer === undefined) {
    return { status: tracing.isError ? "error" : "loading" };
  }
  return {
    status: "known",
    hasTraces: true,
    isSetUp: false,
    isFromSession: false,
  };
}
