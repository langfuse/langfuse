import {
  AggregateAuthenticationError,
  AuthenticationError,
  AuthenticationRequiredError,
  CredentialUnavailableError,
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

const identityMock = vi.hoisted(() => ({
  clientSecretCalls: [] as unknown[][],
  workloadIdentityCalls: [] as unknown[][],
  managedIdentityCalls: [] as unknown[][],
  workloadIdentityConstructorError: undefined as Error | undefined,
  getToken: vi.fn(),
}));

vi.mock("@azure/identity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@azure/identity")>();
  return {
    ...actual,
    ClientSecretCredential: class {
      constructor(...args: unknown[]) {
        identityMock.clientSecretCalls.push(args);
      }
      getToken(scope: string, options?: unknown) {
        return identityMock.getToken("service-principal", scope, options);
      }
    },
    WorkloadIdentityCredential: class {
      constructor(...args: unknown[]) {
        identityMock.workloadIdentityCalls.push(args);
        if (identityMock.workloadIdentityConstructorError) {
          throw identityMock.workloadIdentityConstructorError;
        }
      }
    },
    ManagedIdentityCredential: class {
      constructor(...args: unknown[]) {
        identityMock.managedIdentityCalls.push(args);
      }
      getToken(scope: string, options?: unknown) {
        return identityMock.getToken("managed-identity-only", scope, options);
      }
    },
    ChainedTokenCredential: class {
      getToken(scope: string, options?: unknown) {
        return identityMock.getToken("managed-identity", scope, options);
      }
    },
  };
});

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
    identityMock.clientSecretCalls.length = 0;
    identityMock.workloadIdentityCalls.length = 0;
    identityMock.managedIdentityCalls.length = 0;
    identityMock.workloadIdentityConstructorError = undefined;
    identityMock.getToken.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("caches tokens per (credential, scope), deduplicates in-flight calls, and refreshes proactively", async () => {
    let callCount = 0;
    identityMock.getToken.mockImplementation(
      async (_kind: string, scope: string) => {
        callCount += 1;
        return {
          token: `token-${scope}-${callCount}`,
          expiresOnTimestamp: Date.now() + 60 * 60 * 1000,
        };
      },
    );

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
    expect(identityMock.getToken).toHaveBeenCalledTimes(1);

    // A different scope gets its own cache entry.
    const cogToken = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE,
    });
    expect(cogToken).toBe(`token-${AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE}-2`);
    expect(identityMock.getToken).toHaveBeenCalledTimes(2);

    // Inside the 10m proactive refresh window (>5m left), returns cached token
    // immediately and triggers one background refresh.
    vi.advanceTimersByTime(52 * 60 * 1000);
    const stillValid = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
    });
    expect(stillValid).toBe(`token-${AZURE_FOUNDRY_TOKEN_SCOPE}-1`);
    await vi.advanceTimersByTimeAsync(0);
    expect(identityMock.getToken).toHaveBeenCalledTimes(3);

    const refreshed = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
    });
    expect(refreshed).toBe(`token-${AZURE_FOUNDRY_TOKEN_SCOPE}-3`);
  });

  it("backs off for 30s on failure unless bypassFailureBackoff is set, and classifies credential vs transient errors", async () => {
    identityMock.getToken.mockRejectedValueOnce(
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
    expect(identityMock.getToken).toHaveBeenCalledTimes(1);

    // Interactive tests bypass backoff.
    identityMock.getToken.mockRejectedValueOnce(new Error("ECONNRESET"));
    const err2 = await getAzureEntraAccessToken({
      credential,
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
      bypassFailureBackoff: true,
    }).catch((e: unknown) => e);
    expect(err2).toMatchObject({
      status: null,
      isCredentialError: false,
    });
    expect(identityMock.getToken).toHaveBeenCalledTimes(2);
  });

  it("forwards optional user-assigned clientId to workload and managed identity credentials and classifies aggregate errors", async () => {
    identityMock.getToken.mockResolvedValueOnce({
      token: "mi-token",
      expiresOnTimestamp: Date.now() + 60 * 60 * 1000,
    });

    const token = await getAzureEntraAccessToken({
      credential: {
        type: "default-credentials",
        managedIdentityClientId: "user-assigned-mi-id",
      },
      scope: AZURE_FOUNDRY_TOKEN_SCOPE,
    });
    expect(token).toBe("mi-token");
    expect(identityMock.workloadIdentityCalls[0]?.[0]).toMatchObject({
      clientId: "user-assigned-mi-id",
    });
    expect(identityMock.managedIdentityCalls[0]?.[0]).toBe(
      "user-assigned-mi-id",
    );

    identityMock.getToken.mockRejectedValueOnce(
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

  it("falls back to ManagedIdentityCredential when WorkloadIdentityCredential throws CredentialUnavailableError in its constructor", async () => {
    identityMock.workloadIdentityConstructorError =
      new CredentialUnavailableError("AZURE_FEDERATED_TOKEN_FILE is missing");
    identityMock.getToken.mockResolvedValueOnce({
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
    expect(identityMock.getToken).toHaveBeenCalledWith(
      "managed-identity-only",
      AZURE_FOUNDRY_TOKEN_SCOPE,
      expect.anything(),
    );
    expect(identityMock.managedIdentityCalls[0]?.[0]).toBe("vm-mi-client-id");
  });
});
