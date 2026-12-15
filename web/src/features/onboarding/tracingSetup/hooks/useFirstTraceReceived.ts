import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";

import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { selectVisit, useSetupVisitStore } from "../store/setupVisitStore";
import { useIsNextStepAllowed } from "./useIsNextStepAllowed";
import type { TracingSetupState } from "../types";

/** How far the setup got, for the "first trace seen" event the table sends after the setup is gone. */
const reachOf = (setup: TracingSetupState) =>
  setup.step === "setup"
    ? {
        setupPath: setup.path,
        hasCopiedPrompt: setup.via.copied,
        hasOpenedInTool: setup.via.openedInTool,
      }
    : { setupPath: null, hasCopiedPrompt: false, hasOpenedInTool: false };

/** Whether the table should say "First trace received" (the setup was on screen in this visit) and offer the next step beside it. Sends "first trace seen" once, when the table first shows. */
export function useFirstTraceReceived(
  projectId: string,
  isTableShown: boolean,
): { isFirstTraceReceived: boolean; isNextStepOffered: boolean } {
  const capture = usePostHogClientCapture();
  const hasNextStep = useIsNextStepAllowed(projectId);
  const visit = useSetupVisitStore(useShallow(selectVisit(projectId)));
  const markReported = useSetupVisitStore(
    (store) => store.actions.markFirstTraceReported,
  );
  const isReceived = isTableShown && visit.isSetupShown;

  useEffect(() => {
    // Read the store, not the render's copy: strict mode runs this twice on mount.
    const isReported = selectVisit(projectId)(
      useSetupVisitStore.getState(),
    ).isFirstTraceReported;
    if (!isReceived || isReported) return;
    markReported(projectId);
    capture("onboarding:tracing_first_trace_seen", {
      ...reachOf(visit.setup),
      hasNextStep,
    });
  }, [
    isReceived,
    visit.isFirstTraceReported,
    visit.setup,
    hasNextStep,
    markReported,
    projectId,
    capture,
  ]);

  return {
    isFirstTraceReceived: isReceived,
    isNextStepOffered: isReceived && hasNextStep,
  };
}
