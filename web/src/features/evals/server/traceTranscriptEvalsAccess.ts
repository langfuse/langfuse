import { type Session } from "next-auth";
import { ForbiddenError } from "@langfuse/shared";

import { env } from "@/src/env.mjs";
import { canViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";

export function throwIfTraceTranscriptEvalsUnavailable(
  session: Session | null,
  projectId: string,
) {
  if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy") {
    throw new ForbiddenError(
      "Trace evaluators can't run on this deployment: it runs LANGFUSE_MIGRATION_V4_WRITE_MODE=legacy and does not write the events table they read. Use a legacy trace evaluator, or set the write mode to dual or events_only.",
    );
  }
  if (!canViewTraceTranscriptsEvals(session, projectId)) {
    throw new ForbiddenError(
      "Trace evaluations are not available for this project.",
    );
  }
}
