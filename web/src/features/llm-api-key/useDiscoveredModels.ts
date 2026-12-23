import type { LlmConnectionFormOwner } from "@/src/features/public-api/components/CreateLLMApiKeyForm";
import { api } from "@/src/utils/api";

/**
 * The model names a saved connection's endpoint lists for its key: none
 * while they load, when listing fails, or before `enabled`.
 */
export function useDiscoveredModels(params: {
  owner: LlmConnectionFormOwner;
  connectionId: string | undefined;
  enabled: boolean;
}): { models: string[]; isLoading: boolean } {
  const queryOptions = {
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  };
  const id = params.connectionId ?? "";
  const enabled = params.enabled && Boolean(params.connectionId);
  const project = api.llmApiKey.discoveredModels.useQuery(
    {
      projectId: params.owner.scope === "project" ? params.owner.projectId : "",
      id,
    },
    { ...queryOptions, enabled: enabled && params.owner.scope === "project" },
  );
  const organization = api.organizationLlmApiKey.discoveredModels.useQuery(
    {
      orgId:
        params.owner.scope === "organization"
          ? params.owner.organizationId
          : "",
      id,
    },
    {
      ...queryOptions,
      enabled: enabled && params.owner.scope === "organization",
    },
  );
  const query = params.owner.scope === "project" ? project : organization;
  return {
    models: query.data?.status === "success" ? query.data.models : [],
    isLoading: enabled && query.isLoading,
  };
}
