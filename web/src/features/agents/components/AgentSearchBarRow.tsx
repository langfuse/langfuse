import { useCallback, type ComponentProps } from "react";
import { type AbsoluteTimeRange, type AgentScope } from "@langfuse/shared";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { EventsSearchBarRow } from "@/src/features/search-bar/components/EventsSearchBarRow";
import { agentScopeFromSelection } from "../lib/agentScope";
import { AgentFilter } from "./AgentFilter";

type AgentSearchBarRowProps = ComponentProps<typeof EventsSearchBarRow> & {
  agentEnabled: boolean;
  dateRange: AbsoluteTimeRange;
  rangeToken: string;
  agentScope?: AgentScope;
  onAgentScopeChange?: (scope: AgentScope | undefined) => void;
  dropdownPlacement: "inline" | "header" | "none";
};

/** Search suggestions and the native dropdown share one authorized name owner. */
export function AgentSearchBarRow({
  agentEnabled,
  dateRange,
  rangeToken,
  agentScope,
  onAgentScopeChange,
  dropdownPlacement,
  observed,
  onRequestColumns,
  ...props
}: AgentSearchBarRowProps) {
  const requestColumns = useCallback(
    (columns: readonly string[]) => {
      const nativeColumns = columns.filter(
        (column) =>
          column !== "agentName" &&
          column !== "isAgentRun" &&
          column !== "requireAgentRun",
      );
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
  if (!agentEnabled || !props.projectId || !onAgentScopeChange) return fallback;

  return (
    <AgentFilter
      projectId={props.projectId}
      dateRange={dateRange}
      rangeToken={rangeToken}
      value={agentScope?.name ?? null}
      onValueChange={(name) =>
        onAgentScopeChange(
          agentScopeFromSelection(name, agentScope?.requireRun),
        )
      }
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
