import { useQuery } from "@tanstack/react-query";
import {
  AGENT_CALL_SAMPLE,
  readAgentNameLabels,
} from "../lib/nativeAgentReads";
import { useCanViewAgents } from "./useCanViewAgents";
import { useNativeAgentReader } from "./useNativeAgentReader";

type TraceObservation = {
  id: string;
  traceId: string | null;
  startTime: Date;
  type: string;
};

type TraceAgent = { name: string; observationId: string };

const NO_AGENTS: TraceAgent[] = [];
const NO_SPANS = new Map<string, string>();

/** One metadata read per trace, shared by the header and the tree; off above the inspection limit. */
function useTraceAgentRead(
  projectId: string,
  traceId: string,
  observations: TraceObservation[],
  enabled: boolean,
) {
  const reader = useNativeAgentReader();
  const inspectable =
    observations.length > 0 && observations.length <= AGENT_CALL_SAMPLE.spans;
  return useQuery({
    queryKey: ["agents.trace-agents", projectId, traceId, observations.length],
    queryFn: async ({ signal }) => {
      const rows = await reader.metadata(projectId, observations, signal);
      // Earliest start wins; at the same start an agent span beats its children.
      const order = new Map(
        observations.map((row) => [
          row.id,
          [row.startTime.getTime(), row.type === "AGENT" ? 0 : 1] as const,
        ]),
      );
      const first = new Map<
        string,
        { observationId: string; at: readonly [number, number] }
      >();
      const spanNames = new Map<string, string>();
      for (const row of rows) {
        const at = order.get(row.id);
        if (!at) continue;
        const labels = readAgentNameLabels(row.metadata);
        if (at[1] === 0 && labels[0]) spanNames.set(row.id, labels[0].name);
        for (const { name } of labels) {
          const held = first.get(name)?.at;
          if (
            !held ||
            at[0] < held[0] ||
            (at[0] === held[0] && at[1] < held[1])
          )
            first.set(name, { observationId: row.id, at });
        }
      }
      const agents = [...first.entries()]
        .sort((a, b) => a[1].at[0] - b[1].at[0] || a[0].localeCompare(b[0]))
        .map(([name, { observationId }]) => ({ name, observationId }));
      return { agents, spanNames };
    },
    enabled: enabled && inspectable,
    retry: 1,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** Agents named on a trace's observations, each with the first span that names it, earliest first. */
export function useTraceAgents(
  projectId: string,
  traceId: string,
  observations: TraceObservation[],
  enabled: boolean,
): TraceAgent[] {
  return (
    useTraceAgentRead(projectId, traceId, observations, enabled).data?.agents ??
    NO_AGENTS
  );
}

/** The agent name of each agent span on a trace, by observation id. */
export function useTraceAgentSpanNames(
  projectId: string,
  traceId: string,
  observations: TraceObservation[],
): Map<string, string> {
  const allowed = useCanViewAgents(projectId);
  return (
    useTraceAgentRead(projectId, traceId, observations, allowed).data
      ?.spanNames ?? NO_SPANS
  );
}
