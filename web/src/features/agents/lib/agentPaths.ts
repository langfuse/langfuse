import { type readRecentAgentCalls } from "./nativeAgentReads";

type Traces = Awaited<ReturnType<typeof readRecentAgentCalls>>["traces"];
export type AgentPath = {
  agents: string[];
  traces: number;
  inferred: number;
  example: { traceId: string; observationId: string; startTime: string };
};

/** Count a witnessed sequence once per inspected trace, even on retries. */
export function topAgentPaths(traces: Traces, limit: number) {
  const counts = new Map<string, AgentPath>();
  for (const trace of traces) {
    const seen = new Set<string>();
    for (const { agents, observationId, startTime } of trace.paths) {
      const key = JSON.stringify(agents);
      if (seen.has(key)) continue;
      seen.add(key);
      const path = counts.get(key) ?? {
        agents,
        traces: 0,
        inferred: 0,
        example: { traceId: trace.traceId, observationId, startTime },
      };
      path.traces++;
      if (trace.inferred) path.inferred++;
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
