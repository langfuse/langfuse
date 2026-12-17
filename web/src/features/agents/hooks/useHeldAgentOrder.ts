import { useState } from "react";
import { orderByAgentCount } from "./useAgentListCounts";

/**
 * Agents ranked by count once every count is in. While counts load or refresh,
 * the last ranking holds and unranked names follow it, so no card moves as
 * numbers land. Cached counts rank a list that holds no order yet.
 */
export function useHeldAgentOrder<T extends { name: string }>(
  agents: readonly T[],
  counts: {
    data: ReadonlyMap<string, number>;
    isPending: boolean;
    isFetching: boolean;
  },
): T[] {
  const [held, setHeld] = useState<readonly string[]>([]);
  if (counts.isPending || (counts.isFetching && held.length > 0)) {
    const place = new Map(held.map((name, index) => [name, index]));
    const placeOf = (agent: T) => place.get(agent.name) ?? held.length;
    return [...agents].sort((a, b) => placeOf(a) - placeOf(b));
  }
  const ranked = orderByAgentCount(agents, counts.data);
  if (
    ranked.length !== held.length ||
    ranked.some((agent, index) => agent.name !== held[index])
  )
    setHeld(ranked.map((agent) => agent.name));
  return ranked;
}
