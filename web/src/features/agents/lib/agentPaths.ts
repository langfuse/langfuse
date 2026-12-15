import { type FanOutTrace } from "../components/fanout/fanOutFlows";

export type AgentPath = { agents: string[]; traces: number };

const MAX_PATHS_PER_TRACE = 50;

/** Every agent sequence from an entry agent to one that calls no further agent, with the traces it occurs in, most first. */
export function topAgentPaths(traces: FanOutTrace[], limit: number) {
  const counts = new Map<string, AgentPath>();
  for (const trace of traces) {
    const found = new Map<string, string[]>();
    const walk = (path: string[]) => {
      if (found.size >= MAX_PATHS_PER_TRACE) return;
      const last = path[path.length - 1];
      const next = new Set(
        trace.pairs
          .filter((pair) => pair.from === last && !path.includes(pair.to))
          .map((pair) => pair.to),
      );
      if (next.size === 0) found.set(JSON.stringify(path), path);
      for (const to of next) walk([...path, to]);
    };
    for (const entry of trace.entries) walk([entry.name]);
    for (const [key, agents] of found) {
      const path = counts.get(key) ?? { agents, traces: 0 };
      path.traces++;
      counts.set(key, path);
    }
  }
  return [...counts.values()]
    .sort(
      (a, b) =>
        b.traces - a.traces ||
        b.agents.length - a.agents.length ||
        a.agents.join("\n").localeCompare(b.agents.join("\n")),
    )
    .slice(0, limit);
}
