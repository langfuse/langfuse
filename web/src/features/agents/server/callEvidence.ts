import type { getAgentTraceStructure } from "@langfuse/shared/src/server";

type Structure = Awaited<ReturnType<typeof getAgentTraceStructure>>;
export type AgentCallExample = {
  traceId: string;
  observationId: string;
  startTime: string;
};
export type AgentCall = {
  from: string;
  to: string;
  count: number;
  examples: AgentCallExample[];
};

/** A call requires an unbroken parent chain to the nearest recognized execution. */
export function callsInTrace(structure: Structure): AgentCall[] {
  if (!structure.complete) return [];
  const nodes = new Map(
    structure.observations.map((observation) => [observation.id, observation]),
  );
  const calls = new Map<string, AgentCall>();
  for (const child of structure.observations) {
    if (
      !child.inScope ||
      child.evidence.kind !== "run" ||
      child.evidence.name === null
    )
      continue;
    const seen = new Set([child.id]);
    let parentId = child.parentObservationId;
    while (parentId) {
      if (seen.has(parentId)) break;
      seen.add(parentId);
      const parent = nodes.get(parentId);
      if (!parent || parent.evidence.kind === "ambiguous") break;
      if (parent.evidence.kind === "run") {
        if (
          parent.evidence.name !== null &&
          parent.evidence.name !== child.evidence.name
        ) {
          const key = JSON.stringify([
            parent.evidence.name,
            child.evidence.name,
          ]);
          const call = calls.get(key) ?? {
            from: parent.evidence.name,
            to: child.evidence.name,
            count: 0,
            examples: [],
          };
          call.count += 1;
          call.examples.push({
            traceId: child.traceId,
            observationId: child.id,
            startTime: child.startTime,
          });
          calls.set(key, call);
        }
        break;
      }
      if (parent.evidence.potentialBoundary) break;
      parentId = parent.parentObservationId;
    }
  }
  return [...calls.values()];
}
