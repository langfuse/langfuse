import { type AbsoluteTimeRange } from "@langfuse/shared";
import { mergeExpandedAgentNames, type AgentName } from "../lib/discovery";
import { type AgentDiscovery } from "./useAgentDiscovery";
import { useAgentNameConfirmation } from "./useAgentNameConfirmation";

export type ListedAgent = AgentName & { confirmed?: true };

/** Discovered names, with capped facet values swapped for the full stored names once confirmed. */
export function useAgentInventory(
  projectId: string,
  discovery: AgentDiscovery,
  range: AbsoluteTimeRange,
  search: string,
  shown: number,
) {
  const term = search.toLocaleLowerCase();
  const matches = (agent: AgentName) =>
    agent.name.toLocaleLowerCase().includes(term);
  // Lookups cover the first page and the first page of matches; Show more widens both.
  const candidates = Array.from(
    new Map(
      discovery.names
        .slice(0, shown)
        .concat(discovery.names.filter(matches).slice(0, shown))
        .map((agent) => [agent.name, agent]),
    ).values(),
  );
  const confirmations = useAgentNameConfirmation(
    projectId,
    discovery.accessDenied ? [] : candidates,
    range,
  );
  const all = mergeExpandedAgentNames(
    discovery.names.flatMap((agent): ListedAgent[] => {
      const confirmation = confirmations.get(agent.name);
      return confirmation?.status === "success" && confirmation.names.length > 0
        ? confirmation.names.map((name) => ({ ...name, confirmed: true }))
        : [agent];
    }),
  );
  const results = Array.from(confirmations.values());
  return {
    all,
    matching: all.filter(matches),
    confirmations,
    partial: results.filter(
      (result) => result.status === "success" && result.partial,
    ),
    limited:
      discovery.capped ||
      results.some((result) => result.status === "success" && result.capped),
    incomplete: results.some(
      (result) => result.status !== "success" || result.partial,
    ),
  };
}
