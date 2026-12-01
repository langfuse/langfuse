import {
  AZURE_USE_DEFAULT_CREDENTIALS,
  type AzureCredential,
  InvalidRequestError,
  parseAzureCredential,
  ServiceUnavailableError,
} from "@langfuse/shared";
import {
  AZURE_FOUNDRY_TOKEN_SCOPE,
  AzureEntraTokenExchangeError,
  getAzureEntraAccessToken,
} from "@langfuse/shared/src/server";
import { getDisplaySecretKey } from "@langfuse/shared/src/server/auth/apiKeys";

import { env } from "@/src/env.mjs";
import { getAzureResource } from "@/src/features/ai-gateway/fns/azureResource";
import { ProviderCredentialRejectedError } from "@/src/features/ai-gateway/server/provider/connection/ProviderCredentialRejectedError";

export type GatewayAzureAuthMethod =
  | "api_key"
  | "service_principal"
  | "managed_identity";

const SERVICE_PRINCIPAL_DISPLAY_PREFIX = "Service principal (";
const MANAGED_IDENTITY_DISPLAY_LABEL = "Managed identity";
const MANAGED_IDENTITY_DISPLAY_PREFIX = "Managed identity (";

export function isGatewayAzureManagedIdentityEnabled(): boolean {
  if (env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) return false;
  return env.LANGFUSE_AI_GATEWAY_AZURE_MANAGED_IDENTITY_ENABLED === "true";
}

export function getGatewayAzureAuthMethodFromDisplaySecret(
  displaySecret: string | null | undefined,
): GatewayAzureAuthMethod {
  if (!displaySecret) return "api_key";
  if (displaySecret.startsWith(SERVICE_PRINCIPAL_DISPLAY_PREFIX)) {
    return "service_principal";
  }
  if (
    displaySecret === MANAGED_IDENTITY_DISPLAY_LABEL ||
    displaySecret.startsWith(MANAGED_IDENTITY_DISPLAY_PREFIX)
  ) {
    return "managed_identity";
  }
  return "api_key";
}

/** True when a stored Azure credential uses Microsoft Entra ID instead of a static API key. */
export function isGatewayAzureEntraCredential(credential: string): boolean {
  return (
    credential === AZURE_USE_DEFAULT_CREDENTIALS ||
    credential.trimStart().startsWith("{")
  );
}

function parseGatewayAzureCredential(credential: string): AzureCredential {
  try {
    return parseAzureCredential(credential);
  } catch (error) {
    throw new InvalidRequestError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

export function encodeGatewayAzureCredential(credential: string): string {
  const parsed = parseGatewayAzureCredential(credential);
  if (parsed.type === "api-key") return parsed.apiKey;
  if (parsed.type === "service-principal") {
    return JSON.stringify({
      tenantId: parsed.tenantId,
      clientId: parsed.clientId,
      clientSecret: parsed.clientSecret,
    });
  }
  return parsed.managedIdentityClientId
    ? JSON.stringify({
        managedIdentityClientId: parsed.managedIdentityClientId,
      })
    : AZURE_USE_DEFAULT_CREDENTIALS;
}

export function toGatewayAzureDisplaySecret(credential: string): string {
  const parsed = parseGatewayAzureCredential(credential);
  if (parsed.type === "api-key") {
    return getDisplaySecretKey(parsed.apiKey);
  }
  if (parsed.type === "service-principal") {
    return `${SERVICE_PRINCIPAL_DISPLAY_PREFIX}${parsed.clientId})`;
  }
  return parsed.managedIdentityClientId
    ? `${MANAGED_IDENTITY_DISPLAY_PREFIX}${parsed.managedIdentityClientId})`
    : MANAGED_IDENTITY_DISPLAY_LABEL;
}

export function assertGatewayAzureCredentialAllowed(params: {
  credential: string;
  baseURL: string | null;
}): AzureCredential {
  const parsed = parseGatewayAzureCredential(params.credential);
  if (parsed.type !== "default-credentials") return parsed;

  if (env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
    throw new InvalidRequestError(
      "Managed identity authentication for Azure is only available in self-hosted deployments.",
    );
  }
  if (!isGatewayAzureManagedIdentityEnabled()) {
    throw new InvalidRequestError(
      "Managed identity authentication for Azure is not enabled on this deployment. Set LANGFUSE_AI_GATEWAY_AZURE_MANAGED_IDENTITY_ENABLED=true to enable it.",
    );
  }
  // A managed-identity token belongs to the Langfuse deployment, so only
  // verified Microsoft Foundry endpoints may receive it.
  if (!params.baseURL || !getAzureResource(params.baseURL)) {
    throw new InvalidRequestError(
      "Managed identity authentication is only supported for Microsoft Foundry endpoints (*.services.ai.azure.com).",
    );
  }
  return parsed;
}

/**
 * Resolves an Azure connection credential into the secret sent upstream:
 * plain API keys pass through unchanged; Entra ID credentials are exchanged
 * for a cached Bearer access token.
 */
export async function getGatewayAzureAccessToken(params: {
  credential: string;
  baseURL: string | null;
  scope?: string;
  bypassFailureBackoff?: boolean;
}): Promise<string> {
  const parsed = assertGatewayAzureCredentialAllowed({
    credential: params.credential,
    baseURL: params.baseURL,
  });
  if (parsed.type === "api-key") {
    return parsed.apiKey;
  }
  return getAzureEntraAccessToken({
    credential: parsed,
    scope: params.scope ?? AZURE_FOUNDRY_TOKEN_SCOPE,
    bypassFailureBackoff: params.bypassFailureBackoff,
  });
}

/** Maps an Entra ID token exchange failure during connection validation to a user-safe rejection or 503. */
export function rethrowAzureEntraValidationError(error: unknown): never {
  if (
    error instanceof ProviderCredentialRejectedError ||
    error instanceof InvalidRequestError
  ) {
    throw error;
  }
  if (
    error instanceof AzureEntraTokenExchangeError &&
    error.isCredentialError
  ) {
    throw new ProviderCredentialRejectedError(
      { status: error.status, body: error.message },
      error.message,
    );
  }
  throw new ServiceUnavailableError(
    "Microsoft Entra ID authentication is temporarily unavailable, try again later",
  );
}
