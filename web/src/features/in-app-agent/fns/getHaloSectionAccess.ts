import type { Session } from "next-auth";
import type { Entitlement } from "@langfuse/shared";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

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
    internalFeaturesEnabled &&
    session?.user?.featureFlags?.reports === true &&
    hasProjectAccess({
      session,
      projectId,
      scope: "reports:read",
    });

  const canViewAutomations =
    projectId !== undefined &&
    internalFeaturesEnabled &&
    inAppAgentEnabled &&
    hasProjectAccess({
      session,
      projectId,
      scope: "haloAutomations:read",
    });

  return {
    canViewChat,
    canViewReports,
    canViewAutomations,
    canViewHaloSection: canViewReports || canViewAutomations,
  };
}
