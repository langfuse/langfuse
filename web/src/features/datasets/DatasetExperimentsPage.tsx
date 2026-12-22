/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { DatasetRunsTable } from "@/src/features/datasets/components/DatasetRunsTable";
import { api } from "@/src/utils/api";
import { DetailPageNav } from "@/src/features/navigate-detail-pages/DetailPageNav";
import { useState, useCallback } from "react";
import { FlaskConical, MoreVertical } from "@langfuse/icons";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { Button } from "@/src/components/ui/button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { CreateExperimentsForm } from "@/src/features/experiments/components/CreateExperimentsForm";
import { ExperimentLaunchStatus } from "@/src/features/experiments/components/ExperimentLaunchStatus";
import { useEvaluatorDefaults } from "@/src/features/experiments/hooks/useEvaluatorDefaults";
import { useExperimentEvaluatorData } from "@/src/features/experiments/hooks/useExperimentEvaluatorData";
import { useExperimentAccess } from "@/src/features/experiments/hooks/useExperimentAccess";
import { useExperimentLaunchStatus } from "@/src/features/experiments/hooks/useExperimentLaunchStatus";
import { singleRunToExperimentsUrl } from "@/src/features/experiments/utils/experimentUrlTranslation";
import { DatasetAnalytics } from "@/src/features/datasets/components/DatasetAnalytics";
import { RESOURCE_METRICS } from "@/src/features/dashboard/lib/score-analytics-utils";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import Page from "@/src/components/layouts/Page";
import {
  getDatasetTabs,
  DATASET_TABS,
} from "@/src/features/navigation/utils/dataset-tabs";
import { TemplateSelector } from "@/src/features/evals/components/TemplateSelector";
import {
  EvaluatorForm,
  useEvaluatorFormTemplate,
} from "@/src/features/evals/components/EvaluatorForm";
import useLocalStorage from "@/src/components/useLocalStorage";
import { getDatasetBreadcrumb } from "@/src/features/datasets/utils/getDatasetBreadcrumb";
import { default as ExperimentsTable } from "@/src/features/experiments/components/table/ExperimentsTable";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { DatasetActionMenu } from "@/src/features/datasets/components/DatasetActionMenu";

export default function DatasetExperimentsPage() {
  const route = useReadyRouteParams(["projectId", "datasetId"]);
  if (!route.ready) return <RouteParamsPendingFallback />;
  return (
    <DatasetExperimentsView
      projectId={route.params.projectId}
      datasetId={route.params.datasetId}
    />
  );
}

