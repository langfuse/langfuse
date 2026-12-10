import { type FilterState } from "@langfuse/shared";
import {
  createFieldRegistry,
  type FieldRegistry,
} from "@/src/features/search-bar/lib/fields";
import { MAX_AGENT_NAME_QUERY_LENGTH } from "./agentLinks";

const AGENT_FIELD = "agentName";
const SCOPE_ERROR =
  "Use one exact agentName value; negation and multiple agents are not supported.";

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

/** The native run filter currently supports the positive recorded-start selection. */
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
        filterColumn: "requireAgentRun",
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
        .filter((filter) => filter.column === "requireAgentRun")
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
): FilterState {
  const ordinary = filters.filter((filter) => filter.column !== AGENT_FIELD);
  if (!agentName) return ordinary;
  return [
    ...ordinary,
    {
      type: "stringOptions",
      column: AGENT_FIELD,
      operator: "any of",
      value: [agentName],
    },
  ];
}

/** Only validated grammar commits reach this boundary; the server never receives the virtual column. */
export function splitAgentSearchFilters(filters: FilterState): {
  filters: FilterState;
  agentName: string | null;
} {
  const [error] = agentScopeErrors(filters);
  if (error) throw new Error(error);
  const agent = filters.find((filter) => filter.column === AGENT_FIELD);
  return {
    filters: filters.filter((filter) => filter.column !== AGENT_FIELD),
    agentName: agent?.type === "stringOptions" ? agent.value[0] : null,
  };
}
