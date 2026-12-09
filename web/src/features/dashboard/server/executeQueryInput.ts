import { z } from "zod";
import { agentScopeSchema } from "@langfuse/shared";
import { query, viewVersions } from "@langfuse/shared/query";

export const executeQueryInput = z
  .object({
    projectId: z.string(),
    query,
    // Callers choose the read path explicitly, including while sessions load.
    version: viewVersions,
    agentScope: agentScopeSchema.optional(),
  })
  .refine(
    ({ agentScope, version, query }) =>
      !agentScope || (version === "v2" && query.view === "observations"),
    {
      message: "Agent scope is only supported for v2 observations queries.",
      path: ["agentScope"],
    },
  );
