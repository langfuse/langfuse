import { type Session } from "next-auth";
import { ForbiddenError } from "@langfuse/shared";

import { canViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";

export function throwIfSessionEvalsUnavailable(
  session: Session | null,
  projectId: string,
) {
  if (!canViewSessionEvals(session, projectId)) {
    throw new ForbiddenError(
      "Session evaluations are not available for this project.",
    );
  }
}
