import { createContext, useContext, useMemo, type ReactNode } from "react";
import { type AgentObservationEvidence } from "@langfuse/shared";
import { useCanViewAgents } from "@/src/features/agents/hooks/useCanViewAgents";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { api } from "@/src/utils/api";
import { useTraceData } from "./TraceDataProvider";

const EMPTY_EVIDENCE: ReadonlyMap<string, AgentObservationEvidence> = new Map();
const DISABLED_EVIDENCE = { enabled: false, evidence: EMPTY_EVIDENCE };
const AgentTraceEvidenceContext = createContext(DISABLED_EVIDENCE);

export function useAgentTraceEnabled() {
  return useContext(AgentTraceEvidenceContext).enabled;
}

export function useAgentTraceEvidence() {
  return useContext(AgentTraceEvidenceContext).evidence;
}

export function useAgentObservationEvidence(
  traceId: string | undefined,
  observationId: string,
) {
  return useAgentTraceEvidence().get(`${traceId}:${observationId}`);
}

/** Bounded structural evidence is shared by all three native navigators. */
export function AgentTraceEvidenceProvider({
  children,
}: {
  children: ReactNode;
}) {
  const internalFeaturesEnabled = useInternalFeaturesEnabled();
  return internalFeaturesEnabled ? (
    <AuthorizedAgentTraceEvidenceProvider>
      {children}
    </AuthorizedAgentTraceEvidenceProvider>
  ) : (
    <AgentTraceEvidenceContext.Provider value={DISABLED_EVIDENCE}>
      {children}
    </AgentTraceEvidenceContext.Provider>
  );
}

function AuthorizedAgentTraceEvidenceProvider({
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
      meta: { silentAllErrors: true },
      trpc: { context: { skipBatch: true } },
    },
  );
  const evidence = useMemo(
    () =>
      canView && !isPlaceholderData
        ? {
            enabled: true,
            evidence: new Map(
              (structure.data?.observations ?? []).map((observation) => [
                `${observation.traceId}:${observation.id}`,
                observation.evidence,
              ]),
            ),
          }
        : DISABLED_EVIDENCE,
    [canView, isPlaceholderData, structure.data],
  );
  return (
    <AgentTraceEvidenceContext.Provider value={evidence}>
      {children}
    </AgentTraceEvidenceContext.Provider>
  );
}
