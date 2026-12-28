import { type ComponentProps } from "react";
import { type AgentScope } from "@langfuse/shared";
import { DataTableControls } from "@/src/components/table/data-table-controls";
import { isAgentScopeColumn } from "../lib/agentSearch";
import { withAgentSidebarFilters } from "../lib/agentSidebarFacets";
import { useAgentNames } from "./AgentNamesProvider";

type AgentSidebarControlsProps = ComponentProps<typeof DataTableControls> & {
  agentScope: AgentScope | undefined;
  onAgentScopeChange?: (scope: AgentScope | undefined) => void;
};

/** The filter sidebar, with the request's agent scope as two facets of its own. */
export function AgentSidebarControls({
  agentScope,
  onAgentScopeChange,
  queryFilter,
  blockedColumnReason,
  ...props
}: AgentSidebarControlsProps) {
  const names = useAgentNames();
  if (!names || !onAgentScopeChange)
    return (
      <DataTableControls
        {...props}
        queryFilter={queryFilter}
        blockedColumnReason={blockedColumnReason}
      />
    );
  return (
    <DataTableControls
      {...props}
      queryFilter={withAgentSidebarFilters(queryFilter, {
        scope: agentScope,
        names,
        onScopeChange: onAgentScopeChange,
      })}
      // The scope travels on the request, so no surface drops it.
      blockedColumnReason={
        blockedColumnReason &&
        ((column) =>
          isAgentScopeColumn(column) ? null : blockedColumnReason(column))
      }
    />
  );
}
