import { z } from "zod";

/** Exact agent-name membership; the server owns the supported metadata keys. */
export const agentScopeSchema = z.object({ name: z.string().min(1) });

export type AgentScope = z.infer<typeof agentScopeSchema>;

export const AGENT_SCOPE_UNSUPPORTED_MESSAGE =
  "Agent scope is only supported for v2 observations queries.";

/** Only the v2 observations view applies an agent scope; other views would ignore it. */
export const isAgentScopeSupported = (version: string, view: string) =>
  version === "v2" && view === "observations";
