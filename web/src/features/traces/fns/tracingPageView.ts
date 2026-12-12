export type TracingPageView =
  | "checking"
  | "earlyOnboarding"
  | "onboarding"
  | "table";

/** tracingPageView picks what a tracing page renders: a placeholder while the first-trace check runs, the onboarding once it has run long enough to almost surely say no traces, then whatever it answers. */
export function tracingPageView(check: {
  isPending: boolean;
  hasTracingConfigured: boolean | undefined;
  isWaitOver: boolean;
}): TracingPageView {
  if (check.isPending && !check.isWaitOver) return "checking";
  if (check.isPending) return "earlyOnboarding";
  if (!check.hasTracingConfigured) return "onboarding";
  return "table";
}
