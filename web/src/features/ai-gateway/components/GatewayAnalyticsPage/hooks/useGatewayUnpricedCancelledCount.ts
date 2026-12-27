import { api } from "@/src/utils/api";

/**
 * Count of spend-limited gateway requests on unpriced models cancelled
 * mid-stream in the last 7 days; 0 while disabled, loading, or on error.
 */
export function useGatewayUnpricedCancelledCount({
  organizationId,
  enabled,
}: {
  organizationId: string;
  enabled: boolean;
}) {
  const result = api.aiGateway.getUnpricedCancelledCount.useQuery(
    { orgId: organizationId },
    {
      enabled,
      trpc: { context: { skipBatch: true } },
      meta: { silentHttpCodes: [412, 422] },
    },
  );

  return enabled ? (result.data?.count ?? 0) : 0;
}
