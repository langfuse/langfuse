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
  parentObservationId?: string | null;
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
    enabled &&
    !!traceId &&
    observations.length > 0 &&
    observations.length <= AGENT_CALL_SAMPLE.spans &&
    observations.every((row) => row.traceId === traceId);
  const query = useQuery({
    queryKey: [
      "agents.trace-agents",
      projectId,
      traceId,
      inspectable
        ? observations.map((row) => [
            row.id,
            row.parentObservationId,
            row.type,
            row.startTime.getTime(),
          ])
        : null,
    ],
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
      const names = new Map<string, string | null>();
      for (const row of rows) {
        const at = order.get(row.id);
        if (!at || row.traceId !== traceId) continue;
        const labels = readAgentNameLabels(row.metadata);
        const distinct = new Set(labels.map((label) => label.name));
        if (names.has(row.id) || distinct.size > 1) {
          names.set(row.id, null);
        } else {
          names.set(row.id, labels[0]?.name ?? "");
        }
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
      // A change of agent is a visual boundary only. It never counts as a run.
      const spanNames = new Map<string, string>();
      for (const row of observations) {
        const name = names.get(row.id);
        if (!name) continue;
        const parent = row.parentObservationId
          ? names.get(row.parentObservationId)
          : "";
        if (row.type === "AGENT" || (parent != null && parent !== name))
          spanNames.set(row.id, name);
      }
      const agents = [...first.entries()]
        .sort((a, b) => a[1].at[0] - b[1].at[0] || a[0].localeCompare(b[0]))
        .map(([name, { observationId }]) => ({ name, observationId }));
      return { agents, spanNames };
    },
    enabled: inspectable,
    retry: 1,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  // Disabling a query alone leaves previously loaded data available.
  return inspectable && !query.isPlaceholderData ? query.data : undefined;
}

/** Agents named on a trace's observations, each with the first span that names it, earliest first. */
export function useTraceAgents(
  projectId: string,
  traceId: string,
  observations: TraceObservation[],
  enabled: boolean,
): TraceAgent[] {
  return (
    useTraceAgentRead(projectId, traceId, observations, enabled)?.agents ??
    NO_AGENTS
  );
}

/** Agent identities at named boundaries and explicit agent spans, by observation id. */
export function useTraceAgentSpanNames(
  projectId: string,
  traceId: string,
  observations: TraceObservation[],
): Map<string, string> {
  const allowed = useCanViewAgents(projectId);
  return (
    useTraceAgentRead(projectId, traceId, observations, allowed)?.spanNames ??
    NO_SPANS
  );
}
