import { api } from "@/src/utils/api";

export function useInvalidateGatewayVirtualModels(organizationId: string) {
  const utils = api.useUtils();
  return () =>
    Promise.all([
      utils.aiGateway.virtualModels.list.invalidate({ orgId: organizationId }),
      utils.aiGateway.virtualModels.listSummary.invalidate({
        orgId: organizationId,
      }),
    ]);
}
