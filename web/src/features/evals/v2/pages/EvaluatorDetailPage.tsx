import { useRouter } from "next/router";
import type { EvalTemplateType } from "@langfuse/shared";
import { EvaluatorLoadErrorPage } from "@/src/features/evals/components/EvaluatorLoadErrorPage";
import { resolveEvaluatorDetailLoadState } from "@/src/features/evals/utils/evaluatorDetailLoadState";
import { EvaluatorSetupLoadingPage } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupLoadingPage/EvaluatorSetupLoadingPage";
import { targetForDefaultMapping } from "@/src/features/evals/v2/fns/evaluators/targetForDefaultMapping";
import { useLinkedRuleTargetObject } from "@/src/features/evals/v2/hooks/useLinkedRuleTargetObject";
import {
  api,
  shouldRetryResourceQuery,
  type RouterOutputs,
} from "@/src/utils/api";
import type { NormalizedEvaluatorDefinition } from "../server/evaluators/evaluatorTypes";
import { EvaluatorSetupPage } from "./EvaluatorSetupPage";

type EvaluatorVersionRow = RouterOutputs["evalsV2"]["get"]["versions"][number];

// Stored JSON columns are typed loosely; the setup page owns their parsing.
function toSetupDefinition(
  type: EvalTemplateType,
  latest: EvaluatorVersionRow,
): NormalizedEvaluatorDefinition {
  switch (type) {
    case "LLM_AS_JUDGE":
      return {
        type,
        promptMessages: latest.promptMessages!,
        provider: latest.provider,
        model: latest.model,
        modelParams: latest.modelParams,
        vars: latest.vars,
        variableMapping: latest.variableMapping,
        outputDefinition: latest.outputDefinition,
      } as NormalizedEvaluatorDefinition;
    case "DECISION_MODEL":
      return {
        type,
        questions: latest.questions,
        provider: latest.provider ?? "",
        model: latest.model ?? "",
        vars: latest.vars,
        variableMapping: latest.variableMapping,
      } as NormalizedEvaluatorDefinition;
    case "CODE":
      return {
        type,
        sourceCode: latest.sourceCode ?? "",
        sourceCodeLanguage: latest.sourceCodeLanguage ?? "TYPESCRIPT",
      };
    case "FACET":
      throw new Error("Facets are not shown as evaluators");
  }
}

export default function EvaluatorDetailPage() {
  const router = useRouter();
  const projectId = router.query.projectId as string;
  const evaluatorId = router.query.evaluatorId as string;
  const backHref = `/project/${projectId}/evals`;
  const evaluator = api.evalsV2.get.useQuery(
    { projectId, evaluatorId },
    {
      enabled: Boolean(projectId && evaluatorId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );

  const linkedRule = useLinkedRuleTargetObject({ projectId, evaluatorId });

  const loadState = resolveEvaluatorDetailLoadState({
    isPending: !router.isReady || evaluator.isPending,
    isError: evaluator.isError,
    hasData: Boolean(evaluator.data),
    isMissingEntity:
      !evaluator.data?.versions[0] || evaluator.data.type === "FACET",
    error: evaluator.error,
  });

  if (loadState.kind === "loading") {
    return <EvaluatorSetupLoadingPage mode="edit" projectId={projectId} />;
  }

  if (loadState.kind === "error") {
    return (
      <EvaluatorLoadErrorPage
        backHref={backHref}
        error={evaluator.error}
        isRetrying={evaluator.isFetching}
        onRetry={() => {
          evaluator.refetch();
        }}
      />
    );
  }

  if (
    loadState.kind === "not_found" ||
    !evaluator.data?.versions[0] ||
    evaluator.data.type === "FACET"
  ) {
    return <EvaluatorLoadErrorPage backHref={backHref} errorKind="not_found" />;
  }

  if (linkedRule.isPending) {
    return <EvaluatorSetupLoadingPage mode="edit" projectId={projectId} />;
  }

  const latest = evaluator.data.versions[0];
  const definition = toSetupDefinition(evaluator.data.type, latest);
  return (
    <EvaluatorSetupPage
      mode="edit"
      key={`${evaluator.data.id}-${latest.id}`}
      projectId={projectId}
      initialTargetObject={targetForDefaultMapping(
        definition,
        linkedRule.linkedTargetObject,
      )}
      refreshError={
        loadState.refreshError
          ? {
              error: loadState.refreshError,
              isRetrying: evaluator.isFetching,
              onRetry: () => {
                evaluator.refetch();
              },
            }
          : null
      }
      initialEvaluator={{
        id: evaluator.data.id,
        name: evaluator.data.name,
        description: evaluator.data.description,
        type: evaluator.data.type,
        definition,
        blockedAt: evaluator.data.blockedAt,
        blockReason: evaluator.data.blockReason,
        blockMessage: evaluator.data.blockMessage,
        sampleFilter: evaluator.data.sampleFilter,
      }}
    />
  );
}
