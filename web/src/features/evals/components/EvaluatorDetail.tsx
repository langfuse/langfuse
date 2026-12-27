import * as React from "react";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";
import { useRouter } from "next/router";
import { EvaluatorLoadErrorPage } from "@/src/features/evals/components/EvaluatorLoadErrorPage";
import { EvaluatorRefreshErrorBanner } from "@/src/features/evals/components/EvaluatorRefreshErrorBanner";
import { resolveEvaluatorDetailLoadState } from "@/src/features/evals/utils/evaluatorDetailLoadState";
import EvalLogTable from "@/src/features/evals/components/EvalLogTable";
import { StatusBadge } from "@/src/components/ui/StatusBadge/StatusBadge";
import { DetailPageNav } from "@/src/features/navigate-detail-pages/DetailPageNav";
import Page from "@/src/components/layouts/Page";
import { LevelCountsDisplay } from "@/src/components/LevelCountsDisplay";
import { generateJobExecutionCounts } from "@/src/features/evals/utils/job-execution-utils";
import { EvaluatorPausedCallout } from "@/src/features/evals/components/EvaluatorPausedCallout";
import {
  type EvalTargetObject,
  validateEvaluatorFiltersForTarget,
} from "@langfuse/shared";
import { useLazyEvaluatorExecutionCounts } from "@/src/features/evals/hooks/useLazyEvaluatorExecutionCounts";
import { useEvalCapabilities } from "@/src/features/evals/hooks/useEvalCapabilities";
import { isLegacyEvalTarget } from "@/src/features/evals/utils/typeHelpers";
import { Banner } from "@/src/components/design-system/Banner/Banner";

export const EvaluatorDetail = () => {
  const router = useRouter();
  const projectId = router.query.projectId as string;
  const evaluatorId = router.query.evaluatorId as string;

  // get the current template by id
  const evaluator = api.evals.configById.useQuery(
    {
      projectId: projectId,
      id: evaluatorId,
    },
    {
      enabled: Boolean(projectId && evaluatorId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );

  const lazyExecutionCounts = useLazyEvaluatorExecutionCounts({
    projectId,
    evaluatorId,
    evaluator: evaluator.data,
  });
  const { allowLegacy } = useEvalCapabilities(projectId);
  const filterValidation = React.useMemo(() => {
    if (!evaluator.data) {
      return null;
    }

    return validateEvaluatorFiltersForTarget({
      targetObject: evaluator.data.targetObject as EvalTargetObject,
      filter: evaluator.data.filter,
    });
  }, [evaluator.data]);

  // get all templates for the current template name
  const allTemplates = api.evals.allTemplatesForName.useQuery(
    {
      projectId: projectId,
      name: evaluator.data?.evalTemplate?.name ?? "",
    },
    {
      enabled: Boolean(evaluator.data?.evalTemplate?.name),
    },
  );

  const backHref = `/project/${projectId}/evals/legacy`;
  const loadState = resolveEvaluatorDetailLoadState({
    isPending: evaluator.isPending,
    isError: evaluator.isError,
    hasData: Boolean(evaluator.data),
    isMissingEntity: evaluator.data?.evalTemplate === null,
    error: evaluator.error,
  });

  if (loadState.kind === "loading") {
    return <div className="p-3">Loading...</div>;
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
    !evaluator.data ||
    evaluator.data.evalTemplate === null
  ) {
    return <EvaluatorLoadErrorPage backHref={backHref} errorKind="not_found" />;
  }

  if (allTemplates.isLoading || !allTemplates.data) {
    return <div className="p-3">Loading...</div>;
  }

  const existingEvaluator =
    evaluator.data && evaluator.data.evalTemplate
      ? {
          ...evaluator.data,
          evalTemplate: evaluator.data.evalTemplate,
        }
      : undefined;
  const displayStatus =
    lazyExecutionCounts.displayStatus ?? evaluator.data.displayStatus;
  const shouldRenderExecutionCounts =
    lazyExecutionCounts.isLoading ||
    (lazyExecutionCounts.jobExecutionCounts?.length ?? 0) > 0;

  return (
    <Page
      headerProps={{
        title: evaluator.data
          ? `${evaluator.data.scoreName}: ${evaluator.data.id}`
          : "Loading...",
        itemType: "EVALUATOR",
        breadcrumb: [
          {
            name: "LLM-as-a-Judge Evaluators",
            href: `/project/${router.query.projectId as string}/evals/legacy`,
          },
        ],

        actionButtonsRight: (
          <>
            {shouldRenderExecutionCounts && (
              <div className="bg-muted-gray flex min-h-6 min-w-24 flex-col items-center justify-center rounded-md px-2">
                <LevelCountsDisplay
                  counts={generateJobExecutionCounts(
                    lazyExecutionCounts.jobExecutionCounts,
                  )}
                  isLoading={lazyExecutionCounts.isLoading}
                />
              </div>
            )}
            <StatusBadge type={displayStatus.toLowerCase()} isLive />

            {evaluator.data && (
              <DetailPageNav
                key="nav"
                currentId={encodeURIComponent(evaluator.data.id)}
                path={(entry) =>
                  `/project/${projectId}/evals/legacy/${encodeURIComponent(entry.id)}`
                }
                listKey="evals"
              />
            )}
          </>
        ),
      }}
    >
      {existingEvaluator && (
        <div className="flex h-full flex-col overflow-hidden">
          {loadState.refreshError && (
            <div className="mx-3 mt-3">
              <EvaluatorRefreshErrorBanner
                error={loadState.refreshError}
                isRetrying={evaluator.isFetching}
                onRetry={() => {
                  evaluator.refetch();
                }}
              />
            </div>
          )}
          {filterValidation && !filterValidation.isValid && (
            <div className="mx-3 mt-3">
              <Banner variant="error" title="Unsupported filters">
                This evaluator contains deprecated or unsupported filters. The
                filters must be removed. Until the filters are removed, the
                evaluator is paused and will not be run.
              </Banner>
            </div>
          )}
          {existingEvaluator.blockedAt && (
            <div className="mx-3 mt-3">
              <EvaluatorPausedCallout
                projectId={projectId}
                evalConfig={existingEvaluator}
                blockedAt={existingEvaluator.blockedAt}
                allowReactivation={
                  allowLegacy ||
                  !isLegacyEvalTarget(existingEvaluator.targetObject)
                }
              />
            </div>
          )}
          <EvalLogTable
            projectId={projectId}
            jobConfigurationId={existingEvaluator.id}
          />
        </div>
      )}
    </Page>
  );
};
