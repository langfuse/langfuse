import { useCallback, type ComponentProps } from "react";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { EventsSearchBarRow } from "@/src/features/search-bar/components/EventsSearchBarRow";
import { AgentFilter } from "./AgentFilter";

type AgentSearchBarRowProps = ComponentProps<typeof EventsSearchBarRow> & {
  agentEnabled: boolean;
  dateRange: AbsoluteTimeRange;
  rangeToken: string;
  agentName: string | null;
  onAgentChange?: (name: string | null) => void;
  dropdownPlacement: "inline" | "header" | "none";
};

/** Search suggestions and the native dropdown share one authorized name owner. */
export function AgentSearchBarRow({
  agentEnabled,
  dateRange,
  rangeToken,
  agentName,
  onAgentChange,
  dropdownPlacement,
  observed,
  onRequestColumns,
  ...props
}: AgentSearchBarRowProps) {
  const requestColumns = useCallback(
    (columns: readonly string[]) => {
      const nativeColumns = columns.filter((column) => column !== "agentName");
      if (nativeColumns.length > 0) onRequestColumns?.(nativeColumns);
    },
    [onRequestColumns],
  );
  const fallback = (
    <EventsSearchBarRow
      {...props}
      observed={observed}
      onRequestColumns={onRequestColumns}
    />
  );
  if (!agentEnabled || !props.projectId || !onAgentChange) return fallback;

  return (
    <AgentFilter
      projectId={props.projectId}
      dateRange={dateRange}
      rangeToken={rangeToken}
      value={agentName}
      onValueChange={onAgentChange}
      fallback={fallback}
    >
      {({ control, observed: agentOptions }) => (
        <>
          {dropdownPlacement === "header" && (
            <PageHeaderControlsPortal>{control}</PageHeaderControlsPortal>
          )}
          {dropdownPlacement === "inline" && control}
          <EventsSearchBarRow
            {...props}
            observed={{ ...observed, agentName: agentOptions }}
            onRequestColumns={requestColumns}
          />
        </>
      )}
    </AgentFilter>
  );
}
