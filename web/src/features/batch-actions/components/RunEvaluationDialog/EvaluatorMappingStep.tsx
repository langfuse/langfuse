/* eslint-disable no-nested-ternary */
import type { ReactNode } from "react";

import { Card, CardContent } from "@/src/components/ui/card";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { EvaluatorAssignmentsEditor } from "@/src/features/evals/v2/components/Rules/EvaluatorAssignmentsEditor/EvaluatorAssignmentsEditor";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import type { RuleEvaluatorOption } from "@/src/features/evals/v2/types/rules";
import {
  useRuleCostEstimate,
  type RuleCostEstimate,
} from "@/src/features/evals/v2/hooks/useRuleCostEstimate";

import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";

export function EvaluatorMappingStep({
  projectId,
  evaluatorOptions,
  isQueryLoading,
  isQueryError,
  queryErrorMessage,
  search,
  onSearchChange,
  sampleObject,
  costObservationCount,
}: {
  projectId: string;
  evaluatorOptions: RuleEvaluatorOption[];
  isQueryLoading: boolean;
  isQueryError: boolean;
  queryErrorMessage: string | undefined;
  search: string;
  onSearchChange: (value: string) => void;
  sampleObject: Record<string, unknown> | null;
  costObservationCount: number | null;
}) {
  if (costObservationCount == null) {
    return (
      <EvaluatorMappingEditor
        evaluatorOptions={evaluatorOptions}
        isQueryLoading={isQueryLoading}
        isQueryError={isQueryError}
        queryErrorMessage={queryErrorMessage}
        search={search}
        onSearchChange={onSearchChange}
        sampleObject={sampleObject}
        costEstimates={[]}
        estimatingEvaluatorIds={[]}
        footerTrailing={
          <p className="text-muted-foreground max-w-64 text-right text-xs">
            Cost estimate unavailable for experiment-scoped evaluations
          </p>
        }
        costError={false}
      />
    );
  }

  return (
    <EvaluatorMappingStepWithCosts
      projectId={projectId}
      evaluatorOptions={evaluatorOptions}
      isQueryLoading={isQueryLoading}
      isQueryError={isQueryError}
      queryErrorMessage={queryErrorMessage}
      search={search}
      onSearchChange={onSearchChange}
      sampleObject={sampleObject}
      costObservationCount={costObservationCount}
    />
  );
}

function EvaluatorMappingStepWithCosts({
  projectId,
  evaluatorOptions,
  isQueryLoading,
  isQueryError,
  queryErrorMessage,
  search,
  onSearchChange,
  sampleObject,
  costObservationCount,
}: {
  projectId: string;
  evaluatorOptions: RuleEvaluatorOption[];
  isQueryLoading: boolean;
  isQueryError: boolean;
  queryErrorMessage: string | undefined;
  search: string;
  onSearchChange: (value: string) => void;
  sampleObject: Record<string, unknown> | null;
  costObservationCount: number;
}) {
  const hasAssignments = useRuleSetupStore(
    (state) => state.assignments.length > 0,
  );
  const costEstimate = useRuleCostEstimate({
    projectId,
    matchingObservations: costObservationCount,
  });
  const availableEstimates = costEstimate.estimates.filter(
    (estimate) => estimate.estimatedCostUsd !== null,
  );
  const totalCostUsd = availableEstimates.reduce(
    (total, estimate) => total + (estimate.estimatedCostUsd ?? 0),
    0,
  );
  const footerTrailing = hasAssignments ? (
    <div className="w-48 border-t pt-2 text-right text-sm">
      {availableEstimates.length > 0 ? (
        <div>
          <div className="flex items-center justify-end gap-1.5">
            <p className="font-mono leading-none font-bold whitespace-nowrap tabular-nums">
              ≈{" "}
              {formatUsd(totalCostUsd, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </p>
            <InfoHint
              label="About total estimated LLM costs"
              content="Sum of the available LLM cost estimates for this run."
            />
          </div>
          <p className="text-muted-foreground text-xs whitespace-nowrap">
            estimated LLM costs for this run
          </p>
        </div>
      ) : costEstimate.status === "estimating" ? (
        <div className="bg-skeleton ml-auto h-5 w-28 rounded-md" />
      ) : (
        <div>
          <p className="font-mono font-bold">Unavailable</p>
          <p className="text-muted-foreground text-xs whitespace-nowrap">
            estimated LLM costs for this run
          </p>
        </div>
      )}
    </div>
  ) : null;

  return (
    <EvaluatorMappingEditor
      evaluatorOptions={evaluatorOptions}
      isQueryLoading={isQueryLoading}
      isQueryError={isQueryError}
      queryErrorMessage={queryErrorMessage}
      search={search}
      onSearchChange={onSearchChange}
      sampleObject={sampleObject}
      costEstimates={costEstimate.estimates}
      estimatingEvaluatorIds={costEstimate.estimatingEvaluatorIds}
      footerTrailing={footerTrailing}
      costError={costEstimate.status === "error" && hasAssignments}
    />
  );
}

function EvaluatorMappingEditor({
  evaluatorOptions,
  isQueryLoading,
  isQueryError,
  queryErrorMessage,
  search,
  onSearchChange,
  sampleObject,
  costEstimates,
  estimatingEvaluatorIds,
  footerTrailing,
  costError,
}: {
  evaluatorOptions: RuleEvaluatorOption[];
  isQueryLoading: boolean;
  isQueryError: boolean;
  queryErrorMessage: string | undefined;
  search: string;
  onSearchChange: (value: string) => void;
  sampleObject: Record<string, unknown> | null;
  costEstimates: RuleCostEstimate[];
  estimatingEvaluatorIds: string[];
  footerTrailing: ReactNode;
  costError: boolean;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {isQueryLoading ? (
          <p className="text-muted-foreground text-sm">Loading evaluators...</p>
        ) : isQueryError ? (
          <Card>
            <CardContent className="text-destructive p-4 text-sm">
              Failed to load evaluators: {queryErrorMessage}
            </CardContent>
          </Card>
        ) : (
          <>
            <EvaluatorAssignmentsEditor
              evaluatorOptions={evaluatorOptions}
              search={search}
              onSearchChange={onSearchChange}
              sampleObject={sampleObject}
              costEstimates={costEstimates}
              estimatingEvaluatorIds={estimatingEvaluatorIds}
              footerTrailing={footerTrailing}
              emptyActionLabel="Select evaluator"
              additionalActionLabel="Select another evaluator"
              emptyDescription="Select an evaluator to score this selection."
              sourceUnavailableMessage="No observation is available to validate JSON paths."
            />
            {costError ? (
              <p className="text-muted-foreground mt-2 text-xs">
                Cost estimates are temporarily unavailable.
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
