import { useSession } from "next-auth/react";

import { canViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
import { canViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import type { CodeEvalContractScope } from "@/src/features/evals/utils/code-eval-template-starter-examples";

/** The widest target the code evaluator editor documents for this project. */
export function useCodeEvalContractScope(
  projectId: string,
): CodeEvalContractScope {
  const session = useSession().data;
  if (canViewSessionEvals(session, projectId)) return "session";
  return canViewTraceTranscriptsEvals(session, projectId)
    ? "trace"
    : "observation";
}
