import { useCallback } from "react";

import { api } from "@/src/utils/api";

export function useInvalidateGatewayMcpServers(organizationId: string) {
  const utils = api.useUtils();

  return useCallback(
    (serverId?: string) =>
      Promise.all([
        utils.aiGateway.mcp.list.invalidate({ orgId: organizationId }),
        ...(serverId
          ? [
              utils.aiGateway.mcp.getById.invalidate({
                orgId: organizationId,
                id: serverId,
              }),
            ]
          : []),
      ]),
    [organizationId, utils],
  );
}
