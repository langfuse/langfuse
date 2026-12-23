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
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { type QueuedEvaluationSummary } from "@/src/features/batch-actions/components/QueuedEvaluationStatus";
import { SquareArrowOutUpRight, Plus } from "@langfuse/icons";
import { EvaluatorMappingStep } from "./EvaluatorMappingStep";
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
  const [submitError, setSubmitError] = useState<string | null>(null);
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

  const evaluatorsQuery = api.evalsV2.options.useQuery(
    {
      projectId,
      limit: BATCH_EVAL_EVALUATOR_LIMIT,
      excludeLegacyEvaluators: true,
      search: mappingSearchQuery.trim() ? mappingSearchQuery.trim() : undefined,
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

  const sampleObject = buildSelectedSampleObject({
    observation: props.exampleObservation?.id ? props.exampleObservation : null,
    eventDetails: previewQuery.data?.[0],
  });

  const selectedCount = mappingAssignments.length;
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

  const onSubmit = async () => {
    if (
      selectedCount === 0 ||
      unreadableEvaluator !== null ||
      !mappingsComplete
    ) {
      return;
    }

    const finalQuery = buildQueryWithSelectedIds({
      query,
      selectAll,
      selectedObservationIds,
    });
    const evaluatorIds = mappingAssignments.map(
      (assignment) => assignment.evaluatorId,
    );
    const evaluatorMappings = mappingAssignments.map((assignment) => ({
      evaluatorId: assignment.evaluatorId,
      variableMapping: assignment.variableMapping,
    }));
    const mappingOverrideCount = evaluatorMappings.filter(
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
        evaluatorMappings,
      });
    } catch {
      return;
    }

    capture("batch_eval:run", {
      evaluatorCount: evaluatorIds.length,
      mappingOverrideCount,
      sourceTable,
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

  const createEvaluatorHref = getCreateEvaluatorHref(projectId);

  return (
    <RuleSetupStoreProvider store={ruleSetupStore}>
      <Dialog
        open
        onOpenChange={(open) =>
          !open && !runEvaluationMutation.isPending && props.onClose()
        }
      >
        <DialogContent
          size="lg"
          onCloseAutoFocus={props.onCloseAutoFocus}
          className="flex max-h-[85vh] min-h-[38vh] flex-col"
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
              Select evaluators and review their variable mappings.
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="min-h-0 flex-1 overflow-y-auto">
            {previewQuery.isError ? (
              <InlineErrorState
                message="Couldn't load sample observation preview"
                onRetry={() => {
                  previewQuery.refetch();
                }}
                isRetrying={previewQuery.isFetching}
              />
            ) : null}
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
          </DialogBody>

          <DialogFooter className="flex flex-col gap-2 sm:flex-col">
            <FormError
              id="run-evaluation-submit-error"
              message={submitError}
              announce
            />
            <div className="flex w-full items-center justify-between gap-2">
              <div />
              <div className="flex items-center gap-2">
                <CreateEvaluatorButton
                  href={createEvaluatorHref}
                  onClick={() => {
                    capture("eval:onboarding_started", {
                      entryPoint: "batch_evaluation",
                    });
                  }}
                />
                <MappingRunButton
                  disabledReason={mappingRunDisabledReason}
                  selectedCount={selectedCount}
                  loading={runEvaluationMutation.isPending}
                  onClick={onSubmit}
                />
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
