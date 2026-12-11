import { TracingSetupSkeleton } from "@/src/features/onboarding/tracingSetup/components/TracingSetupSkeleton/TracingSetupSkeleton";
import { ConnectedTracingSetup } from "@/src/features/onboarding/tracingSetup/ConnectedTracingSetup";
import type { SetupPageName } from "@/src/features/onboarding/tracingSetup/tracingSetupAnalytics";
import type { TracingPageView } from "@/src/features/traces/fns/tracingPageView";

interface TracesOnboardingProps {
  projectId: string;
  /** Which tracing page shows it, for the setup's events. */
  pageName: SetupPageName;
  /** Where the page's first-trace check stands. */
  view: Exclude<TracingPageView, "table">;
}

/** The empty state the Traces, Observations and Events pages share: a placeholder while the check runs, then the tracing setup. */
export function TracesOnboarding({
  projectId,
  pageName,
  view,
}: TracesOnboardingProps) {
  if (view === "checking") return <TracingSetupSkeleton />;
  return (
    <ConnectedTracingSetup
      projectId={projectId}
      pageName={pageName}
      isNoTracesConfirmed={view === "onboarding"}
    />
  );
}
