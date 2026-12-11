import { api } from "@/src/utils/api";

export function useInvalidateGatewayVirtualModels(organizationId: string) {
  const utils = api.useUtils();
  return () =>
    utils.aiGateway.virtualModels.list.invalidate({ orgId: organizationId });
}
