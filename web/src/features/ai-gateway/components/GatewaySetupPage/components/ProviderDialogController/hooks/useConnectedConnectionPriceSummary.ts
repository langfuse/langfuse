import { useState } from "react";

import { GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS } from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { chunkGatewayModelNames } from "@/src/features/ai-gateway/fns/chunkGatewayModelNames";
import { formatGatewayModelSlug } from "@/src/features/ai-gateway/fns/formatGatewayModelSlug";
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
 * excludes unpriced models from the Default access policy when possible, and
 * manages toggling that setting live.
 */
export function useConnectedConnectionPriceSummary(organizationId: string) {
  const utils = api.useUtils();
  const [isCheckingPrices, setIsCheckingPrices] = useState(false);
  const [summary, setSummary] = useState<ConnectedConnectionSummary | null>(
    null,
  );
  const updateDefaultPolicy =
    api.aiGateway.modelAccessPolicies.updateDefault.useMutation();

  const applyUnpricedExclusions = async (
    connectionName: string,
    unpricedModels: readonly string[],
    exclude: boolean,
  ): Promise<boolean> => {
    const list = await utils.aiGateway.modelAccessPolicies.list.fetch({
      orgId: organizationId,
      page: 0,
      limit: 1,
    });
    const currentPatterns = list.defaultPolicy.allowedModels;
    const exclusions = unpricedModels.map(
      (model) => `-${formatGatewayModelSlug(connectionName, model)}`,
    );
    const exclusionSet = new Set(exclusions.map((p) => p.toLowerCase()));

    let nextPatterns: string[];
    if (exclude) {
      if (currentPatterns.length === 0) return true;
      const existingLower = new Set(
        currentPatterns.map((p) => p.toLowerCase()),
      );
      nextPatterns = [
        ...currentPatterns,
        ...exclusions.filter((p) => !existingLower.has(p.toLowerCase())),
      ];
      if (nextPatterns.length > GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS) {
        return false;
      }
    } else {
      nextPatterns = currentPatterns.filter(
        (p) => !exclusionSet.has(p.toLowerCase()),
      );
    }

    await updateDefaultPolicy.mutateAsync({
      orgId: organizationId,
      allowedModels: nextPatterns,
    });
    await Promise.all([
      utils.aiGateway.modelAccessPolicies.list.invalidate({
        orgId: organizationId,
      }),
      utils.aiGateway.modelAccessPolicies.getEffectiveForViewer.invalidate({
        orgId: organizationId,
      }),
    ]);
    return true;
  };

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

      let disableUnpriced = false;
      try {
        disableUnpriced = await applyUnpricedExclusions(
          saved.name,
          unpricedModels,
          true,
        );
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
        connectionUpdatedAt: saved.updatedAt,
        disableUnpriced,
      };
    } catch {
      return null;
    } finally {
      setIsCheckingPrices(false);
    }
  };

  const toggleDisableUnpriced = async (nextDisabled: boolean) => {
    if (!summary || updateDefaultPolicy.isPending) return;
    const targetConnectionId = summary.connectionId;
    try {
      const applied = await applyUnpricedExclusions(
        summary.connectionName,
        summary.unpricedModels,
        nextDisabled,
      );
      if (!applied) return;
      setSummary((current) =>
        current && current.connectionId === targetConnectionId
          ? { ...current, disableUnpriced: nextDisabled }
          : current,
      );
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-providers");
    }
  };

  return {
    summary,
    setSummary,
    isCheckingPrices,
    isUpdatingDisableUnpriced: updateDefaultPolicy.isPending,
    loadSummary,
    toggleDisableUnpriced,
    resetMutation: updateDefaultPolicy.reset,
  };
}
