import { useState } from "react";

import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

export type CreatedGatewayMcpKey = {
  name: string;
  secretKey: string;
};

/** Creates a user-scoped AI Gateway key inline inside the MCP Connect flow. */
export function useCreateGatewayMcpKey(organizationId: string) {
  const [createdKey, setCreatedKey] = useState<CreatedGatewayMcpKey | null>(
    null,
  );
  const canCreateKey = useHasOrganizationAccess({
    organizationId,
    scope: "gateway:invoke",
  });
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();

  const createMutation = api.aiGateway.createApiKey.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-api-keys"),
  });

  const createKey = async (rawName: string) => {
    const trimmedName = rawName.trim();
    if (trimmedName.length === 0) return;

    try {
      const created = await createMutation.mutateAsync({
        orgId: organizationId,
        name: trimmedName,
        issuedAs: "user",
      });
      capture("ai_gateway:api_key_created", {
        orgId: organizationId,
        isServiceAccount: false,
        hasMetadata: false,
        metadataCount: 0,
        hasDescription: true,
        expiryPreset: "never",
        spendBudgetInterval: null,
        modelPatternCount: 0,
      });
      setCreatedKey({ name: trimmedName, secretKey: created.secretKey });
      await Promise.all([
        utils.aiGateway.listApiKeys.invalidate({ orgId: organizationId }),
        utils.aiGateway.getAnalyticsLabels.invalidate({
          orgId: organizationId,
        }),
      ]);
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-api-keys");
    }
  };

  const reset = () => {
    setCreatedKey(null);
    if (createMutation.status !== "idle") createMutation.reset();
  };

  return {
    canCreateKey,
    createdKey,
    isCreatingKey: createMutation.isPending,
    createKeyError: createMutation.isError
      ? (createMutation.error?.message ?? "Could not create gateway key.")
      : null,
    createKey,
    reset,
  };
}
