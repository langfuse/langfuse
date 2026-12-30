import { z } from "zod";

/**
 * Which agent rows a read keeps; the server owns the metadata keys and run
 * markers. `name`: rows carrying that exact agent name. `requireRun: true`:
 * verified agent runs only; `false` or absent adds no restriction. Both set:
 * their AND. `{}` restricts nothing; an unknown key is rejected, never
 * dropped into `{}`. A client with no agent selected omits `agentScope`.
 */
export const agentScopeSchema = z
  .strictObject({
    name: z.string().min(1).optional(),
    requireRun: z.boolean().optional(),
    // All starts or one named observation per trace without a start. Tracing's
    // requireRun filter always means a recorded execution.
    selection: z.literal("runs").optional(),
  })
  .refine(
    (scope) => !scope.selection || (Boolean(scope.name) && !scope.requireRun),
    {
      message:
        "Run selection requires one agent name and no recorded-only filter.",
    },
  );

export type AgentScope = z.infer<typeof agentScopeSchema>;

export const AGENT_SCOPE_UNSUPPORTED_MESSAGE =
  "Agent scope is only supported for v2 observations queries.";

/**
 * Whether a view takes an agent scope (only v2 observations): the request
 * edge's mirror of the builder's `takesEventsConditions`, so a scope on any
 * other view gets a 400 before the builder's `QueryCompileError`.
 */
export const isAgentScopeSupported = (version: string, view: string) =>
  version === "v2" && view === "observations";
