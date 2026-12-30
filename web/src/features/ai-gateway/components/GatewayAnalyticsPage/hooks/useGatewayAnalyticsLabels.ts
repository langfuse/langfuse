import { useMemo } from "react";

import { toLabelMap } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/fns/toLabelMap";
import type { GatewayAnalyticsLabelSource } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/types/gatewayAnalyticsWidget";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { api } from "@/src/utils/api";

/**
 * Label maps per source; empty while `isPending`, when charts would fall back to raw IDs.
 * `hasGatewayKeys` covers the keys in the viewer's usage scope and stays undefined until the labels load.
 */
export function useGatewayAnalyticsLabels(organizationId: string): {
  labels: Record<GatewayAnalyticsLabelSource, ReadonlyMap<string, string>>;
  groupLabels: ReadonlyMap<string, string>;
  apiKeyOwnerById: ReadonlyMap<string, string | null>;
  isPending: boolean;
  hasGatewayKeys: boolean | undefined;
  hasGroups: boolean | undefined;
  hasGroupsEntitlement: boolean;
} {
  const hasGroupsEntitlement = useHasEntitlement(GATEWAY_GROUPS_ENTITLEMENT);
  const { data, isPending } = api.aiGateway.getAnalyticsLabels.useQuery({
    orgId: organizationId,
  });

  const labels = useMemo(
    () => ({
      apiKeys: toLabelMap(data?.apiKeys ?? []),
      users: toLabelMap(data?.users ?? []),
    }),
    [data],
  );
  const groupLabels = useMemo(() => toLabelMap(data?.groups ?? []), [data]);
  const apiKeyOwnerById = useMemo(
    () =>
      new Map<string, string | null>(
        (data?.apiKeys ?? []).map((key) => [key.id, key.ownerUserId]),
      ),
    [data],
  );
  return {
    labels,
    groupLabels,
    apiKeyOwnerById,
    isPending,
    hasGatewayKeys: data ? data.apiKeys.length > 0 : undefined,
    hasGroups: data ? data.groups.length > 0 : undefined,
    hasGroupsEntitlement,
  };
}
