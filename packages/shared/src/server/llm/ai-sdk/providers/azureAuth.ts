import { createHash } from "node:crypto";
import {
  AggregateAuthenticationError,
  AuthenticationError,
  AuthenticationRequiredError,
  ChainedTokenCredential,
  ClientSecretCredential,
  CredentialUnavailableError,
  ManagedIdentityCredential,
  WorkloadIdentityCredential,
  type TokenCredential,
} from "@azure/identity";

import type { AzureCredential } from "../../../../interfaces/customLLMProviderConfigSchemas";

export const AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE =
  "https://cognitiveservices.azure.com/.default";
export const AZURE_FOUNDRY_TOKEN_SCOPE = "https://ai.azure.com/.default";

// Stays below the AI Gateway's 5s `/resolve` timeout.
const TOKEN_EXCHANGE_TIMEOUT_MS = 3_000;
const MIN_REMAINING_MS = 5 * 60 * 1000;
const REFRESH_MARGIN_MS = 10 * 60 * 1000;
const FAILURE_BACKOFF_MS = 30 * 1000;
const MAX_CACHED_TOKENS = 1_000;

type AzureEntraCredential = Exclude<AzureCredential, { type: "api-key" }>;

type CachedToken = {
  token: string;
  expiresOnTimestamp: number;
};

type TokenCacheEntry = {
  cached?: CachedToken;
  inFlight?: Promise<CachedToken>;
  failure?: { error: AzureEntraTokenExchangeError; retryAfter: number };
};

const tokenCache = new Map<string, TokenCacheEntry>();

/** A failed Microsoft Entra ID token exchange; `isCredentialError` distinguishes bad config from transient outages. */
export class AzureEntraTokenExchangeError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly isCredentialError: boolean,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AzureEntraTokenExchangeError";
  }
}

/**
 * Acquires a Microsoft Entra ID access token for the given credential and scope.
 * Tokens are cached per `(credential, scope)` with proactive refresh, in-flight
 * deduplication, and failure backoff so broken credentials do not hammer Entra ID.
 */
export async function getAzureEntraAccessToken(params: {
  credential: AzureEntraCredential;
  scope: string;
  /** Interactive connection tests force a fresh token so newly assigned RBAC roles take effect immediately. */
  forceRefresh?: boolean;
}): Promise<string> {
  const cacheKey = getTokenCacheKey(params.credential, params.scope);
  const now = Date.now();
  const entry = tokenCache.get(cacheKey);
  const previousValid = getValidToken(entry, now);
  const valid = params.forceRefresh ? undefined : previousValid;

  if (valid && !needsRefresh(valid, now)) {
    touchCacheEntry(cacheKey, entry!);
    return valid.token;
  }

  if (!params.forceRefresh && entry?.inFlight) {
    if (valid) return valid.token;
    return (await entry.inFlight).token;
  }

  if (
    !params.forceRefresh &&
    entry?.failure &&
    now < entry.failure.retryAfter
  ) {
    if (valid) return valid.token;
    throw entry.failure.error;
  }

  const inFlight = fetchEntraToken(params.credential, params.scope).then(
    (cached) => {
      if (tokenCache.get(cacheKey)?.inFlight === inFlight) {
        storeCacheEntry(cacheKey, { cached });
      }
      return cached;
    },
    (error: unknown) => {
      const wrapped = toAzureEntraTokenExchangeError(error);
      if (tokenCache.get(cacheKey)?.inFlight === inFlight) {
        storeCacheEntry(cacheKey, {
          cached: previousValid,
          failure: {
            error: wrapped,
            retryAfter: Date.now() + FAILURE_BACKOFF_MS,
          },
        });
      }
      throw wrapped;
    },
  );
  // Callers served from a still-valid cached token do not await the background refresh.
  inFlight.catch(() => {});

  storeCacheEntry(cacheKey, { cached: previousValid, inFlight });
  if (valid) return valid.token;
  return (await inFlight).token;
}

function getTokenCacheKey(
  credential: AzureEntraCredential,
  scope: string,
): string {
  const hash = createHash("sha256");
  if (credential.type === "service-principal") {
    hash
      .update("sp\0")
      .update(credential.tenantId)
      .update("\0")
      .update(credential.clientId)
      .update("\0")
      .update(credential.clientSecret);
  } else {
    hash.update("mi\0").update(credential.managedIdentityClientId ?? "");
  }
  return hash.update("\0").update(scope).digest("hex");
}

