import type { Session } from "next-auth";
import type { Entitlement } from "@langfuse/shared";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

function getDefaultHaloPathname(params: {
  canViewChat: boolean;
  canViewReports: boolean;
  canViewAutomations: boolean;
}):
  | "/project/[projectId]/halo"
  | "/project/[projectId]/reports"
  | "/project/[projectId]/halo/automations"
  | null {
  if (params.canViewChat) {
    return "/project/[projectId]/halo";
  }
  if (params.canViewReports) {
    return "/project/[projectId]/reports";
  }
  if (params.canViewAutomations) {
    return "/project/[projectId]/halo/automations";
  }
  return null;
}

export function getHaloSectionAccess(params: {
  session: Session | null;
  projectId: string | undefined;
  hasOrganization: boolean;
  entitlements: readonly Entitlement[];
  internalFeaturesEnabled: boolean;
}) {
  const {
    session,
    projectId,
    hasOrganization,
    entitlements,
    internalFeaturesEnabled,
  } = params;
  const inAppAgentEnabled = session?.environment?.inAppAgentEnabled === true;

  const canViewChat =
    inAppAgentEnabled &&
    hasOrganization &&
    entitlements.includes("in-app-agent");

  const canViewReports =
    projectId !== undefined &&
    inAppAgentEnabled &&
    internalFeaturesEnabled &&
    session?.user?.featureFlags?.reports === true &&
    hasProjectAccess({
      session,
      projectId,
      scope: "reports:read",
    });

  const canViewAutomations =
    projectId !== undefined &&
    inAppAgentEnabled &&
    internalFeaturesEnabled &&
    session?.user?.featureFlags?.haloAutomations === true &&
    hasProjectAccess({
      session,
      projectId,
      scope: "haloAutomations:read",
    });

  const canViewHaloSection =
    inAppAgentEnabled && (canViewReports || canViewAutomations);

  return {
    canViewChat,
    canViewReports,
    canViewAutomations,
    canViewHaloSection,
    defaultPathname: getDefaultHaloPathname({
      canViewChat,
      canViewReports,
      canViewAutomations,
    }),
  };
}
