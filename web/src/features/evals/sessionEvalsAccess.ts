import { type Session } from "next-auth";
import { useSession } from "next-auth/react";
import { env } from "@/src/env.mjs";
import { canViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";

/** Session evals need Langfuse Cloud and the trace evals gate. */
export function canViewSessionEvals(
  session: Session | null,
  projectId: string | null | undefined,
): boolean {
  return (
    Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) &&
    canViewTraceTranscriptsEvals(session, projectId)
  );
}

export function useCanViewSessionEvals(projectId: string) {
  return canViewSessionEvals(useSession().data, projectId);
}
