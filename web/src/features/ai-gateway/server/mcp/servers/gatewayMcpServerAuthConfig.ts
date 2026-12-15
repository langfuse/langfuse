import { InvalidRequestError } from "@langfuse/shared";
import { validateLlmConnectionBaseURL } from "@langfuse/shared/src/server";

import { getGatewayMcpServerNameError } from "@/src/features/ai-gateway/fns/getGatewayMcpServerNameError";
import { assertNotGatewayOrigin } from "@/src/features/ai-gateway/server/assertNotGatewayOrigin";
import {
  assertSafeOAuthEndpointUrl,
  defaultStoredOAuthConfig,
  encryptOAuthClientSecret,
} from "@/src/features/ai-gateway/server/mcp/oauth/gatewayMcpOAuthProtocol";
import {
  GatewayMcpAuthHeaderNameSchema,
  GatewayMcpAuthHeaderPrefixSchema,
  GatewayMcpOAuthClientIdSchema,
  GatewayMcpOAuthClientSecretSchema,
  GatewayMcpOAuthScopesSchema,
  GatewayMcpOAuthTokenUrlSchema,
  GatewayMcpServerUrlSchema,
  type GatewayMcpAuthType,
  type GatewayMcpOAuthRegistrationMode,
  type GatewayMcpServerAuthInput,
  type GatewayMcpStoredOAuthConfig,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";
import type { GatewayMcpServerWithCredentialsRecord } from "./gatewayMcpServerRepository";

export type ResolvedAuthWriteConfig = {
  authType: GatewayMcpAuthType;
  authHeaderName: string | null;
  authHeaderPrefix: string | null;
  oauthConfig?: GatewayMcpStoredOAuthConfig | null;
  encryptedCredential?: string | null;
  clearUserCredentials: boolean;
  authChanged: boolean;
};

export function validateServerName(rawName: string): string {
  const trimmed = rawName.trim();
  const error = getGatewayMcpServerNameError(trimmed);
  if (error) {
    throw new InvalidRequestError(error);
  }
  return trimmed;
}

export async function validateMcpServerUrl(rawUrl: string): Promise<string> {
  const parsed = GatewayMcpServerUrlSchema.safeParse(rawUrl);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "MCP server URL must be a valid URL",
    );
  }

  assertNotGatewayOrigin(
    parsed.data,
    "AI Gateway URL cannot be used as an MCP server URL",
  );

  try {
    await validateLlmConnectionBaseURL(parsed.data);
  } catch (error) {
    throw new InvalidRequestError(
      `Invalid MCP server URL: ${error instanceof Error ? error.message : "Unknown error"}`,
    );
  }

  return parsed.data;
}

export async function validateRequiredOAuthTokenUrl(
  rawUrl: string | null | undefined,
): Promise<string> {
  const parsed = GatewayMcpOAuthTokenUrlSchema.safeParse(rawUrl ?? "");
  if (!parsed.success || parsed.data.length === 0) {
    throw new InvalidRequestError(
      parsed.success
        ? "Enter a Token URL for shared OAuth authentication."
        : (parsed.error.issues[0]?.message ?? "Invalid OAuth token URL."),
    );
  }

  assertNotGatewayOrigin(
    parsed.data,
    "AI Gateway URL cannot be used as an OAuth token URL",
  );
  await assertSafeOAuthEndpointUrl(parsed.data, "OAuth token URL");
  return parsed.data;
}

export function resolveAuthWriteConfig(params: {
  existing?: GatewayMcpServerWithCredentialsRecord;
  auth?: GatewayMcpServerAuthInput;
  normalizedTokenUrl?: string | null;
  encryptApiKey: (secretValue: string) => string;
}): ResolvedAuthWriteConfig {
  const existing = params.existing;
  const isCreate = !existing;
  const auth: GatewayMcpServerAuthInput =
    params.auth ??
    ({ type: existing?.authType ?? "NONE" } as GatewayMcpServerAuthInput);

  if (auth.type === "NONE") {
    return {
      authType: "NONE",
      authHeaderName: null,
      authHeaderPrefix: null,
      oauthConfig: null,
      encryptedCredential: null,
      clearUserCredentials: false,
      authChanged: isCreate,
    };
  }

  if (auth.type === "OAUTH_USER" || auth.type === "OAUTH_CLIENT_CREDENTIALS") {
    return resolveOAuthWriteConfig({
      existing,
      auth,
      normalizedTokenUrl: params.normalizedTokenUrl,
    });
  }

  const nextHeaderName = validateAuthHeaderName(
    auth.headerName !== undefined ? auth.headerName : existing?.authHeaderName,
  );
  const nextHeaderPrefix = validateAuthHeaderPrefix(
    auth.headerPrefix !== undefined
      ? auth.headerPrefix
      : existing?.authHeaderPrefix,
  );
  const headersChanged =
    isCreate ||
    nextHeaderName !== existing.authHeaderName ||
    nextHeaderPrefix !== existing.authHeaderPrefix;

  if (auth.type === "API_KEY_SHARED") {
    let encryptedCredential: string | undefined;
    if (auth.value !== undefined) {
      encryptedCredential = params.encryptApiKey(auth.value);
    } else if (!existing?.encryptedCredential) {
      throw new InvalidRequestError(
        "Enter an API key for shared authentication",
      );
    }
    return {
      authType: "API_KEY_SHARED",
      authHeaderName: nextHeaderName,
      authHeaderPrefix: nextHeaderPrefix,
      oauthConfig: null,
      encryptedCredential,
      clearUserCredentials: false,
      authChanged: headersChanged || encryptedCredential !== undefined,
    };
  }

  return {
    authType: "API_KEY_USER",
    authHeaderName: nextHeaderName,
    authHeaderPrefix: nextHeaderPrefix,
    oauthConfig: null,
    encryptedCredential: null,
    clearUserCredentials: false,
    authChanged: headersChanged,
  };
}

