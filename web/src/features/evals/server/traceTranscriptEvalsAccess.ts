import { type Session } from "next-auth";
import { ForbiddenError } from "@langfuse/shared";

import { canViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";

export function throwIfTraceTranscriptEvalsUnavailable(
  session: Session | null,
  projectId: string,
) {
  if (!canViewTraceTranscriptsEvals(session, projectId)) {
    throw new ForbiddenError(
      "Trace evaluations are not available for this project.",
    );
  }
}
