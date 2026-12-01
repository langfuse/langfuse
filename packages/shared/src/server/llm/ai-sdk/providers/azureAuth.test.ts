import {
  AggregateAuthenticationError,
  AuthenticationError,
  AuthenticationRequiredError,
  ClientSecretCredential,
  CredentialUnavailableError,
  ManagedIdentityCredential,
  WorkloadIdentityCredential,
} from "@azure/identity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AZURE_USE_DEFAULT_CREDENTIALS,
  parseAzureCredential,
} from "../../../../interfaces/customLLMProviderConfigSchemas";
import {
  AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE,
  AZURE_FOUNDRY_TOKEN_SCOPE,
  AzureEntraTokenExchangeError,
  getAzureEntraAccessToken,
} from "./azureAuth";

describe("parseAzureCredential", () => {
  const servicePrincipal = {
    tenantId: "00000000-0000-0000-0000-000000000001",
    clientId: "client-id-1",
    clientSecret: "client-secret-1",
  };

  it("parses API keys, service principals, and managed identity credentials", () => {
    expect(parseAzureCredential("plain-api-key")).toEqual({
      type: "api-key",
      apiKey: "plain-api-key",
    });
    expect(parseAzureCredential(AZURE_USE_DEFAULT_CREDENTIALS)).toEqual({
      type: "default-credentials",
    });
    expect(
      parseAzureCredential(
        JSON.stringify({ managedIdentityClientId: "  user-mi-client-id  " }),
      ),
    ).toEqual({
      type: "default-credentials",
      managedIdentityClientId: "user-mi-client-id",
    });
    expect(parseAzureCredential(JSON.stringify(servicePrincipal))).toEqual({
      type: "service-principal",
      ...servicePrincipal,
    });
  });

  it("rejects malformed JSON, path-traversal tenant IDs, and unknown fields", () => {
    expect(() => parseAzureCredential("{broken")).toThrow(
      /Invalid Azure Entra ID credentials/,
    );
    expect(() =>
      parseAzureCredential(
        JSON.stringify({ ...servicePrincipal, tenantId: "../evil" }),
      ),
    ).toThrow(/Tenant ID/);
    expect(() =>
      parseAzureCredential(JSON.stringify({ ...servicePrincipal, extra: 1 })),
    ).toThrow(/Invalid Azure Entra ID credentials/);
    expect(() =>
      parseAzureCredential(JSON.stringify({ managedIdentityClientId: "   " })),
    ).toThrow(/Invalid Azure managed identity configuration/);
  });
});