function getValidToken(
  entry: TokenCacheEntry | undefined,
  now: number,
): CachedToken | undefined {
  if (!entry?.cached) return undefined;
  return entry.cached.expiresOnTimestamp - now >= MIN_REMAINING_MS
    ? entry.cached
    : undefined;
}

function needsRefresh(token: CachedToken, now: number): boolean {
  return token.expiresOnTimestamp - now < REFRESH_MARGIN_MS;
}

function touchCacheEntry(key: string, entry: TokenCacheEntry) {
  tokenCache.delete(key);
  tokenCache.set(key, entry);
}

function storeCacheEntry(key: string, entry: TokenCacheEntry) {
  tokenCache.delete(key);
  if (tokenCache.size >= MAX_CACHED_TOKENS) {
    const oldestKey = tokenCache.keys().next().value;
    if (oldestKey !== undefined) tokenCache.delete(oldestKey);
  }
  tokenCache.set(key, entry);
}

function createTokenCredential(
  credential: AzureEntraCredential,
): TokenCredential {
  const retryOptions = { maxRetries: 0 };
  if (credential.type === "service-principal") {
    return new ClientSecretCredential(
      credential.tenantId,
      credential.clientId,
      credential.clientSecret,
      { retryOptions },
    );
  }

  // Chain AKS workload identity before IMDS/App Service managed identity without
  // spawning local developer CLI subprocesses on server request paths.
  // WorkloadIdentityCredential throws CredentialUnavailableError in its
  // constructor when AKS env vars are absent, so fall back to managed identity.
  const clientId = credential.managedIdentityClientId;
  const credentials: TokenCredential[] = [];
  try {
    credentials.push(
      new WorkloadIdentityCredential(
        clientId ? { clientId, retryOptions } : { retryOptions },
      ),
    );
  } catch (error) {
    if (!(error instanceof CredentialUnavailableError)) throw error;
  }
  credentials.push(
    clientId
      ? new ManagedIdentityCredential(clientId, { retryOptions })
      : new ManagedIdentityCredential({ retryOptions }),
  );
  return credentials.length === 1
    ? credentials[0]!
    : new ChainedTokenCredential(...credentials);
}

async function fetchEntraToken(
  credential: AzureEntraCredential,
  scope: string,
): Promise<CachedToken> {
  const tokenCredential = createTokenCredential(credential);
  const accessToken = await tokenCredential.getToken(scope, {
    abortSignal: AbortSignal.timeout(TOKEN_EXCHANGE_TIMEOUT_MS),
  });
  if (!accessToken?.token) {
    throw new AzureEntraTokenExchangeError(
      "Microsoft Entra ID returned no access token",
      null,
      false,
    );
  }
  return {
    token: accessToken.token,
    expiresOnTimestamp: accessToken.expiresOnTimestamp,
  };
}

function isAbortOrTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

function toAzureEntraTokenExchangeError(
  error: unknown,
): AzureEntraTokenExchangeError {
  if (error instanceof AzureEntraTokenExchangeError) return error;
  if (!(error instanceof Error)) {
    return new AzureEntraTokenExchangeError(String(error), null, false);
  }

  if (error instanceof AuthenticationError) {
    const status = error.statusCode ?? null;
    const isTransient = status === null || status === 429 || status >= 500;
    return new AzureEntraTokenExchangeError(
      `Failed to obtain a Microsoft Entra ID access token: ${error.message}`,
      status,
      !isTransient,
      { cause: error },
    );
  }

  if (
    error instanceof AuthenticationRequiredError ||
    error instanceof CredentialUnavailableError
  ) {
    return new AzureEntraTokenExchangeError(
      `Failed to obtain a Microsoft Entra ID access token: ${error.message}`,
      401,
      true,
      { cause: error },
    );
  }

  if (error instanceof AggregateAuthenticationError) {
    const innerErrors = Array.isArray(error.errors) ? error.errors : [];
    const hasTransientError = innerErrors.some((inner) => {
      if (isAbortOrTimeoutError(inner)) return true;
      if (inner instanceof AuthenticationError) {
        const status = inner.statusCode ?? 0;
        return status === 429 || status >= 500;
      }
      return (
        !(inner instanceof CredentialUnavailableError) &&
        !(inner instanceof AuthenticationRequiredError)
      );
    });
    return new AzureEntraTokenExchangeError(
      `Failed to obtain a Microsoft Entra ID access token: ${error.message}`,
      hasTransientError ? null : 401,
      !hasTransientError,
      { cause: error },
    );
  }

  return new AzureEntraTokenExchangeError(
    `Failed to obtain a Microsoft Entra ID access token: ${error.message}`,
    null,
    false,
    { cause: error },
  );
}
