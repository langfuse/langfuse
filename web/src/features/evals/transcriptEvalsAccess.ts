import { type Session } from "next-auth";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { env } from "@/src/env.mjs";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

/** Visibility gate for every trace evals surface: Langfuse Cloud, and evaluator:read or evaluationRule:read. */
export function canViewTraceTranscriptsEvals(
  session: Session | null,
  projectId: string | null | undefined,
) {
  return (
    Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) &&
    !!projectId &&
    (hasProjectAccess({ session, projectId, scope: "evaluator:read" }) ||
      hasProjectAccess({ session, projectId, scope: "evaluationRule:read" }))
  );
}

export function useCanViewTraceTranscriptsEvals(projectId?: string) {
  const router = useRouter();
  const resolvedProjectId =
    projectId ??
    (typeof router?.query?.projectId === "string"
      ? router.query.projectId
      : undefined);
  return canViewTraceTranscriptsEvals(useSession().data, resolvedProjectId);
}
