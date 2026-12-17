import {
  useCallback,
  useEffect,
  type ComponentProps,
  type ReactNode,
} from "react";
import { type AbsoluteTimeRange, type AgentScope } from "@langfuse/shared";
import { EventsSearchBarRow } from "@/src/features/search-bar/components/EventsSearchBarRow";
import { agentScopeFromSelection } from "../lib/agentScope";
import { AgentFilter } from "./AgentFilter";

export type AgentNamesState = { names: string[]; loading: boolean };

type AgentSearchBarRowProps = ComponentProps<typeof EventsSearchBarRow> & {
  agentEnabled: boolean;
  dateRange: AbsoluteTimeRange;
  rangeToken: string;
  agentScope?: AgentScope;
  onAgentScopeChange?: (scope: AgentScope | undefined) => void;
  /** Receives the exact names so the filter sidebar offers the same ones. */
  onAgentNames?: (state: AgentNamesState) => void;
};

/** Search suggestions and the sidebar facet share one authorized name owner. */
export function AgentSearchBarRow({
  agentEnabled,
  dateRange,
  rangeToken,
  agentScope,
  onAgentScopeChange,
  onAgentNames,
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
      {({ observed: agentOptions, loading }) => (
        <AgentNamesReporter
          names={agentOptions}
          loading={loading}
          onChange={onAgentNames}
        >
          <EventsSearchBarRow
            {...props}
            observed={{ ...observed, agentName: agentOptions }}
            onRequestColumns={requestColumns}
          />
        </AgentNamesReporter>
      )}
    </AgentFilter>
  );
}

/** The receiver keeps its previous state when nothing changed. */
function AgentNamesReporter({
  names,
  loading,
  onChange,
  children,
}: {
  names: Array<{ value: string }>;
  loading: boolean;
  onChange?: (state: AgentNamesState) => void;
  children: ReactNode;
}) {
  useEffect(() => {
    onChange?.({ names: names.map((option) => option.value), loading });
  }, [names, loading, onChange]);
  return children;
}
