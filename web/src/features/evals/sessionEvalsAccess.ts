import { type Session } from "next-auth";
import { useSession } from "next-auth/react";
import { canViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { isInternalViewEnabled } from "@/src/features/feature-flags/utils";

export function belongsToSessionEvalsProject(
  user: Session["user"] | undefined,
): boolean {
  return (
    user?.organizations.some((organization) =>
      organization.projects.some(
        (project) => project.sessionEvalsEnabled === true,
      ),
    ) ?? false
  );
}

/**
 * Session evals need the trace evals gate, the project on the session evals
 * allowlist, and Internal view or the personal "Session evals" preview.
 */
export function canViewSessionEvals(
  session: Session | null,
  projectId: string | null | undefined,
): boolean {
  const project = session?.user?.organizations
    .flatMap((organization) => organization.projects)
    .find((candidate) => candidate.id === projectId);
  return (
    canViewTraceTranscriptsEvals(session, projectId) &&
    project?.sessionEvalsEnabled === true &&
    (isInternalViewEnabled(session) ||
      session?.user?.featureFlags.sessionTranscriptEvals === true)
  );
}

export function useCanViewSessionEvals(projectId: string) {
  return canViewSessionEvals(useSession().data, projectId);
}
