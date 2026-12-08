import { type Session } from "next-auth";
import { useSession } from "next-auth/react";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

/** Visibility gate for every trace evals surface: evaluator:read or evaluationRule:read. */
export function canViewTraceTranscriptsEvals(
  session: Session | null,
  projectId: string | null | undefined,
) {
  // Legacy deployments never write the events table trace rules run on.
  if (session?.environment.v4WriteMode === "legacy") return false;
  return (
    !!projectId &&
    (hasProjectAccess({ session, projectId, scope: "evaluator:read" }) ||
      hasProjectAccess({ session, projectId, scope: "evaluationRule:read" }))
  );
}

export function useCanViewTraceTranscriptsEvals(projectId: string) {
  return canViewTraceTranscriptsEvals(useSession().data, projectId);
}
