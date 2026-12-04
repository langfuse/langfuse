import { useState } from "react";

import { chunkGatewayModelNames } from "@/src/features/ai-gateway/fns/chunkGatewayModelNames";
import { getGatewayModelPrice } from "@/src/features/ai-gateway/fns/getGatewayModelPrice";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import { api, reportNonTrpcError, sendAsPostOption } from "@/src/utils/api";

export type ConnectedConnectionSummary = {
  connectionId: string;
  connectionName: string;
  provider: GatewayProvider;
  totalModelCount: number;
  pricedModels: string[];
  unpricedModels: string[];
  connectionUpdatedAt: Date;
  disableUnpriced: boolean;
};

/**
 * After creating a connection, checks its models against organization prices,
 * disables unpriced models by default, and manages toggling that setting live.
 */
export function useConnectedConnectionPriceSummary(organizationId: string) {
  const utils = api.useUtils();
  const [isCheckingPrices, setIsCheckingPrices] = useState(false);
  const [summary, setSummary] = useState<ConnectedConnectionSummary | null>(
    null,
  );
  const updateModels = api.aiGateway.updateConnectionModels.useMutation();

  const loadSummary = async (saved: {
    id: string;
    name: string;
    provider: GatewayProvider;
    updatedAt: Date;
  }): Promise<ConnectedConnectionSummary | null> => {
    setIsCheckingPrices(true);
    try {
      const modelsResult = await utils.aiGateway.getConnectionModels.fetch(
        { orgId: organizationId, id: saved.id },
        { meta: { silentAllErrors: true } },
      );
      if (!modelsResult.success || modelsResult.models.length === 0) {
        return null;
      }
      const chunks = chunkGatewayModelNames(modelsResult.models);
      const priceChunks = await Promise.all(
        chunks.map((chunk) =>
          utils.aiGateway.getModelPrices.fetch(
            { orgId: organizationId, models: chunk },
            { ...sendAsPostOption, meta: { silentAllErrors: true } },
          ),
        ),
      );
      const prices = Object.fromEntries(
        priceChunks.flatMap((chunk) => Object.entries(chunk)),
      );
      const pricedModels: string[] = [];
      const unpricedModels: string[] = [];
      for (const model of modelsResult.models) {
        if (getGatewayModelPrice(prices, model) === undefined) {
          unpricedModels.push(model);
        } else {
          pricedModels.push(model);
        }
      }
      if (unpricedModels.length === 0) return null;

      let connectionUpdatedAt = saved.updatedAt;
      let disableUnpriced = false;
      try {
        const updated =
          await utils.client.aiGateway.updateConnectionModels.mutate({
            orgId: organizationId,
            id: saved.id,
            allowedModels: pricedModels,
            expectedUpdatedAt: saved.updatedAt,
          });
        connectionUpdatedAt = updated.updatedAt;
        disableUnpriced = true;
      } catch {
        // Keep the summary open with the switch reflecting that models are still enabled.
      }

      return {
        connectionId: saved.id,
        connectionName: saved.name,
        provider: saved.provider,
        totalModelCount: modelsResult.models.length,
        pricedModels,
        unpricedModels,
        connectionUpdatedAt,
        disableUnpriced,
      };
    } catch {
      // Price checks must not surface as a save failure once the connection is created.
      return null;
    } finally {
      setIsCheckingPrices(false);
    }
  };

  const toggleDisableUnpriced = async (nextDisabled: boolean) => {
    if (!summary || updateModels.isPending) return;
    const targetConnectionId = summary.connectionId;
    try {
      const updated = await updateModels.mutateAsync({
        orgId: organizationId,
        id: targetConnectionId,
        allowedModels: nextDisabled ? summary.pricedModels : null,
        expectedUpdatedAt: summary.connectionUpdatedAt,
      });
      setSummary((current) =>
        current && current.connectionId === targetConnectionId
          ? {
              ...current,
              connectionUpdatedAt: updated.updatedAt,
              disableUnpriced: nextDisabled,
            }
          : current,
      );
      await Promise.all([
        utils.aiGateway.listConnections.invalidate({ orgId: organizationId }),
        utils.aiGateway.listModelConnections.invalidate({
          orgId: organizationId,
        }),
        utils.aiGateway.getConnection.invalidate({
          orgId: organizationId,
          id: targetConnectionId,
        }),
      ]);
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-providers");
    }
  };

  return {
    summary,
    setSummary,
    isCheckingPrices,
    isUpdatingDisableUnpriced: updateModels.isPending,
    loadSummary,
    toggleDisableUnpriced,
    resetMutation: updateModels.reset,
  };
}
