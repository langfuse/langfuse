/** Exact stored metadata keys used by the native agent-name filter. */
export const AGENT_NAME_KEYS = [
  "attributes.agent.name",
  "lc_agent_name",
  "attributes.gen_ai.agent.name",
] as const;
export type AgentNameKey = (typeof AGENT_NAME_KEYS)[number];
export type AgentName = {
  name: string;
  keys: AgentNameKey[];
  estimate: number | null;
};
export type NameFacet = { value: string; count?: number };

/** Facet counts can overlap and are sampled. Their maximum is an estimate, never a sum. */
export function mergeAgentNames(
  order: readonly string[],
  facets: readonly { key: AgentNameKey; values: readonly NameFacet[] }[],
  keepCached: boolean,
): AgentName[] {
  const found = new Map<string, AgentName>();
  for (const facet of facets)
    for (const row of facet.values) {
      if (!row.value) continue;
      const previous = found.get(row.value);
      found.set(row.value, {
        name: row.value,
        keys: [...new Set([...(previous?.keys ?? []), facet.key])],
        estimate:
          row.count === undefined
            ? (previous?.estimate ?? null)
            : Math.max(previous?.estimate ?? 0, row.count),
      });
    }
  const names = [...new Set([...order, ...found.keys()])];
  return names.flatMap((name) => {
    const fresh = found.get(name);
    if (fresh) return [fresh];
    if (keepCached) return [{ name, keys: [], estimate: null }];
    return [];
  });
}

export function isCappedFacetValue(value: string) {
  return Array.from(value).length === 200;
}
