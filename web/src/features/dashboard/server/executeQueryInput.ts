import { z } from "zod";
import {
  AGENT_SCOPE_UNSUPPORTED_MESSAGE,
  agentScopeSchema,
  isAgentScopeSupported,
} from "@langfuse/shared";
import { query, viewVersions } from "@langfuse/shared/query";

export const executeQueryInput = z
  .object({
    projectId: z.string(),
    query,
    // Callers choose the read path explicitly, including while sessions load.
    version: viewVersions,
    agentScope: agentScopeSchema.optional(),
    // Home and dashboards read only the plan's data history; other callers read all of it.
    planHistory: z.boolean().optional(),
  })
  .refine(
    ({ agentScope, version, query }) =>
      !agentScope || isAgentScopeSupported(version, query.view),
    { message: AGENT_SCOPE_UNSUPPORTED_MESSAGE, path: ["agentScope"] },
  );
