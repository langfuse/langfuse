import { useEffect } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";
import { shouldDiscardAgentNames } from "../agentsAccess";
import { useCanViewAgents } from "./useCanViewAgents";
import { clearAgentNameSnapshots } from "../lib/nameSnapshot";

/** Discard browser-persisted names only after access loss is resolved. */
export function useAgentAccess(projectId: string) {
  const router = useRouter();
  const { status } = useSession();
  const allowed = useCanViewAgents(projectId);
  useEffect(() => {
    if (
      shouldDiscardAgentNames({
        status,
        ready: router.isReady,
        projectId,
        allowed,
      })
    )
      clearAgentNameSnapshots();
  }, [router.isReady, projectId, status, allowed]);
  return allowed;
}
