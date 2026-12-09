import { z } from "zod";

/** Exact agent-name membership; the server owns the supported metadata keys. */
export const agentScopeSchema = z.object({ name: z.string().min(1) });

export type AgentScope = z.infer<typeof agentScopeSchema>;
