import { type AgentScope } from "@langfuse/shared";
import { type QueryFilter } from "@/src/components/table/data-table-controls";
import { type UIFilter } from "@/src/features/filters/hooks/useSidebarFilterState";
import {
  AGENT_NAMES_UNAVAILABLE,
  type AgentNameLookup,
} from "../hooks/useAgentNameLookup";
import { AGENT_FIELD, RUN_FIELD } from "./agentSearch";
import { agentScopeFromSelection } from "./agentScope";

type CategoricalUIFilter = Extract<UIFilter, { type: "categorical" }>;
type AgentFacetNames = Pick<
  AgentNameLookup,
  | "linkableNames"
  | "loading"
  | "failed"
  | "refreshing"
  | "accessDenied"
  | "retry"
>;

const RUN_OPTION = "True";
const NO_COUNTS: Map<string, number> = new Map();

/** The facets holding a value in this scope. */
export const activeAgentFacetColumns = (scope: AgentScope | undefined) => [
  ...(scope?.name ? [AGENT_FIELD] : []),
  ...(scope?.requireRun ? [RUN_FIELD] : []),
];

/** The filter sidebar's view of the request scope: one agent, and runs only. */
function buildAgentSidebarFilters({
  scope,
  names: lookup,
  expanded,
  onScopeChange,
}: {
  scope: AgentScope | undefined;
  names: AgentFacetNames;
  expanded: readonly string[];
  onScopeChange: (scope: AgentScope | undefined) => void;
}): CategoricalUIFilter[] {
  const name = scope?.name ?? null;
  const requireRun = scope?.requireRun === true;
  const names = lookup.linkableNames;
  const setName = (next: string | null) =>
    onScopeChange(agentScopeFromSelection(next, requireRun));
  const setRequireRun = (next: boolean) =>
    onScopeChange(agentScopeFromSelection(name, next));

  return [
    {
      type: "categorical",
      column: AGENT_FIELD,
      label: "Agent name",
      value: name ? [name] : [],
      options: name && !names.includes(name) ? [name, ...names] : names,
      counts: NO_COUNTS,
      operator: name ? "any of" : undefined,
      loading: lookup.loading,
      hasLoadError: lookup.failed,
      isRetrying: lookup.refreshing,
      onRetry: lookup.retry,
      expanded: expanded.includes(AGENT_FIELD),
      isActive: name !== null,
      isDisabled: lookup.accessDenied,
      disabledReason: lookup.accessDenied ? AGENT_NAMES_UNAVAILABLE : undefined,
      noCapture: true,
      // Checking another agent replaces the current one.
      onChange: (values) =>
        setName(values.find((value) => value !== name) ?? null),
      onOnlyChange: (value) => setName(value === name ? null : value),
      onReset: () => setName(null),
    },
    {
      type: "categorical",
      column: RUN_FIELD,
      label: "Is agent run",
      value: requireRun ? [RUN_OPTION] : [],
      options: [RUN_OPTION],
      counts: NO_COUNTS,
      operator: requireRun ? "any of" : undefined,
      loading: false,
      expanded: expanded.includes(RUN_FIELD),
      isActive: requireRun,
      isDisabled: false,
      onChange: (values) => setRequireRun(values.includes(RUN_OPTION)),
      onOnlyChange: () => setRequireRun(!requireRun),
      onReset: () => setRequireRun(false),
    },
  ];
}

/** Adds the scope's two facets after Type and folds the scope into Clear all. */
export function withAgentSidebarFilters(
  queryFilter: QueryFilter,
  agent: {
    scope: AgentScope | undefined;
    names: AgentFacetNames;
    onScopeChange: (scope: AgentScope | undefined) => void;
  },
): QueryFilter {
  const typeIndex = queryFilter.filters.findIndex(
    (filter) => filter.column === "type",
  );
  const at = typeIndex === -1 ? queryFilter.filters.length : typeIndex + 1;
  return {
    ...queryFilter,
    filters: [
      ...queryFilter.filters.slice(0, at),
      ...buildAgentSidebarFilters({
        ...agent,
        expanded: queryFilter.expanded,
      }),
      ...queryFilter.filters.slice(at),
    ],
    isFiltered: queryFilter.isFiltered || Boolean(agent.scope),
    clearAll: () => {
      queryFilter.clearAll();
      agent.onScopeChange(undefined);
    },
  };
}
