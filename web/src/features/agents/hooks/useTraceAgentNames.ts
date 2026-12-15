import { useQuery } from "@tanstack/react-query";
import {
  AGENT_CALL_SAMPLE,
  readAgentNameLabels,
} from "../lib/nativeAgentReads";
import { useNativeAgentReader } from "./useNativeAgentReader";

type TraceObservation = { id: string; traceId: string | null; startTime: Date };

const NO_NAMES: string[] = [];

/** Agent names on a trace's observations, earliest first. One read per trace; empty above the inspection limit. */
export function useTraceAgentNames(
  projectId: string,
  traceId: string,
  observations: TraceObservation[],
  enabled: boolean,
): string[] {
  const reader = useNativeAgentReader();
  const inspectable =
    observations.length > 0 && observations.length <= AGENT_CALL_SAMPLE.spans;
  const query = useQuery({
    queryKey: ["agents.trace-names", projectId, traceId, observations.length],
    queryFn: async ({ signal }) => {
      const rows = await reader.metadata(projectId, observations, signal);
      const started = new Map(
        observations.map((row) => [row.id, row.startTime.getTime()]),
      );
      const first = new Map<string, number>();
      for (const row of rows) {
        for (const { name } of readAgentNameLabels(row.metadata)) {
          const time = started.get(row.id) ?? Infinity;
          if (time < (first.get(name) ?? Infinity)) first.set(name, time);
        }
      }
      return [...first.entries()]
        .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
        .map(([name]) => name);
    },
    enabled: enabled && inspectable,
    retry: 1,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  return query.data ?? NO_NAMES;
}
