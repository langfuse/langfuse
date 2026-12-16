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

/** Expanded confirmation results share the same exact-name card identity. */
export function mergeExpandedAgentNames(
  names: readonly (AgentName & { confirmed?: true })[],
): Array<AgentName & { confirmed?: true }> {
  const found = new Map<string, AgentName & { confirmed?: true }>();
  for (const agent of names) {
    const previous = found.get(agent.name);
    const estimates = [previous?.estimate, agent.estimate].filter(
      (value): value is number => typeof value === "number",
    );
    found.set(agent.name, {
      ...agent,
      keys: [...new Set((previous?.keys ?? []).concat(agent.keys))],
      estimate: estimates.length > 0 ? Math.max(...estimates) : null,
      ...(previous?.confirmed || agent.confirmed ? { confirmed: true } : {}),
    });
  }
  return [...found.values()];
}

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
  const merged: AgentName[] = names.flatMap((name) => {
    const fresh = found.get(name);
    if (fresh) return [fresh];
    if (keepCached) return [{ name, keys: [], estimate: null }];
    return [];
  });
  // Keep the warm order during a partial refresh. Rank the complete candidate
  // set before paging, then refine only the displayed names with scoped reads.
  if (!keepCached)
    merged.sort((a, b) => (b.estimate ?? -1) - (a.estimate ?? -1));
  return merged;
}

export function isCappedFacetValue(value: string) {
  return Array.from(value).length === 200;
}

/** A capped facet is only a prefix until its full names are confirmed. */
export function exactAgentOptions(
  agents: readonly Pick<AgentName, "name">[],
  confirmations: ReadonlyMap<
    string,
    | { status: "loading" | "error" }
    | { status: "success"; names: readonly Pick<AgentName, "name">[] }
  >,
) {
  const names = new Set<string>();
  for (const agent of agents) {
    if (!isCappedFacetValue(agent.name)) {
      names.add(agent.name);
      continue;
    }
    const confirmation = confirmations.get(agent.name);
    if (confirmation?.status === "success")
      for (const confirmed of confirmation.names) names.add(confirmed.name);
  }
  return [...names];
}
