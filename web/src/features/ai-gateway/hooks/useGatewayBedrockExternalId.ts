import type { RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import { useExternalIdReveal } from "@/src/ee/features/storage-role-auth/useExternalIdReveal";
import { api } from "@/src/utils/api";

export function useGatewayBedrockExternalId(params: {
  organizationId: string;
  target: "connection" | "guardrail";
  nonce: string;
  resourceId?: string;
  enabled: boolean;
}): RevealableExternalId {
  const reveal = useExternalIdReveal(true);
  const shouldFetch = params.enabled && reveal.enabled;

  const connectionQuery = api.aiGateway.bedrockExternalId.useQuery(
    {
      orgId: params.organizationId,
      nonce: params.nonce,
      connectionId: params.resourceId,
    },
    {
      enabled: shouldFetch && params.target === "connection",
      select: (data) => data.externalId,
    },
  );
  const guardrailQuery = api.aiGateway.guardrails.bedrockExternalId.useQuery(
    {
      orgId: params.organizationId,
      nonce: params.nonce,
      guardrailId: params.resourceId,
    },
    {
      enabled: shouldFetch && params.target === "guardrail",
      select: (data) => data.externalId,
    },
  );

  return reveal.toRevealable(
    params.target === "connection" ? connectionQuery : guardrailQuery,
  );
}
