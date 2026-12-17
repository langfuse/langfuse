import { ConnectedTracingSetup } from "@/src/features/onboarding/tracingSetup/ConnectedTracingSetup";
import { TracingSetup } from "@/src/features/onboarding/tracingSetup/TracingSetup";
import type { SetupPageName } from "@/src/features/onboarding/tracingSetup/tracingSetupAnalytics";
import type { TracingPageView } from "@/src/features/traces/fns/tracingPageView";

interface TracesOnboardingProps {
  projectId: string;
  /** Which tracing page shows it, for the setup's events. */
  pageName: SetupPageName;
  /** Where the page's first-trace check stands. */
  view: Exclude<TracingPageView, "table">;
}

/** The empty state the Traces, Observations and Events pages share: the setup in its loading state while the check runs, then the connected setup. */
export function TracesOnboarding({
  projectId,
  pageName,
  view,
}: TracesOnboardingProps) {
  // The pure setup, not the connected one: a project with traces passes through here, and must not read keys or count as shown the setup.
  if (view === "checking") return <TracingSetup isLoading />;
  return (
    <ConnectedTracingSetup
      projectId={projectId}
      pageName={pageName}
      isNoTracesConfirmed={view === "onboarding"}
    />
  );
}
