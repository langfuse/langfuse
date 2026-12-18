import { useId, useMemo } from "react";
import type { CellContext } from "@tanstack/react-table";
import { Star } from "@langfuse/icons";
import { EvalTargetObject, type FilterState } from "@langfuse/shared";

import { Radio } from "@/src/components/design-system/Radio/Radio";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import {
  SampleObservationSelectorBase,
  type SampleObservation,
} from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";
import { EVALUATOR_FIELD_REGISTRY } from "@/src/features/evals/v2/constants/evaluatorSearchRegistry";

type EvaluatorSampleSelectionColumnMeta = {
  selectionGroupName: string;
  selectedObservationId: string | null;
  onSelect: (observation: SampleObservation | null) => void;
};

function EvaluatorSampleColumnHeader() {
  return (
    <div className="flex w-full justify-center">
      <Star aria-hidden="true" size="base" />
      <span className="sr-only">Sample</span>
    </div>
  );
}

function EvaluatorSampleSelectionCell({
  row,
  column,
}: CellContext<SampleObservation, unknown>) {
  const { selectionGroupName, selectedObservationId, onSelect } = column
    .columnDef.meta as EvaluatorSampleSelectionColumnMeta;
  const observation = row.original;
  const inputId = `sample-selection-${selectionGroupName}-${observation.id}`;

  return (
    <label
      className="flex h-full w-full cursor-pointer items-center justify-center px-2"
      htmlFor={inputId}
      onClick={(event) => event.stopPropagation()}
    >
      <Radio
        id={inputId}
        name={selectionGroupName}
        checked={selectedObservationId === observation.id}
        aria-label={`Use ${observation.name ?? observation.id} as sample`}
        onChange={() => onSelect(observation)}
      />
    </label>
  );
}

const preserveObservedOptions: Parameters<
  typeof SampleObservationSelectorBase
>[0]["mapObservedOptions"] = (observed) => observed;

/** Keeps the selection while it still matches, otherwise picks the first match. */
export const resolveSelection: Parameters<
  typeof SampleObservationSelectorBase
>[0]["resolveSelection"] = (observations, selectedObservationId) => {
  const selectedObservationMatches = observations.some(
    (observation) => observation.id === selectedObservationId,
  );
  return (selectedObservationId === null && observations.length > 0) ||
    (selectedObservationId !== null && !selectedObservationMatches)
    ? (observations[0] ?? null)
    : undefined;
};

export function EvaluatorSampleObservationSelector({
  projectId,
  timeRange,
  selectedObservationId,
  filterState,
  onFilterStateChange,
  onSelect,
  onOpenTrace,
}: {
  projectId: string;
  timeRange: AbsoluteTimeRange | null;
  selectedObservationId: string | null;
  filterState: FilterState;
  onFilterStateChange: (filters: FilterState) => void;
  onSelect: (observation: SampleObservation | null) => void;
  onOpenTrace: (observation: SampleObservation) => void;
}) {
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const selectionGroupName = useId();
  const leadingColumns = useMemo<LangfuseColumnDef<SampleObservation>[]>(
    () => [
      {
        accessorKey: "sample",
        id: "sample",
        header: EvaluatorSampleColumnHeader,
        headerBlock: true,
        headerLabel: "Sample",
        size: 72,
        enableHiding: false,
        isFixedPosition: true,
        isPinnedLeft: true,
        cellPadding: "none",
        meta: {
          selectionGroupName,
          selectedObservationId,
          onSelect,
        } satisfies EvaluatorSampleSelectionColumnMeta,
        cell: EvaluatorSampleSelectionCell,
      },
    ],
    [onSelect, selectedObservationId, selectionGroupName],
  );

  return (
    <SampleObservationSelectorBase
      projectId={projectId}
      timeRange={timeRange}
      filterState={filterState}
      onFilterStateChange={onFilterStateChange}
      previewFilters={filterState}
      tableName="evaluator-sample-observations"
      registry={EVALUATOR_FIELD_REGISTRY}
      selectedObservationId={selectedObservationId}
      onSelect={onSelect}
      onOpenTrace={onOpenTrace}
      leadingColumns={leadingColumns}
      resolveSelection={resolveSelection}
      getRowClassName={(observation) =>
        observation.id === selectedObservationId ? "bg-muted/50" : ""
      }
      filterDescription="Filter the observations to a representative sample for testing this evaluator."
      filterTooltip="These filters control which observations you can pick to test with."
      matchingDescription="Select an observation to test the evaluator and verify the variable mapping."
      matchingTooltip="Observations matching the current filters and global time range."
      formatCount={(count) =>
        `${formatNumber(count, { notation: "compact" })} ${count === 1 ? "match" : "matches"}`
      }
      mapObservedOptions={preserveObservedOptions}
      samplePresentation={traceEvalsAvailable ? "detail" : "table"}
      targetObject={EvalTargetObject.EVENT}
    />
  );
}
