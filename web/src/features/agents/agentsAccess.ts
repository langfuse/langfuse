import { type Session } from "next-auth";
import { useSession } from "next-auth/react";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import {
  hasInternalAccess,
  isInternalViewEnabled,
} from "@/src/features/feature-flags/utils";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

/** Internal eligibility never grants project access. */
export function canViewAgents(
  session: Session | null | undefined,
  projectId: string | null | undefined,
) {
  const project = session?.user?.organizations
    .flatMap((organization) => organization.projects)
    .find((candidate) => candidate.id === projectId);
  return (
    !!session &&
    !!projectId &&
    !!project &&
    hasInternalAccess({
      email: session.user?.email,
      isExperimentalFeaturesEnabled: false,
    }) &&
    isInternalViewEnabled(session) &&
    session.user?.v4BetaEnabled === true &&
    session.environment.v4WriteMode !== "legacy" &&
    project.forceV3Experience !== true &&
    hasProjectAccess({ session, projectId, scope: "traces:read" })
  );
}

export function useCanViewAgents(projectId: string | null | undefined) {
  const { data: session } = useSession();
  const internalFeaturesEnabled = useInternalFeaturesEnabled();
  return internalFeaturesEnabled && canViewAgents(session, projectId);
}
