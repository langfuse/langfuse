import { GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { listGatewayEnabledModels } from "@/src/features/ai-gateway/fns/listGatewayEnabledModels";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { useGatewayModelCatalog } from "@/src/features/ai-gateway/hooks/useGatewayModelCatalog";
import { useGatewayPricedModels } from "@/src/features/ai-gateway/hooks/useGatewayPricedModels";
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
  const virtualModels = api.aiGateway.virtualModels.list.useQuery(
    {
      orgId: organizationId,
      page: 0,
      limit: GATEWAY_VIRTUAL_MODEL_MAX_PER_ORGANIZATION,
    },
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

  const virtualModelRows = virtualModels.data?.virtualModels ?? [];
  const enabledModels =
    connections.data && catalog.results
      ? {
          ...listGatewayEnabledModels(connections.data, catalog.results),
          virtualModels: virtualModelRows.map((vm) => {
            const targets = vm.steps.flatMap((step) => step.targets);
            return {
              slug: vm.slug,
              fullSlug: vm.fullSlug,
              hasBilledCostTarget: targets.some(
                (target) =>
                  target.provider !== null &&
                  providerReportsBilledCost(target.provider),
              ),
              nonBilledTargetModels: [
                ...new Set(
                  targets
                    .filter(
                      (target) =>
                        target.provider !== null &&
                        !providerReportsBilledCost(target.provider),
                    )
                    .map((target) => target.model),
                ),
              ],
            };
          }),
        }
      : undefined;

  const needsPricing = Boolean(
    filterByViewerPolicies &&
    viewerPolicies.data?.some((policy) => policy.onlyPricedModels),
  );
  const nonBilledModels =
    needsPricing && enabledModels
      ? [
          ...new Set([
            ...enabledModels.models
              .filter((model) => !providerReportsBilledCost(model.provider))
              .map((model) => model.model),
            ...virtualModelRows.flatMap((vm) =>
              vm.steps.flatMap((step) =>
                step.targets
                  .filter(
                    (target) =>
                      target.provider !== null &&
                      !providerReportsBilledCost(target.provider),
                  )
                  .map((target) => target.model),
              ),
            ),
          ]),
        ]
      : [];
  const pricedModels = useGatewayPricedModels({
    organizationId,
    models: nonBilledModels,
    enabled: needsPricing && nonBilledModels.length > 0,
    silentErrorToast: true,
  });

  if (!enabledModels) return undefined;
  if (filterByViewerPolicies && viewerPolicies.data === undefined) {
    return undefined;
  }
  if (needsPricing && nonBilledModels.length > 0 && pricedModels.isPending) {
    return undefined;
  }
  if (!filterByViewerPolicies) {
    return enabledModels;
  }
  const policyMatcher = compileGatewayModelAccessPolicies(
    viewerPolicies.data ?? null,
  );
  const pricedVirtualModelSlugs = needsPricing
    ? new Set(
        virtualModelRows
          .filter((vm) =>
            vm.steps.some((step) =>
              step.targets.some(
                (target) =>
                  (target.provider !== null &&
                    providerReportsBilledCost(target.provider)) ||
                  (pricedModels.pricedModels?.has(target.model) ?? false),
              ),
            ),
          )
          .map((vm) => vm.fullSlug),
      )
    : null;
  return {
    ...enabledModels,
    models: enabledModels.models.filter((model) => {
      const isPriced =
        providerReportsBilledCost(model.provider) ||
        (pricedModels.pricedModels?.has(model.model) ?? false);
      return policyMatcher.matches(
        model.slug,
        needsPricing ? { isPriced } : undefined,
      );
    }),
    virtualModels: (enabledModels.virtualModels ?? []).filter((vm) =>
      policyMatcher.matches(
        vm.fullSlug,
        pricedVirtualModelSlugs
          ? { isPriced: pricedVirtualModelSlugs.has(vm.fullSlug) }
          : undefined,
      ),
    ),
  };
}
