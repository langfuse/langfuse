import { useCallback, type ComponentProps } from "react";
import { EventsSearchBarRow } from "@/src/features/search-bar/components/EventsSearchBarRow";
import { isAgentScopeColumn } from "../lib/agentSearch";
import { useAgentNames } from "./AgentNamesProvider";

/** The search bar row, suggesting the table's authorized agent names. */
export function AgentSearchBarRow({
  observed,
  onRequestColumns,
  ...props
}: ComponentProps<typeof EventsSearchBarRow>) {
  const names = useAgentNames();
  const requestColumns = useCallback(
    (columns: readonly string[]) => {
      const nativeColumns = columns.filter(
        (column) => !isAgentScopeColumn(column),
      );
      if (nativeColumns.length > 0) onRequestColumns?.(nativeColumns);
    },
    [onRequestColumns],
  );
  if (!names)
    return (
      <EventsSearchBarRow
        {...props}
        observed={observed}
        onRequestColumns={onRequestColumns}
      />
    );
  return (
    <EventsSearchBarRow
      {...props}
      observed={{
        ...observed,
        agentName: names.linkableNames.map((value) => ({ value })),
      }}
      onRequestColumns={requestColumns}
    />
  );
}
