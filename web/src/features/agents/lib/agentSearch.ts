import { type FilterState } from "@langfuse/shared";
import {
  createFieldRegistry,
  type FieldRegistry,
} from "@/src/features/search-bar/lib/fields";
import { chartSearchFieldReason } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { MAX_AGENT_NAME_QUERY_LENGTH } from "./agentLinks";

export const AGENT_FIELD = "agentName";
export const RUN_FIELD = "isAgentRun";
const RUN_COLUMNS = new Set([RUN_FIELD, "requireAgentRun"]);

/** The scope's virtual columns, which no native table stores. */
export const isAgentScopeColumn = (column: string) =>
  column === AGENT_FIELD || RUN_COLUMNS.has(column);
const SCOPE_ERROR =
  "Use one exact agentName value; negation and multiple agents are not supported.";

/** Scope travels on the request, separate from ordinary chart filters. */
export function agentChartSearchFieldReason(
  name: string,
  registry: FieldRegistry,
  filter?: Parameters<typeof chartSearchFieldReason>[2],
) {
  const field = registry.resolveField(name);
  return field?.type === "field" &&
    (field.field.id === AGENT_FIELD || field.field.id === RUN_FIELD)
    ? null
    : chartSearchFieldReason(name, registry, filter);
}

function agentScopeErrors(filters: FilterState): string[] {
  const agents = filters.filter((filter) => filter.column === AGENT_FIELD);
  if (agents.length === 0) return [];
  const [agent] = agents;
  if (
    agents.length !== 1 ||
    agent.type !== "stringOptions" ||
    agent.operator !== "any of" ||
    agent.value.length !== 1 ||
    agent.value[0].length === 0
  )
    return [SCOPE_ERROR];
  if (encodeURIComponent(agent.value[0]).length > MAX_AGENT_NAME_QUERY_LENGTH)
    return ["This agent name is too long to preserve in a link."];
  return [];
}

/** Adds the host-owned scope only to an authorized native Tracing registry. */
export function withAgentSearchField(registry: FieldRegistry): FieldRegistry {
  const scopedRegistry = withAgentRunSearchField(registry);
  return createFieldRegistry({
    ...scopedRegistry,
    fields: [
      ...scopedRegistry.fields,
      {
        id: AGENT_FIELD,
        aliases: ["agent", "agent_name"],
        kind: "text",
        syncMode: "exactOption",
        label: "Agent name",
        description:
          "Exact stored agent name across the supported metadata aliases",
        filterColumn: AGENT_FIELD,
        operators: ["=", "exact"],
        negatedOperators: [],
      },
    ],
    filterStateErrors: (filters) => [
      ...(scopedRegistry.filterStateErrors?.(filters) ?? []),
      ...agentScopeErrors(filters),
    ],
    // The AI endpoint's plain Events registry cannot preserve this host-owned scope.
    aiFilterPrompt: false,
  });
}

/**
 * The native run filter currently supports the positive recorded-start selection.
 * @internal
 */
export function withAgentRunSearchField(
  registry: FieldRegistry,
): FieldRegistry {
  return createFieldRegistry({
    ...registry,
    fields: [
      ...registry.fields,
      {
        id: "isAgentRun",
        aliases: ["requireagentrun"],
        filterColumn: RUN_FIELD,
        kind: "boolean",
        syncMode: "textSearch",
        label: "Recorded agent start",
        description:
          "Only recorded agent starts; remove the filter to include other observations",
        operators: ["=", "exact"],
        negatedOperators: [],
        knownValues: ["true"],
      },
    ],
    filterStateErrors: (filters) => [
      ...(registry.filterStateErrors?.(filters) ?? []),
      ...filters
        .filter((filter) => RUN_COLUMNS.has(filter.column))
        .flatMap((filter) =>
          filter.type === "boolean" &&
          filter.operator === "=" &&
          filter.value === true
            ? []
            : [
                "Only isAgentRun:true is available. Remove this filter to include other observations.",
              ],
        ),
    ],
    aiFilterPrompt: false,
  });
}

/** The bar projects the URL-owned scope; ordinary sidebar filters stay unchanged. */
export function projectAgentSearchFilters(
  filters: FilterState,
  agentName: string | null | undefined,
  requireRun?: boolean,
): FilterState {
  const ordinary = filters.filter(
    (filter) =>
      filter.column !== AGENT_FIELD && !RUN_COLUMNS.has(filter.column),
  );
  return [
    ...ordinary,
    ...(agentName
      ? [
          {
            type: "stringOptions" as const,
            column: AGENT_FIELD,
            operator: "any of" as const,
            value: [agentName],
          },
        ]
      : []),
    ...(requireRun
      ? [
          {
            type: "boolean" as const,
            column: RUN_FIELD,
            operator: "=" as const,
            value: true,
          },
        ]
      : []),
  ];
}

/** Only validated grammar commits reach this boundary; the server never receives the virtual column. */
export function splitAgentSearchFilters(
  filters: FilterState,
  allowScope = true,
): {
  filters: FilterState;
  agentName: string | null;
  requireRun?: true;
} {
  const ordinaryFilters = filters.filter(
    (filter) =>
      filter.column !== AGENT_FIELD && !RUN_COLUMNS.has(filter.column),
  );
  if (!allowScope) return { filters: ordinaryFilters, agentName: null };
  const [error] = agentScopeErrors(filters);
  if (error) throw new Error(error);
  const runs = filters.filter((filter) => RUN_COLUMNS.has(filter.column));
  if (
    runs.some(
      (filter) =>
        filter.type !== "boolean" ||
        filter.operator !== "=" ||
        filter.value !== true,
    )
  )
    throw new Error(
      "Only isAgentRun:true is available. Remove this filter to include other observations.",
    );
  const agent = filters.find((filter) => filter.column === AGENT_FIELD);
  return {
    filters: ordinaryFilters,
    agentName: agent?.type === "stringOptions" ? agent.value[0] : null,
    ...(runs.length > 0 ? { requireRun: true as const } : {}),
  };
}
