import { z } from "zod";

/** Exact agent-name membership; the server owns the supported metadata keys. */
export const agentScopeSchema = z.object({
  name: z.string().min(1),
  kind: z.literal("runs").optional(),
});

export type AgentScope = z.infer<typeof agentScopeSchema>;

export const AGENT_SCOPE_UNSUPPORTED_MESSAGE =
  "Agent scope is only supported for v2 observations queries.";

/** Only the v2 observations view applies an agent scope; other views would ignore it. */
export const isAgentScopeSupported = (version: string, view: string) =>
  version === "v2" && view === "observations";

export const AGENT_NAME_KEYS = [
  "attributes.agent.name",
  "lc_agent_name",
  "attributes.gen_ai.agent.name",
] as const;

/** Producers whose invoke_agent operation denotes one agent execution. */
export const AGENT_NATIVE_EXECUTION_SCOPES = [
  "pydantic-ai",
  "gcp.vertex.agent",
  "strands.telemetry.tracer",
  "eve.agent",
] as const;

export type AgentObservationEvidence = {
  kind: "run" | "observation" | "ambiguous" | "unnamed";
  name: string | null;
  labels: Array<{ key: string; name: string }>;
  potentialBoundary: boolean;
};

/** Classifies directly recorded names; it never inherits an ancestor's identity. */
export function classifyAgentObservation({
  type,
  name: spanName,
  metadata,
}: {
  type: string;
  name?: string;
  metadata: unknown;
}): AgentObservationEvidence {
  let parsed = metadata;
  if (typeof metadata === "string") {
    try {
      parsed = JSON.parse(metadata);
    } catch {
      parsed = undefined;
    }
  }
  const value = (key: string) => {
    if (!parsed || typeof parsed !== "object") return undefined;
    const record = parsed as Record<string, unknown>;
    const split = key.indexOf(".");
    const parent = record[key.slice(0, split)];
    const result =
      record[key] ??
      (split > 0 && parent && typeof parent === "object"
        ? (parent as Record<string, unknown>)[key.slice(split + 1)]
        : undefined);
    return typeof result === "string" && result.length > 0 ? result : undefined;
  };
  const labels = AGENT_NAME_KEYS.flatMap((key) => {
    const name = value(key);
    return name === undefined ? [] : [{ key, name }];
  });
  const names = new Set(labels.map((label) => label.name));
  const operation = value("attributes.gen_ai.operation.name");
  const scope = value("scope.name");
  const oiAgent = value("attributes.openinference.span.kind") === "AGENT";
  const execution =
    (operation === "invoke_agent" &&
      AGENT_NATIVE_EXECUTION_SCOPES.some((candidate) => candidate === scope)) ||
    (oiAgent && value("attributes.agent.name") !== undefined);
  const knownWorkflow =
    oiAgent &&
    labels.length === 0 &&
    spanName === "Agent workflow" &&
    scope === "openinference.instrumentation.openai_agents";
  const potentialBoundary =
    !knownWorkflow &&
    (type === "AGENT" ||
      type === "CHAIN" ||
      oiAgent ||
      operation === "invoke_agent" ||
      operation === "create_agent");
  const name = labels[0]?.name ?? null;
  if (names.size > 1)
    return { kind: "ambiguous", name: null, labels, potentialBoundary: true };
  if (name === null)
    return { kind: "unnamed", name, labels, potentialBoundary };
  return {
    kind: execution ? "run" : "observation",
    name,
    labels,
    potentialBoundary,
  };
}
