import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { useCallback } from "react";

import { api } from "@/src/utils/api";

export type InvalidateGatewayMcpServersOptions = {
  updatedServerId?: string;
  updatedServerIds?: readonly string[];
  deletedServerId?: string;
};

export function useInvalidateGatewayMcpServers(organizationId: string) {
  const utils = api.useUtils();
  const queryClient = useQueryClient();

  return useCallback(
    async (options?: InvalidateGatewayMcpServersOptions) => {
      if (options?.deletedServerId) {
        const input = { orgId: organizationId, id: options.deletedServerId };
        await Promise.all([
          utils.aiGateway.mcp.getById.cancel(input),
          utils.aiGateway.mcp.listTools.cancel(input),
          utils.aiGateway.mcp.listUserCredentials.cancel(input),
        ]);
        queryClient.removeQueries({
          queryKey: getQueryKey(api.aiGateway.mcp.getById, input, "query"),
        });
        queryClient.removeQueries({
          queryKey: getQueryKey(api.aiGateway.mcp.listTools, input, "query"),
        });
        queryClient.removeQueries({
          queryKey: getQueryKey(
            api.aiGateway.mcp.listUserCredentials,
            input,
            "query",
          ),
        });
      }

      const updatedIds = [
        ...new Set([
          ...(options?.updatedServerId ? [options.updatedServerId] : []),
          ...(options?.updatedServerIds ?? []),
        ]),
      ];

      await Promise.all([
        utils.aiGateway.mcp.list.invalidate({ orgId: organizationId }),
        utils.aiGateway.mcp.listSelectableSources.invalidate({
          orgId: organizationId,
        }),
        utils.aiGateway.mcp.listMatching.invalidate({ orgId: organizationId }),
        utils.aiGateway.mcp.getCallsTimeSeries.invalidate({
          orgId: organizationId,
        }),
        utils.aiGateway.mcpAccessPolicies.list.invalidate({
          orgId: organizationId,
        }),
        utils.aiGateway.mcpAccessPolicies.listCatalog.invalidate({
          orgId: organizationId,
        }),
        ...updatedIds.flatMap((id) => [
          utils.aiGateway.mcp.getById.invalidate({
            orgId: organizationId,
            id,
          }),
          utils.aiGateway.mcp.listTools.invalidate({
            orgId: organizationId,
            id,
          }),
          utils.aiGateway.mcp.listUserCredentials.invalidate({
            orgId: organizationId,
            id,
          }),
        ]),
      ]);
    },
    [organizationId, queryClient, utils],
  );
}
