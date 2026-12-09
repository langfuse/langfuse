import { createContext, useContext, useMemo, type ReactNode } from "react";
import { type AgentObservationEvidence } from "@langfuse/shared";
import { useCanViewAgents } from "@/src/features/agents/agentsAccess";
import { api } from "@/src/utils/api";
import { useTraceData } from "./TraceDataProvider";

const EMPTY_EVIDENCE: ReadonlyMap<string, AgentObservationEvidence> = new Map();
const AgentTraceEvidenceContext = createContext(EMPTY_EVIDENCE);

export function useAgentTraceEvidence() {
  return useContext(AgentTraceEvidenceContext);
}

export function useAgentObservationEvidence(
  traceId: string | undefined,
  observationId: string,
) {
  return useContext(AgentTraceEvidenceContext).get(
    `${traceId}:${observationId}`,
  );
}

/** Bounded structural evidence is shared by all three native navigators. */
export function AgentTraceEvidenceProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { projectId, trace, observations, isPlaceholderData } = useTraceData();
  const canView = useCanViewAgents(projectId);
  const bounds = observations.reduce(
    (range, observation) => ({
      from: Math.min(range.from, observation.startTime.getTime()),
      to: Math.max(
        range.to,
        (observation.endTime ?? observation.startTime).getTime(),
      ),
    }),
    {
      from: trace?.timestamp.getTime() ?? 0,
      to: (trace?.timestamp.getTime() ?? 0) + (trace?.latency ?? 0) * 1000,
    },
  );
  const structure = api.agents.traceStructure.useQuery(
    {
      projectId,
      traceId: trace?.id ?? "",
      fromTimestamp: new Date(bounds.from),
      toTimestamp: new Date(Math.max(bounds.to, bounds.from + 1)),
    },
    {
      enabled: canView && !!trace && !isPlaceholderData,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
      trpc: { context: { skipBatch: true } },
    },
  );
  const evidence = useMemo(
    () =>
      canView && !isPlaceholderData
        ? new Map(
            (structure.data?.observations ?? []).map((observation) => [
              `${observation.traceId}:${observation.id}`,
              observation.evidence,
            ]),
          )
        : EMPTY_EVIDENCE,
    [canView, isPlaceholderData, structure.data],
  );
  return (
    <AgentTraceEvidenceContext.Provider value={evidence}>
      {children}
    </AgentTraceEvidenceContext.Provider>
  );
}