function DatasetExperimentsView({
  projectId,
  datasetId,
}: {
  projectId: string;
  datasetId: string;
}) {
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const [selectedMetrics, setSelectedMetrics] = useLocalStorage<string[]>(
    `${projectId}-${datasetId}-chart-metrics`,
    RESOURCE_METRICS.map((metric) => metric.key),
  );

  const [scoreOptions, setScoreOptions] = useState<
    {
      key: string;
      value: string;
    }[]
  >([]);

  const dataset = api.datasets.byId.useQuery(
    {
      datasetId,
      projectId,
    },
    { enabled: Boolean(projectId) && Boolean(datasetId) },
  );

  const hasReadAccess = useHasProjectAccess({
    projectId,
    scope: "evalJobExecution:read",
  });

  const hasExperimentWriteAccess = useHasProjectAccess({
    projectId,
    scope: "promptExperiments:CUD",
  });
  const { isExperimentsBetaActive, isInitializing } = useExperimentAccess();
  const experimentLaunch = useExperimentLaunchStatus(datasetId);

  const handleExperimentSuccess = async (data?: {
    success: boolean;
    datasetId: string;
    runId: string;
    runName: string;
  }) => {
    if (!data) return;

    if (isExperimentsBetaActive) {
      utils.experiments.all.invalidate();
      utils.experiments.countAll.invalidate();
      // The empty-window fallback is its own query, and a new run belongs in
      // it: without this it keeps serving its cached list.
      utils.experiments.mostRecent.invalidate();
    } else {
      utils.datasets.runsByDatasetId.invalidate();
      utils.datasets.baseRunDataByDatasetId.invalidate();
    }

    experimentLaunch.markStarted({
      label: "Experiment started",
      href: isExperimentsBetaActive
        ? singleRunToExperimentsUrl(projectId, data.runId)
        : `/project/${projectId}/datasets/${data.datasetId}/compare?runs=${data.runId}`,
    });
  };

  const handleRemoteExperimentSuccess = () => {
    experimentLaunch.markStarted({
      label: "Remote experiment started",
    });
  };

  const hasEvaluationRuleReadAccess = useHasProjectAccess({
    projectId,
    scope: "evaluationRule:read",
  });

  const hasEvaluationRuleWriteAccess = useHasProjectAccess({
    projectId,
    scope: "evaluationRule:CUD",
  });

  const hasEvaluatorReadAccess = useHasProjectAccess({
    projectId,
    scope: "evaluator:read",
  });

  const evalTemplates = api.evals.latestTemplates.useQuery(
    { projectId },
    {
      enabled:
        !isExperimentsBetaActive &&
        hasEvaluatorReadAccess &&
        Boolean(projectId),
    },
  );

  const evaluators = api.evals.jobConfigsByTarget.useQuery(
    { projectId, targetObject: ["dataset", "experiment"] },
    {
      enabled:
        !isExperimentsBetaActive && hasEvaluationRuleReadAccess && !!datasetId,
    },
  );

  const { createDefaultEvaluator } = useEvaluatorDefaults();

  const {
    selectedEvaluatorData,
    showEvaluatorForm,
    handleConfigureEvaluator,
    handleCloseEvaluatorForm,
    handleEvaluatorSuccess,
    handleSelectEvaluator,
  } = useExperimentEvaluatorData({
    datasetId,
    createDefaultEvaluator,
    evaluatorsData: evaluators.data,
    evalTemplatesData: evalTemplates.data,
    refetchEvaluators: evaluators.refetch,
  });
  const evalTemplate = useEvaluatorFormTemplate({
    evalTemplates: evalTemplates.data?.templates ?? [],
    evalTemplate: selectedEvaluatorData?.evaluator.evalTemplate,
    templateId: selectedEvaluatorData?.templateId,
  });
  // Callback for preprocessing evaluator form values
  // For experiment evaluators, we only run on new data (not historic)
  const preprocessFormValues = useCallback((values: any) => values, []);

  const breadcrumb = getDatasetBreadcrumb(
    projectId,
    datasetId,
    dataset.data?.name,
  );

  if (isInitializing) {
    return <div className="bg-skeleton h-full w-full rounded-md" />;
  }

  const renderRunExperimentTrigger = (
    openDialogFrom: (opener: HTMLElement) => void,
  ) => {
    if (experimentLaunch.status.kind === "started") {
      return (
        <ExperimentLaunchStatus
          ref={experimentLaunch.setStatusRef}
          label={experimentLaunch.status.label}
          href={experimentLaunch.status.href}
          onDismiss={experimentLaunch.dismiss}
          onPauseReset={experimentLaunch.onPauseReset}
          onResumeReset={experimentLaunch.onResumeReset}
        />
      );
    }

    if (!hasExperimentWriteAccess) {
      return (
        <DisabledActionTooltip label="You don't have permission to run experiments">
          <Button disabled>
            <FlaskConical size="base" color="default" />
            <span className="ml-2 hidden md:block">Run experiment</span>
          </Button>
        </DisabledActionTooltip>
      );
    }

    return (
      <Button
        ref={experimentLaunch.setTriggerRef}
        onClick={(event) => {
          capture("dataset_run:new_form_open");
          openDialogFrom(event.currentTarget);
        }}
      >
        <FlaskConical size="base" color="default" />
        <span className="ml-2 hidden md:block">Run experiment</span>
      </Button>
    );
  };

  const runExperimentControl = (
    <DialogController
      renderDialog={({ closeDialog }) => (
        <DialogContent
          className="max-h-[90vh] max-w-3xl overflow-y-auto"
          onCloseAutoFocus={experimentLaunch.onDialogCloseAutoFocus}
        >
          <CreateExperimentsForm
            key={`create-experiment-form-${datasetId}`}
            projectId={projectId}
            setFormOpen={(open) => {
              if (!open) closeDialog();
            }}
            defaultValues={{
              datasetId,
            }}
            handleExperimentSuccess={async (data) => {
              closeDialog();
              await handleExperimentSuccess(data);
            }}
            onRemoteExperimentSuccess={() => {
              closeDialog();
              handleRemoteExperimentSuccess();
            }}
            showSDKRunInfoPage
          />
        </DialogContent>
      )}
    >
      {({ openDialogFrom }) => renderRunExperimentTrigger(openDialogFrom)}
    </DialogController>
  );

  if (isExperimentsBetaActive) {
    return (
      <Page
        headerProps={{
          title: dataset.data?.name ?? "",
          itemType: "DATASET",
          breadcrumb,
          tabsProps: {
            tabs: getDatasetTabs(projectId, datasetId),
            activeTab: DATASET_TABS.EXPERIMENTS,
          },
          actionButtonsRight: runExperimentControl,
        }}
      >
        <ExperimentsTable
          projectId={projectId}
          fixedFilter={[
            {
              column: "experimentDatasetId",
              type: "stringOptions",
              operator: "any of",
              value: [datasetId],
            },
          ]}
          sessionFilterContextId={`dataset-${datasetId}`}
        />
      </Page>
    );
  }

  return (
    <Page
      headerProps={{
        title: dataset.data?.name ?? "",
        itemType: "DATASET",
        breadcrumb,
        help: dataset.data?.description
          ? {
              description: dataset.data.description,
            }
          : undefined,
        tabsProps: {
          tabs: getDatasetTabs(projectId, datasetId),
          activeTab: DATASET_TABS.EXPERIMENTS,
        },
        actionButtonsRight: (
          <>
            {runExperimentControl}

            {hasEvaluationRuleReadAccess && hasEvaluatorReadAccess ? (
              <div className="w-fit">
                <TemplateSelector
                  projectId={projectId}
                  datasetId={datasetId}
                  evalTemplates={evalTemplates.data?.templates ?? []}
                  onConfigureTemplate={handleConfigureEvaluator}
                  onSelectEvaluator={handleSelectEvaluator}
                  disabled={!hasEvaluationRuleWriteAccess}
                />
              </div>
            ) : null}

            <DatasetAnalytics
              key="dataset-analytics"
              scoreOptions={scoreOptions}
              selectedMetrics={selectedMetrics}
              setSelectedMetrics={setSelectedMetrics}
            />

            <DetailPageNav
              currentId={datasetId}
              path={(entry) =>
                `/project/${projectId}/datasets/${entry.id}/experiments`
              }
              listKey="datasets"
            />
            <DatasetActionMenu
              projectId={projectId}
              datasetId={datasetId}
              datasetName={dataset.data?.name ?? ""}
              datasetDescription={dataset.data?.description ?? undefined}
              datasetMetadata={dataset.data?.metadata}
              datasetInputSchema={dataset.data?.inputSchema ?? undefined}
              datasetExpectedOutputSchema={
                dataset.data?.expectedOutputSchema ?? undefined
              }
              manageEvaluatorsHref={
                hasReadAccess
                  ? `/project/${projectId}/evals?target=dataset`
                  : undefined
              }
            >
              {({ getTriggerProps }) => (
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Dataset actions"
                  {...getTriggerProps()}
                >
                  <MoreVertical size="base" color="default" />
                </Button>
              )}
            </DatasetActionMenu>
          </>
        ),
      }}
    >
      <DatasetRunsTable
        projectId={projectId}
        datasetId={datasetId}
        selectedMetrics={selectedMetrics}
        setScoreOptions={setScoreOptions}
      />
      {/* Dialog for configuring evaluators */}
      {selectedEvaluatorData && evalTemplate && (
        <Dialog
          open={showEvaluatorForm}
          onOpenChange={(open) => {
            if (!open) {
              handleCloseEvaluatorForm();
            }
          }}
        >
          <DialogContent className="max-h-[90vh] max-w-(--breakpoint-md) overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {selectedEvaluatorData.evaluator.id ? "Edit" : "Configure"}{" "}
                Evaluator
              </DialogTitle>
            </DialogHeader>
            <EvaluatorForm
              useDialog={true}
              projectId={projectId}
              evalTemplate={evalTemplate}
              existingEvaluator={selectedEvaluatorData.evaluator}
              mode={selectedEvaluatorData.evaluator.id ? "edit" : "create"}
              hideTargetSection={!selectedEvaluatorData.evaluator.id}
              onFormSuccess={handleEvaluatorSuccess}
              preprocessFormValues={preprocessFormValues}
            />
          </DialogContent>
        </Dialog>
      )}
    </Page>
  );
}
