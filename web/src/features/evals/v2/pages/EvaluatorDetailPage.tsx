import { useRouter } from "next/router";
import type { EvalTemplateType } from "@langfuse/shared";
import { ErrorPage } from "@/src/components/ErrorPage";
import { EvaluatorSetupLoadingPage } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupLoadingPage/EvaluatorSetupLoadingPage";
import { useEvaluatorInitialTargetObject } from "@/src/features/evals/v2/hooks/useEvaluatorInitialTargetObject";
import {
  api,
  shouldRetryResourceQuery,
  type APIError,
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

function EvaluatorNotFoundPage({ projectId }: { projectId: string }) {
  return (
    <ErrorPage
      title="Evaluator not found"
      message="This evaluator doesn't exist or has been deleted."
      additionalButton={{
        label: "Back to evaluators",
        variant: "primary",
        href: `/project/${projectId}/evals`,
      }}
    />
  );
}

function EvaluatorLoadErrorPage({
  projectId,
  error,
  isRetrying,
  onRetry,
}: {
  projectId: string;
  error: APIError;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  const httpStatus = error.data?.httpStatus;
  const code = error.data?.code;

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    code === "UNAUTHORIZED" ||
    code === "FORBIDDEN"
  ) {
    return (
      <ErrorPage
        title="Access denied"
        message="You don't have access to this evaluator."
        additionalButton={{
          label: "Back to evaluators",
          variant: "secondary",
          href: `/project/${projectId}/evals`,
        }}
      />
    );
  }

  if (httpStatus === 404 || code === "NOT_FOUND") {
    return <EvaluatorNotFoundPage projectId={projectId} />;
  }

  return (
    <ErrorPage
      title="Couldn't load evaluator"
      message="Something went wrong while loading this evaluator. Please try again."
      additionalButtons={[
        {
          label: "Retry",
          variant: "primary",
          isLoading: isRetrying,
          onClick: onRetry,
        },
        {
          label: "Back to evaluators",
          variant: "secondary",
          href: `/project/${projectId}/evals`,
        },
      ]}
    />
  );
}

export default function EvaluatorDetailPage() {
  const router = useRouter();
  const projectId = router.query.projectId as string;
  const evaluatorId = router.query.evaluatorId as string;
  const evaluator = api.evalsV2.get.useQuery(
    { projectId, evaluatorId },
    {
      enabled: Boolean(projectId && evaluatorId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );

  const target = useEvaluatorInitialTargetObject({
    projectId,
    evaluatorId,
    evaluatorType: evaluator.data?.type,
  });

  if (!router.isReady || evaluator.isPending) {
    return <EvaluatorSetupLoadingPage mode="edit" projectId={projectId} />;
  }

  if (evaluator.isError) {
    return (
      <EvaluatorLoadErrorPage
        projectId={projectId}
        error={evaluator.error}
        isRetrying={evaluator.isFetching}
        onRetry={() => {
          evaluator.refetch();
        }}
      />
    );
  }

  if (!evaluator.data?.versions[0] || evaluator.data.type === "FACET") {
    return <EvaluatorNotFoundPage projectId={projectId} />;
  }

  if (target.isPending) {
    return <EvaluatorSetupLoadingPage mode="edit" projectId={projectId} />;
  }

  const latest = evaluator.data.versions[0];
  const definition = toSetupDefinition(evaluator.data.type, latest);
  return (
    <EvaluatorSetupPage
      mode="edit"
      key={`${evaluator.data.id}-${latest.id}`}
      projectId={projectId}
      initialTargetObject={target.initialTargetObject}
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
