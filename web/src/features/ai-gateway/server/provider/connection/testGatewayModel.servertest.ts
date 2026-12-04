import { describe, expect, it, vi } from "vitest";
import type * as SharedServer from "@langfuse/shared/src/server";
import type * as BedrockRoleCredentials from "@langfuse/shared/src/server/ee/bedrockRoleAuth/bedrockRoleCredentials";

import { getGatewayFetch } from "@/src/features/ai-gateway/server/provider/getGatewayFetch";

import { encodeBedrockCredential } from "@/src/features/ai-gateway/server/provider/bedrock";
import { testGatewayModel } from "@/src/features/ai-gateway/server/provider/connection/testGatewayModel";

const assumeGatewayBedrockRole = vi.hoisted(() =>
  vi.fn(async () => ({
    accessKeyId: "ASIA-TEST-MODEL-KEY",
    secretAccessKey: "test-model-secret-key",
    sessionToken: "test-model-session-token",
  })),
);

const getAzureEntraAccessToken = vi.hoisted(() =>
  vi.fn(async () => "azure-entra-model-token"),
);

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedServer>();
  return {
    ...actual,
    getAzureEntraAccessToken,
  };
});

vi.mock(
  "@langfuse/shared/src/server/ee/bedrockRoleAuth/bedrockRoleCredentials",
  async (importOriginal) => ({
    ...(await importOriginal<typeof BedrockRoleCredentials>()),
    createGatewayBedrockRoleCredentialProvider: vi.fn(
      () => assumeGatewayBedrockRole,
    ),
  }),
);

vi.mock("@/src/features/ai-gateway/server/provider/getGatewayFetch", () => ({
  getGatewayFetch: vi.fn(),
}));