function resolveOAuthWriteConfig(params: {
  existing?: GatewayMcpServerWithCredentialsRecord;
  auth: Extract<
    GatewayMcpServerAuthInput,
    { type: "OAUTH_USER" | "OAUTH_CLIENT_CREDENTIALS" }
  >;
  normalizedTokenUrl?: string | null;
}): ResolvedAuthWriteConfig {
  const { auth, existing } = params;
  const isCreate = !existing;
  const isShared = auth.type === "OAUTH_CLIENT_CREDENTIALS";
  const prev = existing?.oauthConfig ?? null;
  const nextMode: GatewayMcpOAuthRegistrationMode = isShared
    ? "static"
    : (auth.registrationMode ?? prev?.registrationMode ?? "automatic");
  const isStatic = nextMode === "static";
  const nextClientId = isStatic
    ? validateOAuthClientId(
        auth.clientId !== undefined ? auth.clientId : prev?.clientId,
      )
    : null;
  const nextScopes =
    auth.scopes !== undefined
      ? validateOAuthScopes(auth.scopes)
      : (prev?.scopes ?? null);
  const nextTokenUrl = isShared
    ? (params.normalizedTokenUrl ?? prev?.tokenUrlOverride ?? null)
    : null;
  if (isShared && !nextTokenUrl) {
    throw new InvalidRequestError(
      "Enter a Token URL for shared OAuth authentication.",
    );
  }
  const providedSecret =
    isStatic && auth.clientSecret?.trim()
      ? validateOAuthClientSecret(auth.clientSecret)
      : undefined;

  if (isShared && !providedSecret) {
    if (!isCreate && prev?.clientId !== nextClientId) {
      throw new InvalidRequestError(
        "A new OAuth client secret is required when changing the client ID",
      );
    }
    if (!existing?.encryptedCredential) {
      throw new InvalidRequestError(
        "Enter an OAuth client secret for shared OAuth authentication",
      );
    }
  }

  const mustReset =
    isCreate ||
    prev?.registrationMode !== nextMode ||
    (isStatic && prev?.clientId !== nextClientId);
  const scopesChanged = !isCreate && nextScopes !== (prev?.scopes ?? null);
  const authChanged =
    mustReset || providedSecret !== undefined || scopesChanged;

  let encryptedCredential: string | null | undefined;
  if (providedSecret !== undefined) {
    encryptedCredential = encryptOAuthClientSecret(providedSecret);
  } else if (mustReset && !isShared) {
    encryptedCredential = null;
  }

  return {
    authType: auth.type,
    authHeaderName: null,
    authHeaderPrefix: null,
    // Clear and revoke existing user OAuth tokens when registration, client ID,
    // or scopes change so reduced scopes cannot remain active across refreshes.
    clearUserCredentials:
      !isCreate && !isShared && (mustReset || scopesChanged),
    authChanged,
    ...(authChanged
      ? {
          oauthConfig: {
            ...(mustReset
              ? defaultStoredOAuthConfig(nextMode)
              : (prev ?? defaultStoredOAuthConfig(nextMode))),
            registrationMode: nextMode,
            ...(isShared
              ? {
                  resolvedRegistrationType: "static",
                  tokenEndpoint: nextTokenUrl,
                }
              : {}),
            ...(isStatic ? { clientId: nextClientId } : {}),
            hasClientSecret:
              isShared ||
              Boolean(providedSecret) ||
              (!mustReset && Boolean(prev?.hasClientSecret)),
            scopes: nextScopes,
            tokenUrlOverride: nextTokenUrl,
          },
        }
      : {}),
    ...(encryptedCredential !== undefined ? { encryptedCredential } : {}),
  };
}

function validateAuthHeaderName(rawName: string | null | undefined): string {
  const parsed = GatewayMcpAuthHeaderNameSchema.safeParse(rawName ?? "");
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid header name.",
    );
  }
  return parsed.data;
}

function validateAuthHeaderPrefix(
  rawPrefix: string | null | undefined,
): string | null {
  const parsed = GatewayMcpAuthHeaderPrefixSchema.safeParse(rawPrefix ?? "");
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid header prefix.",
    );
  }
  return parsed.data || null;
}

function validateOAuthClientId(rawValue: string | null | undefined): string {
  const parsed = GatewayMcpOAuthClientIdSchema.safeParse(rawValue ?? "");
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Enter an OAuth client ID.",
    );
  }
  return parsed.data;
}

function validateOAuthClientSecret(rawValue: string): string {
  const parsed = GatewayMcpOAuthClientSecretSchema.safeParse(rawValue);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid OAuth client secret.",
    );
  }
  return parsed.data;
}

function validateOAuthScopes(
  rawValue: string | null | undefined,
): string | null {
  if (rawValue === undefined || rawValue === null) return null;
  const parsed = GatewayMcpOAuthScopesSchema.safeParse(rawValue);
  if (!parsed.success) {
    throw new InvalidRequestError(
      parsed.error.issues[0]?.message ?? "Invalid OAuth scopes.",
    );
  }
  return parsed.data.length > 0 ? parsed.data : null;
}