describe("getAzureEntraAccessToken", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    vi.stubEnv("AZURE_TENANT_ID", "");
    vi.stubEnv("AZURE_CLIENT_ID", "");
    vi.stubEnv("AZURE_FEDERATED_TOKEN_FILE", "");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("caches tokens per (credential, scope), deduplicates in-flight calls, and refreshes proactively", async () => {
    let callCount = 0;
    const getTokenSpy = vi
      .spyOn(ClientSecretCredential.prototype, "getToken")
      .mockImplementation(async (scope) => {
        callCount += 1;
        return {
          token: `token-${String(scope)}-${callCount}`,
          expiresOnTimestamp: Date.now() + 60 * 60 * 1000,
        };
      });

    const credential = {
      type: "service-principal" as const,
      tenantId: "tenant-cache-test",
      clientId: "client-cache-test",
      clientSecret: "secret-cache-test",
    };

    // Concurrent calls share a single token exchange.
    const [first, second] = await Promise.all([
      getAzureEntraAccessToken({
        credential,
        scope: AZURE_FOUNDRY_TOKEN_SCOPE,
      }),
      getAzureEntraAccessToken({
        credential,
        scope: AZURE_FOUNDRY_TOKEN_SCOPE,
      }),
    ]);
    expect(first).toBe(`token-${AZURE_FOUNDRY_TOKEN_SCOPE}-1`);
    expect(second).toBe(first);
    expect(getTokenSpy).toHaveBeenCalledTimes(1);

    // A different scope gets its own cache entry.
    const cogToken = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE,
    });
    expect(cogToken).toBe(`token-${AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE}-2`);
    expect(getTokenSpy).toHaveBeenCalledTimes(2);

    // Inside the 10m proactive refresh window (>5m left), returns cached token
    // immediately and triggers one background refresh.
    vi.advanceTimersByTime(52 * 60 * 1000);
    const stillValid = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
    });
    expect(stillValid).toBe(`token-${AZURE_FOUNDRY_TOKEN_SCOPE}-1`);
    await vi.advanceTimersByTimeAsync(0);
    expect(getTokenSpy).toHaveBeenCalledTimes(3);

    const refreshed = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
    });
    expect(refreshed).toBe(`token-${AZURE_FOUNDRY_TOKEN_SCOPE}-3`);
  });

  it("backs off for 30s on failure unless forceRefresh is set, and forceRefresh replaces cached tokens", async () => {
    const getTokenSpy = vi
      .spyOn(ClientSecretCredential.prototype, "getToken")
      .mockRejectedValueOnce(
        new AuthenticationError(400, {
          error: "invalid_client",
          error_description: "AADSTS7000215: Invalid client secret provided.",
        }),
      );

    const credential = {
      type: "service-principal" as const,
      tenantId: "tenant-backoff-test",
      clientId: "client-backoff-test",
      clientSecret: "bad-secret",
    };

    const err1 = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
    }).catch((e: unknown) => e);
    expect(err1).toBeInstanceOf(AzureEntraTokenExchangeError);
    expect(err1).toMatchObject({
      status: 400,
      isCredentialError: true,
    });

    // Cached failure prevents a second Entra call during backoff.
    await expect(
      getAzureEntraAccessToken({
        credential,
        scope: AZURE_FOUNDRY_TOKEN_SCOPE,
      }),
    ).rejects.toBe(err1);
    expect(getTokenSpy).toHaveBeenCalledTimes(1);

    // Interactive tests bypass backoff and fetch a fresh token.
    getTokenSpy.mockRejectedValueOnce(new Error("ECONNRESET"));
    const err2 = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
      forceRefresh: true,
    }).catch((e: unknown) => e);
    expect(err2).toMatchObject({
      status: null,
      isCredentialError: false,
    });
    expect(getTokenSpy).toHaveBeenCalledTimes(2);

    // forceRefresh also bypasses a still-valid cached token (e.g. after RBAC changes).
    getTokenSpy
      .mockResolvedValueOnce({
        token: "pre-rbac-token",
        expiresOnTimestamp: Date.now() + 60 * 60 * 1000,
      })
      .mockResolvedValueOnce({
        token: "post-rbac-token",
        expiresOnTimestamp: Date.now() + 60 * 60 * 1000,
      });

    await expect(
      getAzureEntraAccessToken({
        credential,
        scope: AZURE_FOUNDRY_TOKEN_SCOPE,
        forceRefresh: true,
      }),
    ).resolves.toBe("pre-rbac-token");
    await expect(
      getAzureEntraAccessToken({
        credential,
        scope: AZURE_FOUNDRY_TOKEN_SCOPE,
        forceRefresh: true,
      }),
    ).resolves.toBe("post-rbac-token");
    // Subsequent cached lookups serve the refreshed token.
    await expect(
      getAzureEntraAccessToken({
        credential,
        scope: AZURE_FOUNDRY_TOKEN_SCOPE,
      }),
    ).resolves.toBe("post-rbac-token");
    expect(getTokenSpy).toHaveBeenCalledTimes(4);
  });

  it("falls back to real ManagedIdentityCredential when AKS workload-identity env vars are absent", async () => {
    const managedIdentitySpy = vi
      .spyOn(ManagedIdentityCredential.prototype, "getToken")
      .mockResolvedValueOnce({
        token: "imds-managed-identity-token",
        expiresOnTimestamp: Date.now() + 60 * 60 * 1000,
      });

    const token = await getAzureEntraAccessToken({
      credential: {
        type: "default-credentials",
        managedIdentityClientId: "vm-mi-client-id",
      },
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
    });
    expect(token).toBe("imds-managed-identity-token");
    expect(managedIdentitySpy).toHaveBeenCalledTimes(1);

    managedIdentitySpy.mockRejectedValueOnce(
      new AggregateAuthenticationError(
        [
          new CredentialUnavailableError("no workload identity"),
          new AuthenticationRequiredError({
            scopes: [AZURE_FOUNDRY_TOKEN_SCOPE],
            message: "no managed identity",
          }),
        ],
        "no identity available",
      ),
    );
    await expect(
      getAzureEntraAccessToken({
        credential: {
          type: "default-credentials",
          managedIdentityClientId: "missing-mi-id",
        },
        scope: AZURE_FOUNDRY_TOKEN_SCOPE,
      }),
    ).rejects.toMatchObject({
      status: 401,
      isCredentialError: true,
    });
  });

  it("chains AKS WorkloadIdentityCredential ahead of ManagedIdentityCredential when workload-identity env vars are set", async () => {
    vi.stubEnv("AZURE_TENANT_ID", "00000000-0000-0000-0000-000000000001");
    vi.stubEnv("AZURE_FEDERATED_TOKEN_FILE", "/var/run/secrets/azure/token");

    const workloadSpy = vi
      .spyOn(WorkloadIdentityCredential.prototype, "getToken")
      .mockResolvedValueOnce({
        token: "aks-workload-identity-token",
        expiresOnTimestamp: Date.now() + 60 * 60 * 1000,
      });
    const managedIdentitySpy = vi.spyOn(
      ManagedIdentityCredential.prototype,
      "getToken",
    );

    const token = await getAzureEntraAccessToken({
      credential: {
        type: "default-credentials",
        managedIdentityClientId: "aks-user-assigned-id",
      },
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
    });
    expect(token).toBe("aks-workload-identity-token");
    expect(workloadSpy).toHaveBeenCalledTimes(1);
    expect(managedIdentitySpy).not.toHaveBeenCalled();
  });
});
