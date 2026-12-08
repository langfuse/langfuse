import { type Session } from "next-auth";
import { useSession } from "next-auth/react";
import { env } from "@/src/env.mjs";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

/** Visibility gate for every trace evals surface: Langfuse Cloud, and evaluator:read or evaluationRule:read. */
export function canViewTraceTranscriptsEvals(
  session: Session | null,
  projectId: string | null | undefined,
) {
  // Legacy deployments never write the events table trace rules run on.
  if (session?.environment.v4WriteMode === "legacy") return false;
  return (
    Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) &&
    !!projectId &&
    (hasProjectAccess({ session, projectId, scope: "evaluator:read" }) ||
      hasProjectAccess({ session, projectId, scope: "evaluationRule:read" }))
  );
}

export function useCanViewTraceTranscriptsEvals(projectId: string) {
  return canViewTraceTranscriptsEvals(useSession().data, projectId);
}