describe("testGatewayModel", () => {
  it("tests a Bedrock Claude model on the Anthropic route and surfaces the provider message", async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ message: "Model is not available" }), {
          status: 400,
        }),
    );

    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);
    const result = await testGatewayModel({
      provider: "BEDROCK",
      config: { region: "eu-central-1" },
      baseURL: null,
      extraHeaders: {},
      credential: encodeBedrockCredential("bedrock-key"),
      model: "eu.anthropic.claude-opus-4-8",
    });

    expect(result).toEqual({
      success: false,
      status: "400 Bad Request",
      error: "Model is not available",
    });
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://bedrock-runtime.eu-central-1.amazonaws.com/anthropic/v1/messages",
    );
    expect(init?.headers).toMatchObject({ "x-api-key": "bedrock-key" });
  });

  it("surfaces xAI's string error message", async () => {
    vi.mocked(getGatewayFetch).mockReturnValue(async () =>
      Response.json(
        { code: "invalid-argument", error: "Model grok-x does not exist." },
        { status: 400 },
      ),
    );
    const result = await testGatewayModel({
      provider: "XAI",
      config: null,
      baseURL: null,
      extraHeaders: {},
      credential: "xai-key",
      model: "grok-x",
    });

    expect(result).toMatchObject({
      success: false,
      error: "Model grok-x does not exist.",
    });
  });

  it("surfaces Google AI Studio's error message from its array body", async () => {
    vi.mocked(getGatewayFetch).mockReturnValue(async () =>
      Response.json(
        [
          {
            error: {
              code: 400,
              message: "Please pass a valid API key",
              status: "INVALID_ARGUMENT",
            },
          },
        ],
        { status: 400 },
      ),
    );
    const result = await testGatewayModel({
      provider: "GOOGLE_AI_STUDIO",
      config: null,
      baseURL: null,
      extraHeaders: {},
      credential: "gemini-key",
      model: "gemini-3.5-flash",
    });

    expect(result).toMatchObject({
      success: false,
      error: "Please pass a valid API key",
    });
  });

  it("prefers a top-level message over a status name in `error`", async () => {
    vi.mocked(getGatewayFetch).mockReturnValue(async () =>
      Response.json(
        {
          statusCode: 400,
          error: "Bad Request",
          message: "Model not deployed",
        },
        { status: 400 },
      ),
    );
    const result = await testGatewayModel({
      provider: "OPENAI",
      config: null,
      baseURL: "https://proxy.example/v1",
      extraHeaders: {},
      credential: "sk-test",
      model: "gpt-x",
    });

    expect(result).toMatchObject({
      success: false,
      error: "Model not deployed",
    });
  });

  it("tries each route for an application inference profile ARN until one answers", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith("/anthropic/v1/messages")
        ? new Response(JSON.stringify({ message: "Unsupported" }), {
            status: 404,
          })
        : new Response("{}", { status: 200 }),
    );

    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);
    const result = await testGatewayModel({
      provider: "BEDROCK",
      config: { region: "eu-central-1" },
      baseURL: null,
      extraHeaders: {},
      credential: encodeBedrockCredential("bedrock-key"),
      model:
        "arn:aws:bedrock:eu-central-1:123456789012:application-inference-profile/abc123",
    });

    expect(result).toEqual({ success: true, durationMs: expect.any(Number) });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://bedrock-runtime.eu-central-1.amazonaws.com/anthropic/v1/messages",
      "https://bedrock-runtime.eu-central-1.amazonaws.com/openai/v1/chat/completions",
    ]);
  });

  it("accepts an OpenAI model that only serves Chat Completions", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith("/responses")
        ? new Response(JSON.stringify({ message: "Unsupported" }), {
            status: 400,
          })
        : new Response("{}", { status: 200 }),
    );

    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);
    const result = await testGatewayModel({
      provider: "OPENAI",
      config: {},
      baseURL: null,
      extraHeaders: {},
      credential: "openai-key",
      model: "ft:gpt-4o-mini:acme::abc123",
    });

    expect(result).toEqual({ success: true, durationMs: expect.any(Number) });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://api.openai.com/v1/responses",
      "https://api.openai.com/v1/chat/completions",
    ]);
  });

  it("tests a Vercel decision model on the Decisions route", async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () => new Response("{}", { status: 200 }),
    );

    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);
    const result = await testGatewayModel({
      provider: "VERCEL",
      config: {},
      baseURL: null,
      extraHeaders: {},
      credential: "vck-key",
      model: "openai/gpt-6-luna-decisions",
      reportedFormats: ["openai.decisions"],
    });

    expect(result).toEqual({ success: true, durationMs: expect.any(Number) });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://ai-gateway.vercel.sh/v1/decisions",
    ]);
  });

  it("tests an OpenAI embedding model on the Embeddings route", async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () => new Response("{}", { status: 200 }),
    );

    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);
    const result = await testGatewayModel({
      provider: "OPENAI",
      config: {},
      baseURL: null,
      extraHeaders: {},
      credential: "openai-key",
      model: "text-embedding-3-small",
    });

    expect(result).toEqual({ success: true, durationMs: expect.any(Number) });
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(url).toBe("https://api.openai.com/v1/embeddings");
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "text-embedding-3-small",
      input: "Hi",
    });
  });

  it("sends OpenAI tests to a custom base URL without letting extra headers replace the credential", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}"));

    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);
    const result = await testGatewayModel({
      provider: "OPENAI",
      config: null,
      baseURL: "https://llm-proxy.example/openai/v1",
      extraHeaders: { "x-team": "research", authorization: "Bearer other" },
      credential: "sk-test",
      model: "gpt-4.1",
    });

    expect(result).toEqual({ success: true, durationMs: expect.any(Number) });
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe("https://llm-proxy.example/openai/v1/responses");
    expect(init?.headers).toMatchObject({
      "x-team": "research",
      authorization: "Bearer sk-test",
    });
  });

  it("signs Bedrock model tests with AWS SigV4 when using IAM role auth", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}"));
    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);

    const result = await testGatewayModel({
      provider: "BEDROCK",
      config: { region: "us-east-1" },
      baseURL: null,
      extraHeaders: {},
      credential: encodeBedrockCredential(
        JSON.stringify({
          roleArn: "arn:aws:iam::123456789012:role/langfuse-bedrock",
        }),
      ),
      organizationId: "org-1",
      externalId: "encrypted-external-id",
      model: "us.openai.gpt-5.4",
    });

    expect(result).toEqual({ success: true, durationMs: expect.any(Number) });
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe(
      "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1/chat/completions",
    );
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=ASIA-TEST-MODEL-KEY\/\d{8}\/us-east-1\/bedrock\/aws4_request,/,
    );
    expect(headers.get("x-amz-security-token")).toBe(
      "test-model-session-token",
    );
  });

  it("uses Bearer auth for Azure Entra ID and x-api-key for Azure API keys on Anthropic Messages", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}"));
    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);

    await expect(
      testGatewayModel({
        provider: "AZURE",
        config: null,
        baseURL: "https://contoso.services.ai.azure.com",
        extraHeaders: {},
        credential: JSON.stringify({
          tenantId: "00000000-0000-0000-0000-000000000001",
          clientId: "11111111-1111-1111-1111-111111111111",
          clientSecret: "sp-secret",
        }),
        model: "claude-sonnet",
        reportedFormats: ["anthropic.messages"],
      }),
    ).resolves.toEqual({ success: true, durationMs: expect.any(Number) });

    const [entraUrl, entraInit] = fetcher.mock.calls[0] ?? [];
    expect(entraUrl).toBe(
      "https://contoso.services.ai.azure.com/anthropic/v1/messages",
    );
    const entraHeaders = new Headers(entraInit?.headers);
    expect(entraHeaders.get("authorization")).toBe(
      "Bearer azure-entra-model-token",
    );
    expect(entraHeaders.get("x-api-key")).toBeNull();

    await expect(
      testGatewayModel({
        provider: "AZURE",
        config: null,
        baseURL: "https://contoso.services.ai.azure.com",
        extraHeaders: {},
        credential: "azure-api-key",
        model: "claude-sonnet",
        reportedFormats: ["anthropic.messages"],
      }),
    ).resolves.toEqual({ success: true, durationMs: expect.any(Number) });

    const [, apiKeyInit] = fetcher.mock.calls[1] ?? [];
    const apiKeyHeaders = new Headers(apiKeyInit?.headers);
    expect(apiKeyHeaders.get("x-api-key")).toBe("azure-api-key");
    expect(apiKeyHeaders.get("authorization")).toBeNull();
  });

  it("tests Alibaba Cloud chat and embedding models on their respective routes", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}"));
    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);

    const chatResult = await testGatewayModel({
      provider: "ALIBABA_CLOUD",
      config: { region: "ap-southeast-1" },
      baseURL: null,
      extraHeaders: {},
      credential: "sk-alibaba-key",
      model: "qwen4-max",
    });
    expect(chatResult).toEqual({
      success: true,
      durationMs: expect.any(Number),
    });
    expect(fetcher.mock.calls[0]?.[0]).toBe(
      "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
    );

    const embeddingResult = await testGatewayModel({
      provider: "ALIBABA_CLOUD",
      config: { region: "eu-central-1", workspaceId: "llm-abc123" },
      baseURL: null,
      extraHeaders: {},
      credential: "sk-alibaba-key",
      model: "text-embedding-v4",
      reportedFormats: ["openai.embeddings"],
    });
    expect(embeddingResult).toEqual({
      success: true,
      durationMs: expect.any(Number),
    });
    expect(fetcher.mock.calls[1]?.[0]).toBe(
      "https://llm-abc123.eu-central-1.maas.aliyuncs.com/compatible-mode/v1/embeddings",
    );
  });

  it("tests Fireworks listed chat, listed embedding and custom embedding models on their routes", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) =>
      String(input).endsWith("/chat/completions")
        ? new Response(JSON.stringify({ message: "Not a chat model" }), {
            status: 400,
          })
        : new Response("{}", { status: 200 }),
    );
    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);

    await expect(
      testGatewayModel({
        provider: "FIREWORKS",
        config: null,
        baseURL: null,
        extraHeaders: {},
        credential: "fw-key",
        model: "accounts/fireworks/models/deepseek-v3p1",
        reportedFormats: [
          "openai.responses",
          "openai.chat-completions",
          "anthropic.messages",
        ],
      }),
    ).resolves.toMatchObject({ success: false, error: "Not a chat model" });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://api.fireworks.ai/inference/v1/chat/completions",
    ]);

    fetcher.mockClear();
    await expect(
      testGatewayModel({
        provider: "FIREWORKS",
        config: null,
        baseURL: null,
        extraHeaders: {},
        credential: "fw-key",
        model: "accounts/fireworks/models/qwen3-embedding-8b",
        reportedFormats: ["openai.embeddings"],
      }),
    ).resolves.toEqual({ success: true, durationMs: expect.any(Number) });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://api.fireworks.ai/inference/v1/embeddings",
    ]);

    fetcher.mockClear();
    await expect(
      testGatewayModel({
        provider: "FIREWORKS",
        config: null,
        baseURL: null,
        extraHeaders: {},
        credential: "fw-key",
        model: "nomic-ai/nomic-embed-text-v1.5",
      }),
    ).resolves.toEqual({ success: true, durationMs: expect.any(Number) });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://api.fireworks.ai/inference/v1/chat/completions",
      "https://api.fireworks.ai/inference/v1/embeddings",
    ]);
  });
});
