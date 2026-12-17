import { type AgentScope } from "@langfuse/shared";
import { type UIFilter } from "@/src/features/filters/hooks/useSidebarFilterState";
import { agentScopeFromSelection } from "./agentScope";

type CategoricalUIFilter = Extract<UIFilter, { type: "categorical" }>;

export const AGENT_NAME_FACET = "agentName";
export const AGENT_RUN_FACET = "isAgentRun";
const RUN_OPTION = "True";
const NO_COUNTS: Map<string, number> = new Map();

/** The filter sidebar's view of the request scope: one agent, and runs only. */
export function buildAgentSidebarFilters({
  scope,
  names,
  loading,
  expanded,
  onScopeChange,
}: {
  scope: AgentScope | undefined;
  names: readonly string[];
  loading: boolean;
  expanded: readonly string[];
  onScopeChange: (scope: AgentScope | undefined) => void;
}): CategoricalUIFilter[] {
  const name = scope?.name ?? null;
  const requireRun = scope?.requireRun === true;
  const setName = (next: string | null) =>
    onScopeChange(agentScopeFromSelection(next, requireRun));
  const setRequireRun = (next: boolean) =>
    onScopeChange(agentScopeFromSelection(name, next));

  return [
    {
      type: "categorical",
      column: AGENT_NAME_FACET,
      label: "Agent name",
      value: name ? [name] : [],
      options: name && !names.includes(name) ? [name, ...names] : [...names],
      counts: NO_COUNTS,
      operator: name ? "any of" : undefined,
      loading,
      expanded: expanded.includes(AGENT_NAME_FACET),
      isActive: name !== null,
      isDisabled: false,
      // Checking another agent replaces the current one.
      onChange: (values) =>
        setName(values.find((value) => value !== name) ?? null),
      onOnlyChange: (value) => setName(value === name ? null : value),
      onReset: () => setName(null),
    },
    {
      type: "categorical",
      column: AGENT_RUN_FACET,
      label: "Is agent run",
      value: requireRun ? [RUN_OPTION] : [],
      options: [RUN_OPTION],
      counts: NO_COUNTS,
      operator: requireRun ? "any of" : undefined,
      loading: false,
      expanded: expanded.includes(AGENT_RUN_FACET),
      isActive: requireRun,
      isDisabled: false,
      onChange: (values) => setRequireRun(values.includes(RUN_OPTION)),
      onOnlyChange: () => setRequireRun(!requireRun),
      onReset: () => setRequireRun(false),
    },
  ];
}
