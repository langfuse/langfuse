import { z } from "zod";
import {
  agentScopeSchema,
  TracingSearchType,
  hasValidTracingSearchTypes,
  TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
} from "@langfuse/shared";
import { query, viewVersions } from "@langfuse/shared/query";

export const executeQueryInput = z
  .object({
    projectId: z.string(),
    query,
    // Callers choose the read path explicitly, including while sessions load.
    version: viewVersions,
    agentScope: agentScopeSchema.optional(),
    searchQuery: z.string().optional(),
    searchType: z.array(TracingSearchType).optional(),
  })
  .refine(hasValidTracingSearchTypes, {
    message: TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
  })
  .refine(
    ({ agentScope, version, query }) =>
      !agentScope || (version === "v2" && query.view === "observations"),
    {
      message: "Agent scope is only supported for v2 observations queries.",
      path: ["agentScope"],
    },
  )
  .refine(
    ({ searchQuery, version, query }) =>
      !searchQuery?.trim() ||
      (version === "v2" && query.view === "observations"),
    {
      message: "Tracing search is only supported for v2 observations queries.",
      path: ["searchQuery"],
    },
  );
