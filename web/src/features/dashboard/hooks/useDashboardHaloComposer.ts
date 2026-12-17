import { useInAppAiAgent } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { useOrgAiFeaturesEnabled } from "@/src/features/projects/hooks";

/** Halo prompt for dashboard create flows.
 * Pending until org AI Features is known, so the field is not shown and then removed. */
export function useDashboardHaloComposer() {
  const aiFeaturesEnabled = useOrgAiFeaturesEnabled();
  const { isAvailable, openAssistant, submit } = useInAppAiAgent();

  if (aiFeaturesEnabled === undefined) {
    return { status: "pending" as const };
  }
  if (!aiFeaturesEnabled || !isAvailable) {
    return { status: "hidden" as const };
  }
  return { status: "ready" as const, openAssistant, submit };
}
