import { useMemo } from "react";
import ObservationsEventsTable from "@/src/features/events/components/EventsTable";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { type ViewBlock } from "@/src/features/views/definition/schema";
import {
  filterTemplatesReady,
  resolveFilters,
} from "@/src/features/views/data/requests";
import { useViewRuntime } from "@/src/features/views/runtime";
import { BlockFrame } from "@/src/features/views/blocks/BlockFrame";

/** The product observations table, scoped by the block filters and the page. */
export function EventsTableBlock({
  block,
  actions,
}: {
  block: Extract<ViewBlock, { kind: "eventsTable" }>;
  actions?: DataCardActions;
}) {
  const { projectId, params, filterValues, timeRange } = useViewRuntime();
  const ready = filterTemplatesReady(block.filters, params);
  const filterState = useMemo(
    () => [
      ...resolveFilters(block.filters, params),
      ...(block.filterSource ? (filterValues[block.filterSource] ?? []) : []),
    ],
    [block.filters, block.filterSource, params, filterValues],
  );
  const dateRange = useMemo(
    () => ({ from: timeRange.from, to: timeRange.to }),
    [timeRange.from, timeRange.to],
  );
  return (
    <BlockFrame title={block.title} actions={actions} scroll={false}>
      {ready ? (
        <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-md border">
          <ObservationsEventsTable
            projectId={projectId}
            externalFilterState={filterState}
            externalDateRange={dateRange}
            isolateTableState
            allowAiFilters={false}
            showFilterSidebar={false}
            showAllEnvironments
          />
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          Waiting for the page parameter.
        </p>
      )}
    </BlockFrame>
  );
}
