import { useState } from "react";

import type { RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import { useExternalIdReveal } from "@/src/ee/features/storage-role-auth/useExternalIdReveal";
import { api } from "@/src/utils/api";

const MISSING_CROSS_ACCOUNT_ROLE_REASON =
  "IAM role auth needs a cross-account role on this deployment. Set LANGFUSE_CROSS_ACCOUNT_ROLE_ARN to enable it.";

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
  const authQuery = api.aiGateway.getBedrockCrossAccountRole.useQuery(
    { orgId: params.organizationId },
    { enabled: params.enabled },
  );
  const crossAccountRoleArn = authQuery.data?.crossAccountRoleArn ?? null;
  const isAvailable = crossAccountRoleArn !== null;

  const reveal = useExternalIdReveal(true);
  const externalIdQuery = api.aiGateway.getBedrockExternalId.useQuery(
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
    unavailableReason:
      authQuery.data && !isAvailable ? MISSING_CROSS_ACCOUNT_ROLE_REASON : null,
    externalId: reveal.toRevealable(externalIdQuery),
    nonce,
  };
}
