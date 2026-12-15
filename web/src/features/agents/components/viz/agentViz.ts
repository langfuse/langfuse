export type VizAgent = {
  name: string;
  /** Formatted trace count, empty when unknown. */
  count: string;
  /** Trace count, when known. */
  traces: number | null;
};
export type VizCall = { from: string; to: string; count: number };

/** What each view of the agents gets while the views are compared. */
export type AgentVizProps = {
  /** Display order, busiest first. */
  agents: VizAgent[];
  calls: VizCall[];
  /** An agent pointed at elsewhere on the page. */
  highlight: string | null;
  /** What `count` and `traces` of an agent count. */
  measure: "traces" | "runs";
  /** The agent's page. */
  hrefOf: (agent: string) => string;
};

/** Agents joined by calls, largest group first. An agent without calls is a group of one. */
export function groupByCalls(
  agents: VizAgent[],
  calls: VizCall[],
): VizAgent[][] {
  const parent = new Map(agents.map((agent) => [agent.name, agent.name]));
  const rootOf = (name: string) => {
    let root = name;
    for (
      let next = parent.get(root);
      next !== undefined && next !== root;
      next = parent.get(root)
    ) {
      root = next;
    }
    return root;
  };
  for (const call of calls) {
    if (parent.has(call.from) && parent.has(call.to)) {
      parent.set(rootOf(call.from), rootOf(call.to));
    }
  }
  const groups = new Map<string, VizAgent[]>();
  for (const agent of agents) {
    const root = rootOf(agent.name);
    groups.set(root, [...(groups.get(root) ?? []), agent]);
  }
  const traces = (group: VizAgent[]) =>
    group.reduce((sum, agent) => sum + (agent.traces ?? 0), 0);
  return [...groups.values()].sort(
    (a, b) => b.length - a.length || traces(b) - traces(a),
  );
}
