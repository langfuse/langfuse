import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { openAIFeaturesSettings } from "@/src/features/organizations/components/AIFeaturesDisabledNotice";
import {
  useOrgAiFeaturesEnabled,
  useQueryProjectOrOrganization,
} from "@/src/features/projects/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";

/** Halo prompt for dashboard create flows.
 * Pending until org AI Features is known, so the field does not change shape
 * after it is shown. With AI Features off the field is shown disabled and
 * nothing is sent to the assistant. */
export function useDashboardHaloComposer() {
  const aiFeaturesEnabled = useOrgAiFeaturesEnabled();
  const isLauncherVisible = useIsInAppAgentLauncherVisible();
  const { isAvailable, openAssistant, submit } = useInAppAiAgent();
  const { organization } = useQueryProjectOrOrganization();
  const canUpdateOrgSettings = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "organization:update",
  });

  if (aiFeaturesEnabled === undefined) {
    return { status: "pending" as const };
  }
  if (!aiFeaturesEnabled) {
    if (!isLauncherVisible || !organization) {
      return { status: "hidden" as const };
    }
    const organizationId = organization.id;
    return {
      status: "aiFeaturesOff" as const,
      onOpenSettings: canUpdateOrgSettings
        ? () => openAIFeaturesSettings(organizationId)
        : undefined,
    };
  }
  if (!isAvailable) {
    return { status: "hidden" as const };
  }
  return { status: "ready" as const, openAssistant, submit };
}
