import { useState } from "react";

import type { RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import { useExternalIdReveal } from "@/src/ee/features/storage-role-auth/useExternalIdReveal";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { api } from "@/src/utils/api";

function getUnavailableReason(params: {
  hasEntitlement: boolean;
  deploymentHasRole: boolean | undefined;
}): string | null {
  if (!params.hasEntitlement) {
    return "IAM role auth is available on the Enterprise plan. Upgrade to use it.";
  }
  if (params.deploymentHasRole === false) {
    return "IAM role auth needs a cross-account role on this deployment. Set LANGFUSE_CROSS_ACCOUNT_ROLE_ARN to enable it.";
  }
  return null;
}

export type GatewayBedrockRoleAuthState = {
  crossAccountRoleArn: string | null;
  isAvailable: boolean;
  unavailableReason: string | null;
  externalId: RevealableExternalId;
  nonce: string;
};

/**
 * Loads Bedrock IAM role availability and revealable external ID for an AI
 * Gateway connection or Bedrock guardrail form.
 */
export function useGatewayBedrockRoleAuth(params: {
  organizationId: string;
  target: "connection" | "guardrail";
  resourceId?: string;
  nonce?: string;
  enabled: boolean;
  /** Narrow when the external ID query may run; defaults to `params.enabled`. */
  externalIdEnabled?: boolean;
}): GatewayBedrockRoleAuthState {
  const [defaultNonce] = useState(() => crypto.randomUUID());
  const nonce = params.nonce ?? defaultNonce;
  const hasEntitlement = useHasEntitlement("bedrock-iam-role-auth");
  const authQuery = api.aiGateway.bedrockIamRoleAuth.useQuery(
    { orgId: params.organizationId },
    { enabled: params.enabled && hasEntitlement },
  );
  const crossAccountRoleArn = authQuery.data?.crossAccountRoleArn ?? null;
  const isAvailable = crossAccountRoleArn !== null;

  const reveal = useExternalIdReveal(true);
  const externalIdQuery = api.aiGateway.bedrockExternalId.useQuery(
    {
      orgId: params.organizationId,
      nonce,
      ...(params.target === "connection"
        ? { connectionId: params.resourceId }
        : { guardrailId: params.resourceId }),
    },
    {
      enabled:
        (params.externalIdEnabled ?? params.enabled) &&
        isAvailable &&
        reveal.enabled,
      select: (data) => data.externalId,
    },
  );

  return {
    crossAccountRoleArn,
    isAvailable,
    unavailableReason: getUnavailableReason({
      hasEntitlement,
      deploymentHasRole: authQuery.data ? isAvailable : undefined,
    }),
    externalId: reveal.toRevealable(externalIdQuery),
    nonce,
  };
}
