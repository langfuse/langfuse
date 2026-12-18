import {
  AuthenticationError,
  CredentialUnavailableError,
} from "@azure/identity";
import { APICallError, generateText } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildAzureModel, translateAzureBaseURL } from "./azure";
import {
  AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE,
  AzureEntraTokenExchangeError,
  getAzureEntraAccessToken,
} from "./azureAuth";

vi.mock("./azureAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./azureAuth")>()),
  getAzureEntraAccessToken: vi.fn(),
}));

describe("translateAzureBaseURL", () => {
  it("strips the trailing /deployments segment", () => {
    expect(
      translateAzureBaseURL(
        "https://my-instance.openai.azure.com/openai/deployments",
      ),
    ).toEqual({
      ok: true,
      value: "https://my-instance.openai.azure.com/openai",
    });
  });

  it("tolerates trailing slashes", () => {
    expect(
      translateAzureBaseURL(
        "https://my-instance.openai.azure.com/openai/deployments/",
      ),
    ).toEqual({
      ok: true,
      value: "https://my-instance.openai.azure.com/openai",
    });
  });

  it("strips deployment-specific base URLs", () => {
    expect(
      translateAzureBaseURL(
        "https://my-instance.openai.azure.com/openai/deployments/gpt4o-deployment",
      ),
    ).toEqual({
      ok: true,
      value: "https://my-instance.openai.azure.com/openai",
    });
  });

  it("strips full chat completion base URLs", () => {
    expect(
      translateAzureBaseURL(
        "https://my-instance.openai.azure.com/openai/deployments/gpt4o-deployment/chat/completions?api-version=2025-02-01-preview",
      ),
    ).toEqual({
      ok: true,
      value: "https://my-instance.openai.azure.com/openai",
    });
  });

  it("declines a missing base URL", () => {
    expect(translateAzureBaseURL(undefined).ok).toBe(false);
    expect(translateAzureBaseURL(null).ok).toBe(false);
    expect(translateAzureBaseURL("").ok).toBe(false);
  });

  it("passes through base URLs without the /deployments suffix", () => {
    expect(
      translateAzureBaseURL("https://my-proxy.example.com/openai"),
    ).toEqual({
      ok: true,
      value: "https://my-proxy.example.com/openai",
    });
  });

  it("does not strip non-deployments path segments containing deployments", () => {
    expect(
      translateAzureBaseURL("https://my-proxy.example.com/deployments-proxy"),
    ).toEqual({
      ok: true,
      value: "https://my-proxy.example.com/deployments-proxy",
    });
  });
});

describe("buildAzureModel with a service principal", () => {
  const servicePrincipal = {
    tenantId: "00000000-0000-0000-0000-000000000001",
    clientId: "client-id-1",
    clientSecret: "client-secret-1",
  };

  afterEach(() => {
    vi.mocked(getAzureEntraAccessToken).mockReset();
  });

  it("sends an Entra ID bearer token instead of an api-key header", async () => {
    vi.mocked(getAzureEntraAccessToken).mockResolvedValue("entra-token");
    let requestHeaders: Headers | undefined;
    const fetchStub: typeof fetch = async (_input, init) => {
      requestHeaders = new Headers(init?.headers);
      return Response.json({
        id: "chatcmpl-1",
        object: "chat.completion",
        created: 0,
        model: "gpt-4o",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "Hi" },
            finish_reason: "stop",
          },
        ],
      });
    };

    await generateText({
      model: buildAzureModel({
        modelId: "gpt-4o",
        apiKey: JSON.stringify(servicePrincipal),
        baseURL: "https://my-instance.openai.azure.com/openai/deployments",
        fetch: fetchStub,
      }),
      prompt: "Hello",
      maxRetries: 0,
    });

    expect(getAzureEntraAccessToken).toHaveBeenCalledWith({
      credential: { type: "service-principal", ...servicePrincipal },
      scope: AZURE_COGNITIVE_SERVICES_TOKEN_SCOPE,
    });
    expect(requestHeaders?.get("authorization")).toBe("Bearer entra-token");
    expect(requestHeaders?.has("api-key")).toBe(false);
  });

  it.each([
    {
      name: "credentials Entra rejected as a non-retryable 401",
      exchangeError: new AzureEntraTokenExchangeError(
        "invalid_client",
        400,
        true,
        { cause: new AuthenticationError(400, { error: "invalid_client" }) },
      ),
      expected: { statusCode: 401, isRetryable: false },
    },
    {
      name: "a token exchange that never reached Entra as retryable",
      exchangeError: new AzureEntraTokenExchangeError(
        "network_error",
        401,
        true,
        {
          cause: new CredentialUnavailableError("network_error"),
        },
      ),
      expected: { statusCode: undefined, isRetryable: true },
    },
  ])("reports $name", async ({ exchangeError, expected }) => {
    vi.mocked(getAzureEntraAccessToken).mockRejectedValue(exchangeError);

    const error = await generateText({
      model: buildAzureModel({
        modelId: "gpt-4o",
        apiKey: JSON.stringify(servicePrincipal),
        baseURL: "https://my-instance.openai.azure.com/openai/deployments",
        fetch: () => Promise.reject(new Error("must not be called")),
      }),
      prompt: "Hello",
      maxRetries: 0,
    }).catch((caught: unknown) => caught);

    expect(APICallError.isInstance(error)).toBe(true);
    expect(error).toMatchObject(expected);
  });
});
