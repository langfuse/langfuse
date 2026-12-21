/* eslint-disable no-nested-ternary, @repo/component-file-structure, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { TRPCClientError } from "@trpc/client";
import { useStore } from "zustand";
import {
  type BatchActionQuery,
  type BatchEvalSourceTable,
  BatchEvalSourceTable as SourceTable,
  extractVariables,
  getEvalTargetObjectFromSourceTable,
  observationVariableMappingList,
} from "@langfuse/shared";
import {
  api,
  reportTrpcErrorWithoutToast,
  sendAsPostOption,
} from "@/src/utils/api";
import { formatTrpcZodValidationDescription } from "@/src/utils/trpcValidationError";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { Button } from "@/src/components/ui/button";
import { ErrorBanner } from "@/src/components/design-system/ErrorBanner/ErrorBanner";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { type QueuedEvaluationSummary } from "@/src/features/batch-actions/components/QueuedEvaluationStatus";
import { ChevronLeft, SquareArrowOutUpRight, Plus } from "@langfuse/icons";
import {
  EvaluatorSelectionStep,
  type BatchEvaluator,
} from "./EvaluatorSelectionStep";
import { EvaluatorMappingStep } from "./EvaluatorMappingStep";
import { ConfirmationStep } from "./ConfirmationStep";
import {
  buildQueryWithSelectedIds,
  getBatchEvalCostObservationCount,
  getCreateEvaluatorHref,
  hasCompleteBatchEvalMappings,
} from "./utils";
import { BATCH_EVAL_EVALUATOR_LIMIT } from "@/src/features/batch-actions/validation";
import { buildSelectedSampleObject } from "@/src/features/evals/v2/fns/evaluatorTesting/buildSelectedSampleObject";
import {
  createRuleSetupStore,
  findUnreadableAssignments,
} from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { RuleSetupStoreProvider } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import { coverEvaluatorPromptVariables } from "@/src/features/evals/v2/fns/variableMapping/coverEvaluatorPromptVariables";
import { prepareModernRuleVariableMapping } from "@/src/features/evals/v2/fns/variableMapping/prepareModernRuleVariableMapping";
import { useDebounce } from "@/src/hooks/useDebounce";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { useTargetMismatchCapture } from "@/src/features/evals/v2/hooks/useTargetMismatchCapture";

type RunEvaluationDialogProps = {
  projectId: string;
  selectedObservationIds: string[];
  query: BatchActionQuery;
  selectAll: boolean;
  totalCount: number;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  onSuccess: (summary?: QueuedEvaluationSummary) => void;
  experimentCount?: number;
  exampleObservation?: {
    id: string;
    traceId: string;
    startTime?: Date;
  };
  sourceTable?: BatchEvalSourceTable;
};

type DialogStep = "select-evaluator" | "confirm";

const GENERIC_TRPC_TITLES =
  /^(bad request|forbidden|not found|precondition failed|internal server error)$/i;

const GENERIC_EVALUATION_ERROR = "Couldn't start evaluation. Please try again.";

function formatRunEvaluationError(error: unknown): string {
  if (error instanceof TRPCClientError) {
    const validationMessage = formatTrpcZodValidationDescription(error);
    if (validationMessage) {
      return validationMessage.replace(/\n+/g, "; ");
    }

    const code =
      typeof error.data?.code === "string" ? error.data.code : undefined;
    const httpStatus =
      typeof error.data?.httpStatus === "number"
        ? error.data.httpStatus
        : undefined;

    if (code === "FORBIDDEN" || httpStatus === 403) {
      return "You don't have permission to run evaluations.";
    }

    const trimmed = error.message.trim();
    if (
      trimmed.length > 0 &&
      !GENERIC_TRPC_TITLES.test(trimmed) &&
      !trimmed.startsWith("[")
    ) {
      return trimmed.replace(/!+$/, "");
    }

    return GENERIC_EVALUATION_ERROR;
  }

  if (error instanceof Error) {
    const trimmed = error.message.trim();
    if (trimmed.length > 0 && !GENERIC_TRPC_TITLES.test(trimmed)) {
      return trimmed.replace(/!+$/, "");
    }
  }

  return GENERIC_EVALUATION_ERROR;
}

export function RunEvaluationDialog(props: RunEvaluationDialogProps) {
  const {
    projectId,
    selectedObservationIds,
    query,
    selectAll,
    totalCount,
    sourceTable = SourceTable.EVENTS,
  } = props;

  const capture = useEvalCapture();
  const [step, setStep] = useState<DialogStep>("select-evaluator");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [selectedEvaluators, setSelectedEvaluators] = useState<
    BatchEvaluator[]
  >([]);
  const [evaluatorSearchQuery, setEvaluatorSearchQuery] = useState("");
  const [mappingSearch, setMappingSearch] = useState("");
  const [mappingSearchQuery, setMappingSearchQuery] = useState("");
  const debouncedMappingSearch = useDebounce(setMappingSearchQuery, 300, false);
  const [ruleSetupStore] = useState(() =>
    createRuleSetupStore({
      name: "Batch evaluation",
      filter: [],
      sampling: 1,
      assignments: [],
    }),
  );
  const mappingAssignments = useStore(
    ruleSetupStore,
    (state) => state.assignments,
  );
  const unreadableEvaluator = useStore(
    ruleSetupStore,
    (state) => findUnreadableAssignments(state)[0]?.evaluatorName ?? null,
  );
  useTargetMismatchCapture({
    store: ruleSetupStore,
    surface: "batch_run",
    targetObject: getEvalTargetObjectFromSourceTable(sourceTable),
  });

  const forceV3Query = api.v4Transition.forceV3Experience.useQuery(
    { projectId },
    {
      enabled: Boolean(projectId),
      staleTime: Infinity,
      meta: { silentAllErrors: true },
    },
  );
  const forceV3Experience = forceV3Query.data === true;
  const isExperiencePending = forceV3Query.isPending;
  const isExperienceError = forceV3Query.isError;
  const showMappingEditor =
    !isExperiencePending && !isExperienceError && !forceV3Experience;

  const evaluatorsQuery = api.evalsV2.options.useQuery(
    {
      projectId,
      limit: BATCH_EVAL_EVALUATOR_LIMIT,
      excludeLegacyEvaluators: true,
      search:
        showMappingEditor && mappingSearchQuery.trim()
          ? mappingSearchQuery.trim()
          : undefined,
    },
    {
      placeholderData: (previousData) => previousData,
      meta: { silentAllErrors: true },
    },
  );

  const runEvaluationMutation =
    api.batchAction.runEvaluation.create.useMutation({
      onError: (error) => {
        reportTrpcErrorWithoutToast(error, "evals");
        setSubmitError(formatRunEvaluationError(error));
      },
    });

  const displayCount = selectAll ? totalCount : selectedObservationIds.length;
  const isExperimentsSource = sourceTable === SourceTable.EXPERIMENTS;
  const scopeLabel =
    sourceTable === SourceTable.EVENTS ? "observation" : "experiment item";
  const experimentItemsExperimentCount =
    sourceTable === SourceTable.EXPERIMENT_ITEMS
      ? (props.experimentCount ?? 0)
      : 0;

  const previewQuery = api.events.batchIO.useQuery(
    {
      projectId,
      observations: [
        {
          id: props.exampleObservation?.id as string,
          traceId: props.exampleObservation?.traceId as string,
        },
      ],
      minStartTime: props.exampleObservation?.startTime as Date,
      maxStartTime: props.exampleObservation?.startTime as Date,
      truncated: false,
      includeToolCalls: true,
    },
    {
      ...sendAsPostOption,
      enabled: Boolean(
        props.exampleObservation?.id &&
        props.exampleObservation?.traceId &&
        props.exampleObservation?.startTime,
      ),
      meta: { silentAllErrors: true },
    },
  );

  const eligibleEvaluators = useMemo(
    () =>
      (evaluatorsQuery.data ?? [])
        .filter((evaluator) => evaluator.blockedAt === null)
        .map((evaluator): BatchEvaluator => ({
          id: evaluator.id,
          scoreName: evaluator.name,
          variableMapping:
            observationVariableMappingList.safeParse(
              evaluator.latestVersion?.variableMapping,
            ).data ?? [],
          prompt: evaluator.latestVersion?.prompt ?? null,
        })),
    [evaluatorsQuery.data],
  );

  const evaluatorOptions = useMemo(
    () =>
      (evaluatorsQuery.data ?? [])
        .filter((evaluator) => evaluator.blockedAt === null)
        .map((evaluator) => {
          const prepared = prepareModernRuleVariableMapping(
            evaluator.latestVersion?.variableMapping,
            evaluator.type,
          );
          const requiredVariables =
            evaluator.type === "CODE"
              ? []
              : extractVariables(evaluator.latestVersion?.prompt ?? "");

          return {
            id: evaluator.id,
            name: evaluator.name,
            type: evaluator.type,
            updatedAt: evaluator.updatedAt,
            createdByUser: evaluator.createdByUser,
            defaultVariableMapping: coverEvaluatorPromptVariables(
              prepared.defaultVariableMapping,
              requiredVariables,
            ),
            initialVariableMapping: prepared.initialVariableMapping,
            requiredVariables,
          };
        }),
    [evaluatorsQuery.data],
  );

  const selectedEvaluatorIds = useMemo(
    () => selectedEvaluators.map((evaluator) => evaluator.id),
    [selectedEvaluators],
  );

  const sampleObject = buildSelectedSampleObject({
    observation: props.exampleObservation?.id ? props.exampleObservation : null,
    eventDetails: previewQuery.data?.[0],
  });

  const selectedCount = showMappingEditor
    ? mappingAssignments.length
    : selectedEvaluators.length;
  const mappingsComplete = hasCompleteBatchEvalMappings(mappingAssignments);
  const costObservationCount = getBatchEvalCostObservationCount({
    displayCount,
    sourceTable,
  });
  const mappingRunDisabledReason = (() => {
    if (selectedCount === 0) {
      return "Select at least one evaluator.";
    }
    if (unreadableEvaluator !== null) {
      return `Map every variable of ${unreadableEvaluator} to observation fields before running.`;
    }
    if (mappingsComplete) {
      return null;
    }
    return "Map every evaluator variable to a source column before running.";
  })();

  const toggleEvaluatorSelection = (evaluatorId: string) => {
    setSelectedEvaluators((previous) => {
      if (previous.some((evaluator) => evaluator.id === evaluatorId)) {
        return previous.filter((evaluator) => evaluator.id !== evaluatorId);
      }
      const evaluator = eligibleEvaluators.find(
        (candidate) => candidate.id === evaluatorId,
      );
      return evaluator ? [...previous, evaluator] : previous;
    });
  };

  const onSubmit = async () => {
    if (selectedCount === 0) {
      return;
    }
    if (
      showMappingEditor &&
      (unreadableEvaluator !== null || !mappingsComplete)
    ) {
      return;
    }

    const finalQuery = buildQueryWithSelectedIds({
      query,
      selectAll,
      selectedObservationIds,
    });
    const evaluatorIds = showMappingEditor
      ? mappingAssignments.map((assignment) => assignment.evaluatorId)
      : selectedEvaluators.map((evaluator) => evaluator.id);
    const evaluatorMappings = showMappingEditor
      ? mappingAssignments.map((assignment) => ({
          evaluatorId: assignment.evaluatorId,
          variableMapping: assignment.variableMapping,
        }))
      : undefined;
    const mappingOverrideCount = (evaluatorMappings ?? []).filter(
      (mapping) => mapping.variableMapping !== null,
    ).length;

    setSubmitError(null);

    try {
      await runEvaluationMutation.mutateAsync({
        projectId,
        query: finalQuery,
        evaluatorIds,
        sourceTable,
        evalVersion: "v2",
        ...(evaluatorMappings ? { evaluatorMappings } : {}),
      });
    } catch {
      return;
    }

    capture("batch_eval:run", {
      evaluatorCount: evaluatorIds.length,
      mappingOverrideCount,
      sourceTable,
      isForceV3Experience: forceV3Experience,
      isV4: true,
    });

    props.onSuccess({
      itemCount: displayCount,
      evaluatorCount: evaluatorIds.length,
      sourceTable,
      ...(experimentItemsExperimentCount > 0
        ? { experimentCount: experimentItemsExperimentCount }
        : {}),
    });
    props.onClose();
  };

  const createEvaluatorHref = getCreateEvaluatorHref({
    projectId,
    forceV3Experience,
  });

  return (
    <RuleSetupStoreProvider store={ruleSetupStore}>
      <Dialog
        open
        onOpenChange={(open) =>
          !open && !runEvaluationMutation.isPending && props.onClose()
        }
      >
        <DialogContent
          {...(showMappingEditor ? { size: "lg" as const } : {})}
          onCloseAutoFocus={props.onCloseAutoFocus}
          className={
            showMappingEditor
              ? "flex max-h-[85vh] min-h-[38vh] flex-col"
              : "flex max-h-[62vh] min-h-[38vh] max-w-2xl flex-col"
          }
        >
          <DialogHeader>
            <DialogTitle>
              {isExperimentsSource
                ? `Evaluate items from ${displayCount} experiment${displayCount === 1 ? "" : "s"}`
                : sourceTable === SourceTable.EXPERIMENT_ITEMS
                  ? `Evaluate up to ${displayCount} experiment item${displayCount === 1 ? "" : "s"} across ${experimentItemsExperimentCount} experiment${experimentItemsExperimentCount === 1 ? "" : "s"}`
                  : `Evaluate ${displayCount} ${scopeLabel}${displayCount === 1 ? "" : "s"}`}
            </DialogTitle>
            <DialogDescription>
              {step === "confirm"
                ? "Review your evaluation configuration before running."
                : showMappingEditor
                  ? "Select evaluators and review their variable mappings."
                  : "Select one or more evaluators."}
            </DialogDescription>
          </DialogHeader>

          <DialogBody
            className={
              showMappingEditor
                ? "min-h-0 flex-1 overflow-y-auto"
                : "flex-1 overflow-hidden"
            }
          >
            {isExperiencePending ? (
              <div className="bg-skeleton h-20 w-full rounded-md" />
            ) : isExperienceError ? (
              <ErrorBanner
                message="Couldn't load evaluation settings"
                description="Retry to load the right evaluator setup for this project."
                onRetry={() => {
                  forceV3Query.refetch();
                }}
                isRetrying={forceV3Query.isFetching}
              />
            ) : step === "select-evaluator" ? (
              <>
                {previewQuery.isError ? (
                  <InlineErrorState
                    message="Couldn't load sample observation preview"
                    onRetry={() => {
                      previewQuery.refetch();
                    }}
                    isRetrying={previewQuery.isFetching}
                  />
                ) : null}
                {showMappingEditor ? (
                  <EvaluatorMappingStep
                    projectId={projectId}
                    evaluatorOptions={evaluatorOptions}
                    isQueryLoading={evaluatorsQuery.isLoading}
                    isQueryError={evaluatorsQuery.isError}
                    queryErrorMessage={evaluatorsQuery.error?.message}
                    search={mappingSearch}
                    onSearchChange={(value) => {
                      setMappingSearch(value);
                      debouncedMappingSearch(value);
                    }}
                    sampleObject={sampleObject}
                    costObservationCount={costObservationCount}
                  />
                ) : (
                  <EvaluatorSelectionStep
                    eligibleEvaluators={eligibleEvaluators}
                    selectedEvaluators={selectedEvaluators}
                    isQueryLoading={evaluatorsQuery.isLoading}
                    isQueryError={evaluatorsQuery.isError}
                    queryErrorMessage={evaluatorsQuery.error?.message}
                    previewObservation={previewQuery.data?.[0]}
                    isPreviewLoading={previewQuery.isLoading}
                    selectedEvaluatorIds={selectedEvaluatorIds}
                    evaluatorSearchQuery={evaluatorSearchQuery}
                    onSearchQueryChange={setEvaluatorSearchQuery}
                    onToggleEvaluator={toggleEvaluatorSelection}
                  />
                )}
              </>
            ) : (
              <ConfirmationStep
                projectId={projectId}
                displayCount={displayCount}
                evaluators={selectedEvaluators.map((evaluator) => ({
                  id: evaluator.id,
                  name: evaluator.scoreName,
                }))}
                hideCount={sourceTable !== SourceTable.EVENTS}
                sourceTable={sourceTable}
              />
            )}
          </DialogBody>

          <DialogFooter className="flex flex-col gap-2 sm:flex-col">
            <FormError
              id="run-evaluation-submit-error"
              message={submitError}
              announce
            />
            <div className="flex w-full items-center justify-between gap-2">
              {step === "confirm" ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setSubmitError(null);
                    setStep("select-evaluator");
                  }}
                  disabled={runEvaluationMutation.isPending}
                >
                  <ChevronLeft
                    size="base"
                    color="default"
                    __rawClassName="mr-1"
                  />
                  Back
                </Button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                {step !== "confirm" ? (
                  <CreateEvaluatorButton
                    href={createEvaluatorHref}
                    onClick={() => {
                      // The legacy (v3) editor is not part of the onboarding funnel.
                      if (forceV3Experience) return;
                      capture("eval:onboarding_started", {
                        entryPoint: "batch_evaluation",
                      });
                    }}
                  />
                ) : null}
                {showMappingEditor ? (
                  <MappingRunButton
                    disabledReason={mappingRunDisabledReason}
                    selectedCount={selectedCount}
                    loading={runEvaluationMutation.isPending}
                    onClick={onSubmit}
                  />
                ) : step === "select-evaluator" ? (
                  <Button
                    onClick={() => {
                      setSubmitError(null);
                      setStep("confirm");
                    }}
                    disabled={
                      isExperiencePending ||
                      isExperienceError ||
                      selectedCount === 0
                    }
                  >
                    Continue{" "}
                    {selectedCount > 0
                      ? `with ${selectedCount} evaluator(s)`
                      : null}
                  </Button>
                ) : (
                  <Button
                    onClick={onSubmit}
                    loading={runEvaluationMutation.isPending}
                  >
                    Run Evaluation
                  </Button>
                )}
              </div>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </RuleSetupStoreProvider>
  );
}

function CreateEvaluatorButton({
  href,
  onClick,
}: {
  href: string;
  onClick: () => void;
}) {
  return (
    <Button variant="secondary" className="gap-1.5" asChild>
      <Link
        href={href}
        onClick={onClick}
        target="_blank"
        rel="noreferrer"
        aria-label="Create new Evaluator (opens in a new tab)"
      >
        <Plus size="base" aria-hidden="true" />
        Create new Evaluator
        <SquareArrowOutUpRight size="base" aria-hidden="true" />
      </Link>
    </Button>
  );
}

function MappingRunButton({
  disabledReason,
  selectedCount,
  loading,
  onClick,
}: {
  disabledReason: string | null;
  selectedCount: number;
  loading: boolean;
  onClick: () => void;
}) {
  const button = (
    <Button
      onClick={onClick}
      disabled={Boolean(disabledReason)}
      loading={loading}
      className={disabledReason ? "pointer-events-none" : undefined}
    >
      Run Evaluation
      {selectedCount > 0 ? ` with ${selectedCount} evaluator(s)` : null}
    </Button>
  );

  if (!disabledReason) {
    return button;
  }

  return (
    <Tooltip label={disabledReason} hoverableContent={false}>
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="inline-flex cursor-not-allowed"
          tabIndex={0}
        >
          {button}
        </span>
      )}
    </Tooltip>
  );
}
