import { ConnectedTracingSetup } from "@/src/features/onboarding/tracingSetup/ConnectedTracingSetup";
import type { SetupPageName } from "@/src/features/onboarding/tracingSetup/tracingSetupAnalytics";

interface TracesOnboardingProps {
  projectId: string;
  /** Which tracing page shows it, for the setup's events. */
  pageName: SetupPageName;
}

/** The empty state the Traces, Observations and Events pages share: the tracing setup. */
export function TracesOnboarding({
  projectId,
  pageName,
}: TracesOnboardingProps) {
  return <ConnectedTracingSetup projectId={projectId} pageName={pageName} />;
}
