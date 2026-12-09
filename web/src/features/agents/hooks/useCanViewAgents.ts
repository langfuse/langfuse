import { useSession } from "next-auth/react";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { canViewAgents } from "../agentsAccess";

export function useCanViewAgents(projectId: string | null | undefined) {
  const { data: session } = useSession();
  const internalFeaturesEnabled = useInternalFeaturesEnabled();
  return internalFeaturesEnabled && canViewAgents(session, projectId);
}
