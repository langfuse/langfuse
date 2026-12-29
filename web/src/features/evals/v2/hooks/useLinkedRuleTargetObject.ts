import { isTranscriptTargetObject } from "@langfuse/shared";

import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";

/** The trace or session target of an evaluator's first linked rule, active rules first. */
export function useLinkedRuleTargetObject({
  projectId,
  evaluatorId,
}: {
  projectId: string;
  evaluatorId: string;
}) {
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const canReadRules = useHasProjectAccess({
    projectId,
    scope: "evaluationRule:read",
  });
  const enabled = Boolean(
    projectId && evaluatorId && traceEvalsAvailable && canReadRules,
  );
  const assignments = api.evalsV2.rules.listRulesForEvaluator.useQuery(
    { projectId, evaluatorId },
    {
      enabled,
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );

  const firstRule = (
    assignments.data?.find(({ evaluationRule }) => evaluationRule.enabled) ??
    assignments.data?.[0]
  )?.evaluationRule;

  return {
    isPending: enabled && assignments.isPending,
    linkedTargetObject:
      firstRule && isTranscriptTargetObject(firstRule.targetObject)
        ? firstRule.targetObject
        : undefined,
  };
}
