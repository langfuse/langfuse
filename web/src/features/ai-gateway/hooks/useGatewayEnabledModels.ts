import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { listGatewayEnabledModels } from "@/src/features/ai-gateway/fns/listGatewayEnabledModels";
import { useGatewayModelCatalog } from "@/src/features/ai-gateway/hooks/useGatewayModelCatalog";
import { api } from "@/src/utils/api";

/** The organization's admin-enabled models (optionally narrowed by the viewer's policies); undefined while loading, after an error, or when disabled. */
export function useGatewayEnabledModels(
  organizationId: string,
  {
    enabled,
    filterByViewerPolicies = false,
  }: { enabled: boolean; filterByViewerPolicies?: boolean },
) {
  const connections = api.aiGateway.listModelConnections.useQuery(
    { orgId: organizationId },
    { enabled },
  );
  const catalog = useGatewayModelCatalog(organizationId, {
    enabled: enabled && connections.isSuccess,
  });
  const viewerPolicies =
    api.aiGateway.modelAccessPolicies.getEffectiveForViewer.useQuery(
      { orgId: organizationId },
      { enabled: enabled && filterByViewerPolicies },
    );

  if (!connections.data || !catalog.results) return undefined;
  if (filterByViewerPolicies && viewerPolicies.data === undefined) {
    return undefined;
  }

  const enabledModels = listGatewayEnabledModels(
    connections.data,
    catalog.results,
  );
  if (!filterByViewerPolicies || viewerPolicies.data === null) {
    return enabledModels;
  }
  const matchesPolicies = compileGatewayModelAccessPolicies(
    viewerPolicies.data ?? null,
  );
  return {
    ...enabledModels,
    models: enabledModels.models.filter((model) => matchesPolicies(model.slug)),
  };
}
