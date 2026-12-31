import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@langfuse/shared/src/db";
import { encrypt } from "@langfuse/shared/encryption";
import type * as SharedServer from "@langfuse/shared/src/server";
import type * as BedrockRoleCredentials from "@langfuse/shared/src/server/ee/bedrockRoleAuth/bedrockRoleCredentials";
import { VertexTokenExchangeError } from "@langfuse/shared/src/server";
import type { Redis } from "ioredis";

import { GatewayModelCatalogService } from "@/src/features/ai-gateway/server/provider/models/gatewayModelCatalogService";
import { getGatewayFetch } from "@/src/features/ai-gateway/server/provider/getGatewayFetch";
import {
  __test as gatewayModelsService,
  GatewayModelsService,
} from "@/src/features/ai-gateway/server/provider/models/gatewayModelsService";
import { alibabaCloudModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/alibabaCloud";
import { anthropicModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/anthropic";
import { bedrockModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/bedrock";
import { googleAiStudioModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/googleAiStudio";
import { openAiModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/openAi";
import { openRouterModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/openRouter";
import { GatewayProviderService } from "@/src/features/ai-gateway/server/provider/connection/gatewayProviderService";
import { vercelModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/vercel";
import { vertexModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/vertex";
import { xaiModelDiscoveryAdapter } from "@/src/features/ai-gateway/server/provider/models/adapters/xai";
import type { GatewayModelCatalogEntry } from "@/src/features/ai-gateway/server/provider/models/types";

vi.mock("@/src/features/ai-gateway/server/provider/getGatewayFetch", () => ({
  getGatewayFetch: vi.fn(),
}));
const getVertexAccessToken = vi.hoisted(() =>
  vi.fn(async () => "vertex-access-token"),
);
const assumeGatewayBedrockRole = vi.hoisted(() =>
  vi.fn(async () => ({
    accessKeyId: "ASIA-DISCOVERY-KEY",
    secretAccessKey: "discovery-secret-key",
    sessionToken: "discovery-session-token",
  })),
);
vi.mock(
  "@langfuse/shared/src/server/ee/bedrockRoleAuth/bedrockRoleCredentials",
  async (importOriginal) => ({
    ...(await importOriginal<typeof BedrockRoleCredentials>()),
    createGatewayBedrockRoleCredentialProvider: vi.fn(
      () => assumeGatewayBedrockRole,
    ),
  }),
);
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof SharedServer>()),
  generateVertexAccessTokenForServiceAccount: getVertexAccessToken,
}));

const openAiModels = [
  { id: "gpt-5-chat-latest", created: 1, shutdown_date: "2026-07-23" },
  { id: "tts-1-hd", created: 1, shutdown_date: "2027-01-06" },
  { id: "gpt-5.2-pro", created: 1, shutdown_date: null },
  { id: "gpt-4o-mini", created: 1 },
  { id: "unparsable-shutdown", created: 1, shutdown_date: "soon" },
  { id: "non-string-shutdown", created: 1, shutdown_date: 20260101 },
];

const vertexServiceAccountKey = {
  type: "service_account",
  project_id: "my-project",
  private_key_id: "key-1",
  private_key: "unused",
  client_email: "gateway@my-project.iam.gserviceaccount.com",
  client_id: "1",
  auth_uri: "https://accounts.google.com/o/oauth2/auth",
  token_uri: "https://oauth2.googleapis.com/token",
  auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
  client_x509_cert_url:
    "https://www.googleapis.com/robot/v1/metadata/x509/gateway",
};

const respondWith = (body: unknown) => async () => Response.json(body);

const fetchOpenAiModelIds = async () => {
  const result = await openAiModelDiscoveryAdapter.fetchCatalog({
    credential: "sk-test",
    config: null,
    baseURL: null,
    extraHeaders: {},
    fetcher: respondWith({ data: openAiModels }),
  });
  return result.success ? result.models.map(({ id }) => id) : result.error;
};

describe("AI Gateway model discovery", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-03T10:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("drops OpenAI models whose shutdown date has passed", async () => {
    expect(await fetchOpenAiModelIds()).toEqual([
      "tts-1-hd",
      "gpt-5.2-pro",
      "gpt-4o-mini",
      "unparsable-shutdown",
      "non-string-shutdown",
    ]);
  });

  it("drops an OpenAI model at the start of its shutdown day", async () => {
    vi.setSystemTime(new Date("2027-01-06T00:00:00.000Z"));

    expect(await fetchOpenAiModelIds()).not.toContain("tts-1-hd");
  });

  it("reads an OpenAI-compatible model's creation time from `created` or Azure's `created_at`, else leaves it unknown", async () => {
    const result = await openAiModelDiscoveryAdapter.fetchCatalog({
      credential: "sk-test",
      config: null,
      baseURL: "https://my-resource.openai.azure.com/openai/v1",
      extraHeaders: {},
      fetcher: respondWith({
        data: [
          { id: "openai", created: 1_700_000_000 },
          { id: "azure", created_at: 1_700_000_000 },
          { id: "missing" },
          { id: "malformed", created: "yesterday", created_at: -1 },
        ],
      }),
    });

    expect(
      result.success
        ? result.models.map(({ id, createdAt }) => [id, createdAt])
        : result.error,
    ).toEqual([
      ["openai", "2023-11-14T22:13:20.000Z"],
      ["azure", "2023-11-14T22:13:20.000Z"],
      ["missing", "1970-01-01T00:00:00.000Z"],
      ["malformed", "1970-01-01T00:00:00.000Z"],
    ]);
  });

  it("caches an OpenAI catalog no longer than until its next shutdown", async () => {
    vi.setSystemTime(new Date("2027-01-05T23:58:00Z"));
    const redis = {
      get: vi.fn().mockResolvedValue(null),
      ttl: vi.fn().mockResolvedValue(-2),
      setex: vi.fn().mockResolvedValue("OK"),
    } as unknown as Redis;
    const prisma = {
      gatewayAiConnection: {
        findFirst: vi.fn().mockResolvedValue({
          id: "connection-1",
          organizationId: "org-1",
          provider: "OPENAI",
          encryptedCredential: encrypt("sk-test"),
          status: "ENABLED",
          allowedModels: null,
          customModels: [],
          updatedAt: new Date(0),
        }),
      },
    } as unknown as PrismaClient;
    vi.mocked(getGatewayFetch).mockReturnValue(
      respondWith({ data: openAiModels }),
    );
    const service = new GatewayModelCatalogService(prisma, redis);

    await service.getModelCatalog({
      organizationId: "org-1",
      connectionId: "connection-1",
    });

    expect(redis.setex).toHaveBeenCalledWith(
      "ai-gateway:models:v4:org-1:connection-1",
      120,
      expect.any(String),
    );
  });

  it("drops retired Anthropic models and keeps deprecated ones", async () => {
    const result = await anthropicModelDiscoveryAdapter.fetchCatalog({
      credential: "sk-ant-test",
      config: null,
      baseURL: null,
      extraHeaders: {},
      fetcher: respondWith({
        data: [
          {
            id: "claude-active",
            display_name: "Claude Active",
            created_at: "2026-01-01T00:00:00Z",
            lifecycle: "active",
          },
          {
            id: "claude-deprecated",
            display_name: "Claude Deprecated",
            created_at: "2025-01-01T00:00:00Z",
            lifecycle: "deprecated",
          },
          {
            id: "claude-retired",
            display_name: "Claude Retired",
            created_at: "2024-01-01T00:00:00Z",
            lifecycle: "retired",
          },
          {
            id: "claude-no-lifecycle",
            display_name: "Claude No Lifecycle",
            created_at: "2024-01-01T00:00:00Z",
          },
        ],
        has_more: false,
      }),
    });

    expect(result.success && result.models.map(({ id }) => id)).toEqual([
      "claude-active",
      "claude-deprecated",
      "claude-no-lifecycle",
    ]);
  });

  it("discovers OpenAI-shaped models via Bearer fallback for custom Anthropic base URLs without changing official Anthropic", async () => {
    const customFetcher = vi.fn<typeof fetch>(async (_input, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("authorization") === "Bearer sk-gateway") {
        return Response.json({
          object: "list",
          data: [
            {
              id: "claude-haiku-4-5",
              object: "model",
              created: 0,
              owned_by: "clickhouse",
            },
            {
              id: "claude-sonnet-4-6",
              object: "model",
              created: 1_700_000_000,
              owned_by: "clickhouse",
            },
          ],
        });
      }
      return Response.json(
        { error: { message: "missing bearer token" } },
        { status: 401 },
      );
    });

    const customResult = await anthropicModelDiscoveryAdapter.fetchCatalog({
      credential: "sk-gateway",
      config: null,
      baseURL: "https://inference.example/v1",
      extraHeaders: {},
      fetcher: customFetcher,
    });

    expect(customResult).toEqual({
      success: true,
      models: [
        {
          id: "claude-haiku-4-5",
          provider: "ANTHROPIC",
          canonicalSlug: "claude-haiku-4-5",
          displayName: "claude-haiku-4-5",
          createdAt: "1970-01-01T00:00:00.000Z",
        },
        {
          id: "claude-sonnet-4-6",
          provider: "ANTHROPIC",
          canonicalSlug: "claude-sonnet-4-6",
          displayName: "claude-sonnet-4-6",
          createdAt: "2023-11-14T22:13:20.000Z",
        },
      ],
      expiresAt: undefined,
    });
    expect(customFetcher).toHaveBeenCalledTimes(2);
    expect(
      new Headers(customFetcher.mock.calls[0]?.[1]?.headers).get("x-api-key"),
    ).toBe("sk-gateway");
    expect(
      new Headers(customFetcher.mock.calls[1]?.[1]?.headers).get(
        "authorization",
      ),
    ).toBe("Bearer sk-gateway");

    // Official Anthropic keeps strict x-api-key auth and schema validation.
    const officialAuthFetcher = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 401 }),
    );
    await expect(
      anthropicModelDiscoveryAdapter.fetchCatalog({
        credential: "sk-ant-bad",
        config: null,
        baseURL: null,
        extraHeaders: {},
        fetcher: officialAuthFetcher,
      }),
    ).resolves.toEqual({ success: false, error: "unauthorized" });
    expect(officialAuthFetcher).toHaveBeenCalledTimes(1);

    await expect(
      anthropicModelDiscoveryAdapter.fetchCatalog({
        credential: "sk-ant-test",
        config: null,
        baseURL: null,
        extraHeaders: {},
        fetcher: respondWith({
          object: "list",
          data: [{ id: "claude-haiku-4-5", created: 0 }],
        }),
      }),
    ).resolves.toEqual({ success: false, error: "provider_error" });
  });

  it("lists active, servable Bedrock foundation models and active inference profiles in the connection's region", async () => {
    const requestedUrls: string[] = [];
    const result = await bedrockModelDiscoveryAdapter.fetchCatalog({
      credential: JSON.stringify({ apiKey: "bedrock-test" }),
      config: { region: "eu-central-1" },
      baseURL: null,
      extraHeaders: {},
      fetcher: async (input) => {
        const url = new URL(String(input));
        requestedUrls.push(url.origin + url.pathname);
        return Response.json(
          url.pathname === "/foundation-models"
            ? {
                modelSummaries: [
                  {
                    modelId: "anthropic.claude-v1:0",
                    modelLifecycle: { status: "ACTIVE" },
                  },
                  { modelId: "amazon.nova-lite-v1:0" },
                  {
                    modelId: "anthropic.claude-v2:1",
                    modelLifecycle: { status: "LEGACY" },
                  },
                ],
              }
            : {
                inferenceProfileSummaries: [
                  { inferenceProfileId: "eu.openai.gpt-5", status: "ACTIVE" },
                  {
                    inferenceProfileId: "eu.amazon.nova-2-lite-v1:0",
                    status: "ACTIVE",
                  },
                  { inferenceProfileId: "eu.legacy", status: "INACTIVE" },
                ],
              },
        );
      },
    });

    expect(result.success && result.models.map(({ id }) => id)).toEqual([
      "anthropic.claude-v1:0",
      "eu.openai.gpt-5",
    ]);
    expect(requestedUrls).toEqual([
      "https://bedrock.eu-central-1.amazonaws.com/foundation-models",
      "https://bedrock.eu-central-1.amazonaws.com/inference-profiles",
    ]);
  });

  it("keeps Bedrock models it may list when another list is denied, and rejects other denials", async () => {
    const iamDenial = Response.json(
      {
        message:
          "User: arn:aws:iam::123456789012:user/gateway is not authorized to perform: bedrock:ListInferenceProfiles",
      },
      {
        status: 403,
        headers: { "x-amzn-ErrorType": "AccessDeniedException:http://aws/" },
      },
    );
    const fetchCatalog = (profilesResponse: Response) =>
      bedrockModelDiscoveryAdapter.fetchCatalog({
        credential: JSON.stringify({ apiKey: "bedrock-test" }),
        config: { region: "eu-central-1" },
        baseURL: null,
        extraHeaders: {},
        fetcher: async (input) =>
          new URL(String(input)).pathname === "/foundation-models"
            ? Response.json({
                modelSummaries: [{ modelId: "anthropic.claude-v1:0" }],
              })
            : profilesResponse,
      });

    const denied = await fetchCatalog(iamDenial);
    expect(denied.success && denied.models.map(({ id }) => id)).toEqual([
      "anthropic.claude-v1:0",
    ]);
    expect(denied.success && denied.modelListingDenied).toBe(true);
    await expect(
      fetchCatalog(
        Response.json(
          { __type: "AccessDeniedException", message: "Invalid API Key" },
          { status: 403 },
        ),
      ),
    ).resolves.toEqual({ success: false, error: "unauthorized" });
    await expect(
      fetchCatalog(
        Response.json(
          {
            message:
              "User: arn:aws:iam::123456789012:user/gateway is not authorized to perform: bedrock:CallWithBearerToken",
          },
          {
            status: 403,
            headers: {
              "x-amzn-ErrorType": "AccessDeniedException:http://aws/",
            },
          },
        ),
      ),
    ).resolves.toEqual({ success: false, error: "unauthorized" });
  });

  it("treats a Vertex AI key Google rejects as unauthorized and an unreachable Google as retryable", async () => {
    const tokenError = (status: number | null) =>
      new VertexTokenExchangeError("token exchange failed", status);
    const fetchCatalogError = async (error: Error) => {
      getVertexAccessToken.mockRejectedValueOnce(error);
      const result = await vertexModelDiscoveryAdapter.fetchCatalog({
        credential: JSON.stringify(vertexServiceAccountKey),
        config: { location: "global" },
        baseURL: null,
        extraHeaders: {},
        fetcher: respondWith({}),
      });
      return result.success ? null : result.error;
    };

    expect(await fetchCatalogError(tokenError(400))).toBe("unauthorized");
    expect(await fetchCatalogError(tokenError(null))).toBe("timeout");

    const listingError = async (status: number) => {
      const result = await vertexModelDiscoveryAdapter.fetchCatalog({
        credential: JSON.stringify(vertexServiceAccountKey),
        config: { location: "global" },
        baseURL: null,
        extraHeaders: {},
        fetcher: async () => Response.json({}, { status }),
      });
      return result.success ? null : result.error;
    };
    expect(await listingError(403)).toBe("unauthorized");
    expect(await listingError(404)).toBe("provider_error");
  });

  it("lists Bedrock models under every OpenAI route they serve and Claude only under Messages", () => {
    const listedIds = (apiFormat: "openai.responses" | "anthropic.messages") =>
      [
        "openai.gpt-oss-120b-1:0",
        "eu.openai.gpt-5.5",
        "eu.anthropic.claude-haiku-4-5-20251001-v1:0",
      ].filter((id) =>
        gatewayModelsService.modelMatchesApiFormat(
          {
            id,
            provider: "BEDROCK",
            canonicalSlug: id,
            displayName: id,
            createdAt: new Date(0).toISOString(),
          },
          apiFormat,
        ),
      );

    expect(listedIds("openai.responses")).toEqual([
      "openai.gpt-oss-120b-1:0",
      "eu.openai.gpt-5.5",
    ]);
    expect(listedIds("anthropic.messages")).toEqual([
      "eu.anthropic.claude-haiku-4-5-20251001-v1:0",
    ]);
  });

  it("lists only unexpired OpenRouter models that serve every gateway route", async () => {
    const allRoutes = [
      "/api/v1/chat/completions",
      "/api/v1/completions",
      "/api/v1/messages",
      "/api/v1/responses",
    ];
    const model = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      name: id,
      created: 1,
      endpoints: allRoutes,
      ...extra,
    });
    const result = await openRouterModelDiscoveryAdapter.fetchCatalog({
      credential: "sk-or-test",
      config: null,
      baseURL: null,
      extraHeaders: {},
      fetcher: respondWith({
        data: [
          model("openai/gpt-5", {
            expiration_date: null,
            supported_parameters: ["reasoning", "tools"],
            reasoning: {
              supported_efforts: ["high", "low"],
              default_effort: "low",
            },
          }),
          model("retiring/soon", {
            expiration_date: "2026-11-18",
            reasoning: { supported_efforts: "malformed" },
          }),
          model("unparsable/expiry", { expiration_date: "soon" }),
          model("expired/model", { expiration_date: "2026-11-03" }),
          model("batch/only", { endpoints: ["/api/v1/batches"] }),
          model("no/endpoints", { endpoints: undefined }),
        ],
      }),
    });

    expect(result.success && result.models.map(({ id }) => id)).toEqual([
      "openai/gpt-5",
      "retiring/soon",
      "unparsable/expiry",
    ]);
    expect(result.success && result.models[0]).toEqual({
      id: "openai/gpt-5",
      provider: "OPENROUTER",
      canonicalSlug: "openai/gpt-5",
      displayName: "openai/gpt-5",
      createdAt: new Date(1000).toISOString(),
      reasoningLevels: ["high", "low"],
      defaultReasoningLevel: "low",
      supportsTools: true,
    });
    // The catalog is refetched once the next listed model expires.
    expect(result.success && result.expiresAt).toBe(
      Date.parse("2026-11-18T00:00:00Z"),
    );
  });

  it("adds OpenRouter embedding models as embeddings-only, without failing on their listing", async () => {
    const chatModel = {
      id: "openai/gpt-5",
      name: "GPT-5",
      created: 1,
      endpoints: [
        "/api/v1/chat/completions",
        "/api/v1/messages",
        "/api/v1/responses",
      ],
    };
    const embeddingModel = (id: string) => ({
      id,
      name: id,
      created: 1,
      endpoints: ["/api/v1/embeddings"],
    });
    const fetchIds = async (embeddingsResponse: Response) => {
      const result = await openRouterModelDiscoveryAdapter.fetchCatalog({
        credential: "sk-or-test",
        config: null,
        baseURL: null,
        extraHeaders: {},
        fetcher: async (url) =>
          String(url) === "https://openrouter.ai/api/v1/embeddings/models"
            ? embeddingsResponse
            : Response.json({ data: [chatModel] }),
      });
      return (
        result.success &&
        result.models.map(({ id, apiFormats }) => ({ id, apiFormats }))
      );
    };

    expect(
      await fetchIds(
        Response.json({
          data: [
            embeddingModel("openai/text-embedding-3-small"),
            embeddingModel("openai/gpt-5"),
          ],
        }),
      ),
    ).toEqual([
      { id: "openai/gpt-5", apiFormats: undefined },
      {
        id: "openai/text-embedding-3-small",
        apiFormats: ["openai.embeddings"],
      },
    ]);
    expect(await fetchIds(new Response(null, { status: 500 }))).toEqual([
      { id: "openai/gpt-5", apiFormats: undefined },
    ]);
  });

  it("lists OpenRouter models from a connection's custom base URL", async () => {
    const fetcher = vi.fn<typeof fetch>(respondWith({ data: [] }));
    await openRouterModelDiscoveryAdapter.fetchCatalog({
      credential: "sk-or-test",
      config: null,
      baseURL: "https://eu.openrouter.ai/api/v1",
      extraHeaders: {},
      fetcher,
    });

    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://eu.openrouter.ai/api/v1/models/user",
      "https://eu.openrouter.ai/api/v1/embeddings/models",
    ]);
  });

  it("lists embeddings-only models under OpenAI routes, never under Messages", () => {
    const embeddingModel: GatewayModelCatalogEntry = {
      id: "openai/text-embedding-3-small",
      provider: "OPENROUTER",
      canonicalSlug: "openai/text-embedding-3-small",
      displayName: "Text Embedding 3 Small",
      createdAt: new Date(0).toISOString(),
      apiFormats: ["openai.embeddings"],
    };

    expect(
      gatewayModelsService.modelMatchesApiFormat(
        embeddingModel,
        "openai.responses",
      ),
    ).toBe(true);
    expect(
      gatewayModelsService.modelMatchesApiFormat(
        embeddingModel,
        "anthropic.messages",
      ),
    ).toBe(false);
  });

  it("lists the xAI language models the key can use", async () => {
    const fetcher = vi.fn<typeof fetch>(
      respondWith({
        models: [
          {
            id: "grok-4.7",
            created: 1,
            aliases: ["grok-latest"],
            capabilities: {
              reasoning_effort: ["low", "high"],
              default_reasoning_effort: "high",
            },
          },
          { id: "grok-4.20-0309-non-reasoning", created: 2 },
        ],
      }),
    );
    const result = await xaiModelDiscoveryAdapter.fetchCatalog({
      credential: "xai-test",
      config: null,
      baseURL: null,
      extraHeaders: {},
      fetcher,
    });

    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://api.x.ai/v1/language-models",
    );
    expect(result.success && result.models).toEqual([
      {
        id: "grok-4.7",
        provider: "XAI",
        canonicalSlug: "grok-4.7",
        displayName: "grok-4.7",
        createdAt: new Date(1000).toISOString(),
        reasoningLevels: ["low", "high"],
        defaultReasoningLevel: "high",
      },
      {
        id: "grok-latest",
        provider: "XAI",
        canonicalSlug: "grok-4.7",
        displayName: "grok-latest",
        createdAt: new Date(1000).toISOString(),
        reasoningLevels: ["low", "high"],
      },
      {
        id: "grok-4.20-0309-non-reasoning",
        provider: "XAI",
        canonicalSlug: "grok-4.20-0309-non-reasoning",
        displayName: "grok-4.20-0309-non-reasoning",
        createdAt: new Date(2000).toISOString(),
      },
    ]);
  });

  it("treats xAI's 400 for a bad key as unauthorized", async () => {
    const result = await xaiModelDiscoveryAdapter.fetchCatalog({
      credential: "xai-revoked",
      config: null,
      baseURL: null,
      extraHeaders: {},
      fetcher: async () =>
        Response.json(
          { code: "invalid-argument", error: "Incorrect API key provided." },
          { status: 400 },
        ),
    });

    expect(result).toEqual({ success: false, error: "unauthorized" });
  });

  it("keeps an xAI key whose ACLs deny listing models", async () => {
    const result = await xaiModelDiscoveryAdapter.fetchCatalog({
      credential: "xai-inference-only",
      config: null,
      baseURL: null,
      extraHeaders: {},
      fetcher: async () =>
        Response.json(
          { code: "permission-denied", error: "Endpoint not allowed." },
          { status: 403 },
        ),
    });

    expect(result).toEqual({
      success: true,
      models: [],
      modelListingDenied: true,
    });
  });

  it("lists the Gemini chat models across pages from the connection's Vertex AI location", async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const pages: Record<string, unknown> = {
      "": {
        publisherModels: [
          { name: "publishers/google/models/gemini-2.5-pro" },
          { name: "publishers/google/models/gemini-embedding-001" },
          { name: "publishers/google/models/imagen-4.0-generate-001" },
        ],
        nextPageToken: "page-2",
      },
      "page-2": {
        publisherModels: [
          { name: "publishers/google/models/gemini-2.5-flash" },
          { name: "publishers/google/models/gemini-2.5-flash-preview-tts" },
        ],
      },
    };
    const result = await vertexModelDiscoveryAdapter.fetchCatalog({
      credential: JSON.stringify(vertexServiceAccountKey),
      config: { location: "europe-west4" },
      baseURL: null,
      extraHeaders: {},
      fetcher: async (input, init) => {
        const url = new URL(String(input));
        requests.push({
          url: url.origin + url.pathname,
          authorization: new Headers(init?.headers).get("authorization"),
        });
        return Response.json(pages[url.searchParams.get("pageToken") ?? ""]);
      },
    });

    expect(result.success && result.models.map(({ id }) => id)).toEqual([
      "google/gemini-2.5-pro",
      "google/gemini-2.5-flash",
    ]);
    expect(requests).toEqual(
      Array(2).fill({
        url: "https://europe-west4-aiplatform.googleapis.com/v1beta1/publishers/google/models",
        authorization: "Bearer vertex-access-token",
      }),
    );
  });

  it("lists Vertex AI models from the .rep. hosts for us and eu multi-regions", async () => {
    for (const [location, expectedUrl] of [
      [
        "us",
        "https://aiplatform.us.rep.googleapis.com/v1beta1/publishers/google/models",
      ],
      [
        "eu",
        "https://aiplatform.eu.rep.googleapis.com/v1beta1/publishers/google/models",
      ],
      [
        "global",
        "https://aiplatform.googleapis.com/v1beta1/publishers/google/models",
      ],
    ] as const) {
      const requestedUrls: string[] = [];
      const result = await vertexModelDiscoveryAdapter.fetchCatalog({
        credential: JSON.stringify(vertexServiceAccountKey),
        config: { location },
        baseURL: null,
        extraHeaders: {},
        fetcher: async (input) => {
          const url = new URL(String(input));
          requestedUrls.push(url.origin + url.pathname);
          return Response.json({
            publisherModels: [
              { name: "publishers/google/models/gemini-2.5-flash" },
            ],
          });
        },
      });

      expect(result.success).toBe(true);
      expect(requestedUrls).toEqual([expectedUrl]);
    }
  });

  it("lists Google AI Studio's Gemini chat and embedding models under the ids requests use", async () => {
    const fetcher = vi.fn<typeof fetch>(
      respondWith({
        object: "list",
        data: [
          {
            id: "models/gemini-3.5-flash",
            object: "model",
            owned_by: "google",
          },
          { id: "models/gemma-4-27b-it", object: "model", owned_by: "google" },
          { id: "models/gemini-embedding-001", object: "model" },
          { id: "models/gemini-3.5-flash-image", object: "model" },
          { id: "models/gemini-3.5-flash-preview-tts", object: "model" },
          { id: "models/imagen-4.0-generate-001", object: "model" },
          { id: "models/veo-3.1-generate-preview", object: "model" },
        ],
      }),
    );
    const result = await googleAiStudioModelDiscoveryAdapter.fetchCatalog({
      credential: "gemini-test",
      config: null,
      baseURL: null,
      extraHeaders: {},
      fetcher,
    });

    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai/models",
    );
    expect(
      result.success &&
        result.models.map(({ id, apiFormats }) => ({ id, apiFormats })),
    ).toEqual([
      { id: "gemini-3.5-flash", apiFormats: ["openai.chat-completions"] },
      { id: "gemma-4-27b-it", apiFormats: ["openai.chat-completions"] },
      { id: "gemini-embedding-001", apiFormats: ["openai.embeddings"] },
    ]);
  });

  it("treats Google AI Studio's 400 for a bad key as unauthorized", async () => {
    const result = await googleAiStudioModelDiscoveryAdapter.fetchCatalog({
      credential: "gemini-revoked",
      config: null,
      baseURL: null,
      extraHeaders: {},
      fetcher: async () =>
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
    });

    expect(result).toEqual({ success: false, error: "unauthorized" });
  });

  it("lists models of providers without Responses on OpenAI routes, which ask with Responses", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = {
      gatewayAiConnection: { findMany },
      gatewayVirtualModel: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaClient;
    const listedProviders = async (
      apiFormat: "openai.responses" | "anthropic.messages",
    ) => {
      await new GatewayModelsService(prisma, null).list({
        context: { organizationId: "org-1" } as never,
        apiFormat,
      });
      return findMany.mock.lastCall?.[0].where.provider.in;
    };

    expect(await listedProviders("openai.responses")).toContain(
      "GOOGLE_AI_STUDIO",
    );
    expect(await listedProviders("anthropic.messages")).not.toContain(
      "GOOGLE_AI_STUDIO",
    );
    expect(await listedProviders("openai.responses")).toContain("VERTEX");
    expect(await listedProviders("anthropic.messages")).not.toContain("VERTEX");
  });

  it("lists the Vercel language, embedding and decision models that are not deprecated or ineligible for the team", async () => {
    const model = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      object: "model",
      name: `Name of ${id}`,
      type: "language",
      created: 1755815280,
      released: 2,
      deprecated_at: null,
      ...extra,
    });
    const fetcher = vi.fn<typeof fetch>(
      respondWith({
        object: "list",
        data: [
          model("anthropic/claude-sonnet-5", {
            model_eligibility: { status: "eligible" },
          }),
          model("unevaluated/model", {
            model_eligibility: { status: "unknown" },
          }),
          model("blocked/by-allowlist", {
            model_eligibility: { status: "ineligible" },
          }),
          { id: "team/virtual-model", type: "language" },
          model("retiring/soon", {
            deprecated_at: Date.parse("2026-11-18T00:00:00Z"),
          }),
          model("unparsable/deprecation", { deprecated_at: "soon" }),
          model("deprecated/model", {
            deprecated_at: Date.parse("2026-11-01T00:00:00Z"),
          }),
          model("openai/text-embedding-3-small", { type: "embedding" }),
          model("openai/gpt-6-luna-decisions", { type: "evaluation" }),
          model("typesafe-ai/jev", { type: "decision" }),
        ],
      }),
    );
    const result = await vercelModelDiscoveryAdapter.fetchCatalog({
      credential: "vck-test",
      config: null,
      baseURL: null,
      extraHeaders: {},
      fetcher,
    });

    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://ai-gateway.vercel.sh/v1/models?include_availability",
    );
    expect(result.success && result.models.map(({ id }) => id)).toEqual([
      "anthropic/claude-sonnet-5",
      "unevaluated/model",
      "retiring/soon",
      "unparsable/deprecation",
      "openai/text-embedding-3-small",
      "openai/gpt-6-luna-decisions",
      "typesafe-ai/jev",
    ]);
    expect(result.success && result.models[0]).toEqual({
      id: "anthropic/claude-sonnet-5",
      provider: "VERCEL",
      canonicalSlug: "anthropic/claude-sonnet-5",
      displayName: "Name of anthropic/claude-sonnet-5",
      createdAt: new Date(2000).toISOString(),
      apiFormats: [
        "openai.responses",
        "openai.chat-completions",
        "anthropic.messages",
      ],
    });
    expect(
      result.success && result.models.slice(-3).map((m) => m.apiFormats),
    ).toEqual([
      ["openai.embeddings"],
      ["openai.decisions"],
      ["openai.decisions"],
    ]);
    expect(result.success && result.expiresAt).toBe(
      Date.parse("2026-11-18T00:00:00Z"),
    );
  });
});

describe("AI Gateway path credential check", () => {
  const testKey = (fetcher: typeof fetch) => {
    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);
    return new GatewayProviderService({} as PrismaClient).testCredential({
      organizationId: "org",
      provider: "OPENROUTER",
      credential: "sk-or-test",
    });
  };

  it.each([
    [400, 400],
    [401, 400],
    [429, 503],
    [500, 503],
  ])("maps a %i from the provider to %i", async (status, httpCode) => {
    await expect(
      testKey(async () => new Response(null, { status })),
    ).rejects.toMatchObject({ httpCode });
  });

  it("keeps the provider's answer to a rejected key", async () => {
    const body = { error: { code: "401", message: "Access denied" } };
    await expect(
      testKey(async () => Response.json(body, { status: 401 })),
    ).rejects.toMatchObject({
      providerResponse: {
        status: 401,
        statusText: "Unauthorized",
        body: JSON.stringify(body),
      },
    });
  });

  it("treats an unreachable provider as retryable", async () => {
    await expect(
      testKey(async () => {
        throw new Error("ECONNRESET");
      }),
    ).rejects.toMatchObject({ httpCode: 503 });
  });

  it("accepts a key the provider answers with 200", async () => {
    await expect(testKey(async () => Response.json({}))).resolves.toEqual({
      modelListingDenied: false,
    });
  });

  it("checks the key against a custom OpenRouter base URL", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({}));
    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);

    await new GatewayProviderService({} as PrismaClient).testCredential({
      organizationId: "org",
      provider: "OPENROUTER",
      credential: "sk-or-test",
      baseURL: "https://93.184.215.14/api/v1/",
    });

    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://93.184.215.14/api/v1/key",
    );
    expect(getGatewayFetch).toHaveBeenCalledWith(
      expect.objectContaining({ baseURL: "https://93.184.215.14/api/v1" }),
    );
  });
});

describe("AI Gateway model-list credential check", () => {
  const testKey = (params: {
    provider: "OPENAI" | "ANTHROPIC";
    baseURL: string | null;
    extraHeaders?: Record<string, string>;
    fetcher: typeof fetch;
  }) => {
    vi.mocked(getGatewayFetch).mockReturnValue(params.fetcher);
    return new GatewayProviderService({} as PrismaClient).testCredential({
      organizationId: "org",
      provider: params.provider,
      credential: "sk-test",
      baseURL: params.baseURL,
      extraHeaders: params.extraHeaders,
    });
  };

  it("checks an OpenAI key with GET /v1/models and rejects non-list 2xx responses", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          object: "list",
          data: [{ id: "deepseek-ai/DeepSeek-V4.1-Flash-1017" }],
        }),
      )
      .mockResolvedValueOnce(
        new Response("<html>not an api</html>", { status: 200 }),
      );

    await expect(
      testKey({
        provider: "OPENAI",
        baseURL: "https://93.184.215.14/v1",
        fetcher,
      }),
    ).resolves.toEqual({ modelListingDenied: false });
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://93.184.215.14/v1/models",
    );
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("authorization"),
    ).toBe("Bearer sk-test");

    await expect(
      testKey({
        provider: "OPENAI",
        baseURL: "https://93.184.215.14/v1",
        fetcher,
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      providerResponse: { status: 200 },
    });
  });

  it("accepts a restricted OpenAI key missing api.model.read as modelListingDenied while rejecting other 403s", async () => {
    const missingScopeBody = {
      error: {
        message:
          "You have insufficient permissions for this operation. Missing scopes: api.model.read.",
        type: "insufficient_permissions",
      },
    };
    const missingScopeFetcher = vi.fn<typeof fetch>(async () =>
      Response.json(missingScopeBody, { status: 403 }),
    );

    await expect(
      testKey({
        provider: "OPENAI",
        baseURL: null,
        fetcher: missingScopeFetcher,
      }),
    ).resolves.toEqual({ modelListingDenied: true });

    await expect(
      openAiModelDiscoveryAdapter.fetchCatalog({
        credential: "sk-restricted",
        config: null,
        baseURL: null,
        extraHeaders: {},
        fetcher: missingScopeFetcher,
      }),
    ).resolves.toEqual({
      success: true,
      models: [],
      modelListingDenied: true,
    });

    const otherForbiddenFetcher = vi.fn<typeof fetch>(async () =>
      Response.json(
        { error: { message: "Country, region, or territory not supported" } },
        { status: 403 },
      ),
    );
    await expect(
      testKey({
        provider: "OPENAI",
        baseURL: null,
        fetcher: otherForbiddenFetcher,
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      providerResponse: { status: 403 },
    });
  });

  it("checks an official Anthropic key with x-api-key and anthropic-version without falling back to Bearer", async () => {
    const invalidKeyBody = {
      type: "error",
      error: { type: "authentication_error", message: "invalid x-api-key" },
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          data: [
            {
              id: "claude-sonnet-4-5",
              display_name: "Claude Sonnet 4.5",
              created_at: "2026-09-29T00:00:00Z",
            },
          ],
          has_more: false,
        }),
      )
      .mockResolvedValueOnce(Response.json(invalidKeyBody, { status: 401 }));

    await expect(
      testKey({ provider: "ANTHROPIC", baseURL: null, fetcher }),
    ).resolves.toEqual({ modelListingDenied: false });
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://api.anthropic.com/v1/models",
    );
    const firstHeaders = new Headers(fetcher.mock.calls[0]?.[1]?.headers);
    expect(firstHeaders.get("x-api-key")).toBe("sk-test");
    expect(firstHeaders.get("anthropic-version")).toBe("2023-06-01");
    expect(firstHeaders.get("authorization")).toBeNull();

    await expect(
      testKey({ provider: "ANTHROPIC", baseURL: null, fetcher }),
    ).rejects.toMatchObject({
      httpCode: 400,
      providerResponse: { status: 401, body: JSON.stringify(invalidKeyBody) },
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("falls back to Bearer auth on /models for a custom Anthropic base URL that rejects x-api-key with 401", async () => {
    const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("authorization") === "Bearer sk-test") {
        return Response.json({
          object: "list",
          data: [{ id: "claude-haiku-4-5", object: "model", created: 0 }],
        });
      }
      return Response.json(
        { error: { message: "missing bearer token" } },
        { status: 401 },
      );
    });

    await expect(
      testKey({
        provider: "ANTHROPIC",
        baseURL: "https://93.184.215.14",
        fetcher,
      }),
    ).resolves.toEqual({ modelListingDenied: false });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      "https://93.184.215.14/v1/models",
    );
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("x-api-key"),
    ).toBe("sk-test");
    expect(
      new Headers(fetcher.mock.calls[1]?.[1]?.headers).get("authorization"),
    ).toBe("Bearer sk-test");
    expect(
      new Headers(fetcher.mock.calls[1]?.[1]?.headers).get("x-api-key"),
    ).toBeNull();
  });

  it("keeps the primary x-api-key rejection when a custom Anthropic base URL also rejects Bearer", async () => {
    const primaryBody = {
      type: "error",
      error: { type: "authentication_error", message: "invalid x-api-key" },
    };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(primaryBody, { status: 401 }))
      .mockResolvedValueOnce(
        Response.json(
          { error: { message: "invalid bearer token" } },
          { status: 401 },
        ),
      );

    await expect(
      testKey({
        provider: "ANTHROPIC",
        baseURL: "https://93.184.215.14/v1",
        fetcher,
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      providerResponse: { status: 401, body: JSON.stringify(primaryBody) },
    });
  });

  it("preserves a custom anthropic-version header without duplicating the default", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ data: [], has_more: false }),
    );

    await expect(
      testKey({
        provider: "ANTHROPIC",
        baseURL: "https://93.184.215.14/v1",
        extraHeaders: { "Anthropic-Version": "2026-01-01" },
        fetcher,
      }),
    ).resolves.toEqual({ modelListingDenied: false });
    expect(
      new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("anthropic-version"),
    ).toBe("2026-01-01");
  });

  it("treats 404 from /models as modelListingDenied only for custom OpenAI and Anthropic base URLs", async () => {
    const notFoundFetcher = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 404 }),
    );

    for (const provider of ["OPENAI", "ANTHROPIC"] as const) {
      await expect(
        testKey({
          provider,
          baseURL: "https://93.184.215.14/v1",
          fetcher: notFoundFetcher,
        }),
      ).resolves.toEqual({ modelListingDenied: true });

      await expect(
        testKey({ provider, baseURL: null, fetcher: notFoundFetcher }),
      ).rejects.toMatchObject({
        httpCode: 400,
        providerResponse: { status: 404 },
      });
    }

    await expect(
      openAiModelDiscoveryAdapter.fetchCatalog({
        credential: "sk-test",
        config: null,
        baseURL: "https://93.184.215.14/v1",
        extraHeaders: {},
        fetcher: notFoundFetcher,
      }),
    ).resolves.toEqual({
      success: true,
      models: [],
      modelListingDenied: true,
    });
    await expect(
      anthropicModelDiscoveryAdapter.fetchCatalog({
        credential: "sk-test",
        config: null,
        baseURL: "https://93.184.215.14/v1",
        extraHeaders: {},
        fetcher: notFoundFetcher,
      }),
    ).resolves.toEqual({
      success: true,
      models: [],
      modelListingDenied: true,
    });

    // Official endpoints and non-404 custom-URL failures remain rejected.
    await expect(
      openAiModelDiscoveryAdapter.fetchCatalog({
        credential: "sk-test",
        config: null,
        baseURL: null,
        extraHeaders: {},
        fetcher: notFoundFetcher,
      }),
    ).resolves.toEqual({ success: false, error: "provider_error" });
    await expect(
      anthropicModelDiscoveryAdapter.fetchCatalog({
        credential: "sk-test",
        config: null,
        baseURL: null,
        extraHeaders: {},
        fetcher: notFoundFetcher,
      }),
    ).resolves.toEqual({ success: false, error: "provider_error" });
    await expect(
      testKey({
        provider: "ANTHROPIC",
        baseURL: "https://93.184.215.14/v1",
        fetcher: async () => new Response(null, { status: 403 }),
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      providerResponse: { status: 403 },
    });
    await expect(
      testKey({
        provider: "OPENAI",
        baseURL: "https://93.184.215.14/v1",
        fetcher: async () => new Response(null, { status: 500 }),
      }),
    ).rejects.toMatchObject({
      httpCode: 400,
      providerResponse: { status: 500 },
    });
  });

  it("discovers Bedrock models with SigV4 headers when authenticated by IAM role", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/foundation-models")) {
        return Response.json({
          modelSummaries: [
            {
              modelId: "openai.gpt-oss-120b-1:0",
              modelName: "GPT OSS 120B",
              modelLifecycle: { status: "ACTIVE" },
            },
          ],
        });
      }
      return Response.json({ inferenceProfileSummaries: [] });
    });

    const result = await bedrockModelDiscoveryAdapter.fetchCatalog({
      credential: JSON.stringify({
        roleArn: "arn:aws:iam::123456789012:role/langfuse-bedrock",
      }),
      config: { region: "us-east-1" },
      baseURL: null,
      extraHeaders: {},
      organizationId: "org-1",
      externalId: "encrypted-external-id",
      fetcher,
    });

    expect(result).toMatchObject({
      success: true,
      modelListingDenied: false,
      models: [{ id: "openai.gpt-oss-120b-1:0" }],
    });
    const headers = new Headers(fetcher.mock.calls[0]?.[1]?.headers);
    expect(headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=ASIA-DISCOVERY-KEY\/\d{8}\/us-east-1\/bedrock\/aws4_request,/,
    );
    expect(headers.get("x-amz-security-token")).toBe("discovery-session-token");
  });

  it("maps transient Bedrock STS errors to provider_error and AccessDenied to unauthorized", async () => {
    const fetchCatalog = () =>
      bedrockModelDiscoveryAdapter.fetchCatalog({
        credential: JSON.stringify({
          roleArn: "arn:aws:iam::123456789012:role/langfuse-bedrock",
        }),
        config: { region: "us-east-1" },
        baseURL: null,
        extraHeaders: {},
        organizationId: "org-1",
        externalId: "encrypted-external-id",
        fetcher: vi.fn<typeof fetch>(),
      });

    const timeoutError = new Error("STS timed out");
    timeoutError.name = "TimeoutError";
    assumeGatewayBedrockRole.mockRejectedValueOnce(timeoutError);
    await expect(fetchCatalog()).resolves.toEqual({
      success: false,
      error: "provider_error",
    });

    const deniedError = new Error("Not authorized to perform sts:AssumeRole");
    deniedError.name = "AccessDenied";
    assumeGatewayBedrockRole.mockRejectedValueOnce(deniedError);
    await expect(fetchCatalog()).resolves.toEqual({
      success: false,
      error: "unauthorized",
    });
  });

  it("discovers paginated Alibaba Cloud chat and embedding models and drops offline ones", async () => {
    const requestedUrls: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      requestedUrls.push(url.toString());
      const capabilities = url.searchParams.getAll("capabilities");
      const pageNo = Number(url.searchParams.get("page_no"));
      if (capabilities.includes("TR")) {
        return Response.json({
          success: true,
          output: {
            total: 1,
            page_no: 1,
            page_size: 100,
            models: [
              {
                model: "text-embedding-v4",
                name: "Text Embedding v4",
                published_time: "2026-06-01 00:00:00",
              },
            ],
          },
        });
      }
      if (pageNo === 1) {
        return Response.json({
          success: true,
          output: {
            total: 2,
            page_no: 1,
            page_size: 100,
            models: [
              {
                model: "qwen4-max",
                name: "Qwen4-Max",
                published_time: "2026-11-15 00:00:00",
              },
            ],
          },
        });
      }
      return Response.json({
        success: true,
        output: {
          total: 2,
          page_no: 2,
          page_size: 100,
          models: [
            {
              model: "deepseek-v4-pro",
              name: "DeepSeek V4 Pro",
              published_time: null,
              inference_offline_info: { offline_time: "2027-01-15" },
            },
            {
              model: "qwen-retired",
              name: "Qwen Retired",
              inference_offline_info: { offline_time: "2026-10-01" },
            },
            {
              model: "decision-model",
              name: "Decision Model",
              model_info: { max_output_tokens: 0 },
            },
            {
              model: "decision-model-preview",
              name: "Decision Model Preview",
              model_info: { max_output_tokens: 0 },
            },
          ],
        },
      });
    });

    const result = await alibabaCloudModelDiscoveryAdapter.fetchCatalog({
      credential: "sk-alibaba-key",
      config: { region: "eu-central-1", workspaceId: "llm-abc123" },
      baseURL: null,
      extraHeaders: {},
      fetcher,
    });

    expect(result).toEqual({
      success: true,
      models: [
        {
          id: "qwen4-max",
          provider: "ALIBABA_CLOUD",
          canonicalSlug: "qwen4-max",
          displayName: "Qwen4-Max",
          createdAt: "2026-11-15T00:00:00.000Z",
          apiFormats: [
            "openai.responses",
            "openai.chat-completions",
            "anthropic.messages",
          ],
        },
        {
          id: "deepseek-v4-pro",
          provider: "ALIBABA_CLOUD",
          canonicalSlug: "deepseek-v4-pro",
          displayName: "DeepSeek V4 Pro",
          createdAt: new Date(0).toISOString(),
          apiFormats: [
            "openai.responses",
            "openai.chat-completions",
            "anthropic.messages",
          ],
        },
        {
          id: "text-embedding-v4",
          provider: "ALIBABA_CLOUD",
          canonicalSlug: "text-embedding-v4",
          displayName: "Text Embedding v4",
          createdAt: "2026-06-01T00:00:00.000Z",
          apiFormats: ["openai.embeddings"],
        },
      ],
      expiresAt: Date.parse("2027-01-15T00:00:00Z"),
    });
    expect(requestedUrls[0]).toContain(
      "https://llm-abc123.eu-central-1.maas.aliyuncs.com/api/v1/models",
    );
  });

  it("uses legacy DashScope hosts for Alibaba Cloud when workspaceId is omitted", async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({
        success: true,
        output: { total: 0, page_no: 1, page_size: 100, models: [] },
      }),
    );

    const result = await alibabaCloudModelDiscoveryAdapter.fetchCatalog({
      credential: "sk-alibaba-key",
      config: { region: "ap-southeast-1" },
      baseURL: null,
      extraHeaders: {},
      fetcher,
    });

    expect(result).toEqual({ success: true, models: [], expiresAt: undefined });
    expect(String(fetcher.mock.calls[0]?.[0])).toContain(
      "https://dashscope-intl.aliyuncs.com/api/v1/models",
    );
  });

  it("fails Alibaba Cloud discovery when embedding listing fails instead of caching a partial catalog", async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.searchParams.getAll("capabilities").includes("TR")) {
        return new Response("upstream error", { status: 503 });
      }
      return Response.json({
        success: true,
        output: {
          total: 1,
          page_no: 1,
          page_size: 100,
          models: [{ model: "qwen4-max", name: "Qwen4-Max" }],
        },
      });
    });

    const result = await alibabaCloudModelDiscoveryAdapter.fetchCatalog({
      credential: "sk-alibaba-key",
      config: { region: "ap-southeast-1" },
      baseURL: null,
      extraHeaders: {},
      fetcher,
    });

    expect(result).toEqual({ success: false, error: "provider_error" });
  });

  it("rejects provider connections whose baseURL matches the gateway's own public origin", async () => {
    const validateCredential = vi.fn();
    const prisma = {
      gatewayAiConnection: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    } as unknown as PrismaClient;
    const service = new GatewayProviderService(prisma, validateCredential);

    await expect(
      service.create({
        organizationId: "org-1",
        name: "loop",
        provider: "OPENAI",
        credential: "sk-lf-gateway-key",
        baseURL: "http://localhost:8080/openai/v1",
        session: {
          user: { id: "user-1" },
          orgId: "org-1",
        } as Parameters<GatewayProviderService["create"]>[0]["session"],
      }),
    ).rejects.toThrow("AI Gateway URL cannot be used as a provider base URL");
    expect(validateCredential).not.toHaveBeenCalled();
  });

  it("coalesces concurrent uncached discovery calls and caches failures for 30s until forceRefresh", async () => {
    const store = new Map<string, string>();
    const redis = {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      ttl: vi.fn(async () => -2),
      setex: vi.fn(async (key: string, _ttl: number, value: string) => {
        store.set(key, value);
        return "OK";
      }),
      del: vi.fn(async (...keys: string[]) => {
        for (const key of keys) store.delete(key);
        return keys.length;
      }),
    } as unknown as Redis;
    const prisma = {
      gatewayAiConnection: {
        findFirst: vi.fn().mockResolvedValue({
          id: "conn-loop",
          organizationId: "org-loop",
          provider: "OPENAI",
          baseURL: "https://proxy.example.com/v1",
          extraHeaders: null,
          config: null,
          externalId: null,
          encryptedCredential: encrypt("sk-test"),
          status: "ENABLED",
          allowedModels: null,
          customModels: [],
          updatedAt: new Date(0),
        }),
      },
    } as unknown as PrismaClient;
    let releaseFetch!: () => void;
    const fetchDone = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const fetcher = vi.fn<typeof fetch>(async () => {
      await fetchDone;
      return new Response("upstream error", { status: 503 });
    });
    vi.mocked(getGatewayFetch).mockReturnValue(fetcher);

    const first = new GatewayModelCatalogService(prisma, redis).getModelCatalog(
      {
        organizationId: "org-loop",
        connectionId: "conn-loop",
      },
    );
    const second = new GatewayModelCatalogService(
      prisma,
      redis,
    ).getModelCatalog({
      organizationId: "org-loop",
      connectionId: "conn-loop",
    });
    releaseFetch();

    await expect(Promise.all([first, second])).resolves.toEqual([
      { connectionId: "conn-loop", success: false, error: "provider_error" },
      { connectionId: "conn-loop", success: false, error: "provider_error" },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(redis.setex).toHaveBeenCalledWith(
      "ai-gateway:models:v4-failure:org-loop:conn-loop",
      30,
      "provider_error",
    );

    // Subsequent uncached read hits the 30s negative cache without calling upstream.
    await expect(
      new GatewayModelCatalogService(prisma, redis).getModelCatalog({
        organizationId: "org-loop",
        connectionId: "conn-loop",
      }),
    ).resolves.toEqual({
      connectionId: "conn-loop",
      success: false,
      error: "provider_error",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Explicit forceRefresh clears the failure cache and retries upstream.
    vi.mocked(getGatewayFetch).mockReturnValue(
      respondWith({ data: [{ id: "gpt-4o-mini", created: 1 }] }),
    );
    await expect(
      new GatewayModelCatalogService(prisma, redis).refreshModels({
        organizationId: "org-loop",
        connectionId: "conn-loop",
        forceRefresh: true,
      }),
    ).resolves.toMatchObject({
      connectionId: "conn-loop",
      success: true,
      models: ["gpt-4o-mini"],
    });
  });

  it("evicts stale in-flight discovery on clearModelCache and does not cache failures for an updated connection", async () => {
    const redis = {
      get: vi.fn().mockResolvedValue(null),
      ttl: vi.fn().mockResolvedValue(-2),
      setex: vi.fn().mockResolvedValue("OK"),
      del: vi.fn().mockResolvedValue(1),
    } as unknown as Redis;
    const findFirst = vi
      .fn()
      // 1st call: initial discovery loads the old connection
      .mockResolvedValueOnce({
        id: "conn-updated",
        organizationId: "org-updated",
        provider: "OPENAI",
        baseURL: "https://broken.example.com/v1",
        extraHeaders: null,
        config: null,
        externalId: null,
        encryptedCredential: encrypt("sk-old"),
        status: "ENABLED",
        allowedModels: null,
        customModels: [],
        updatedAt: new Date("2026-12-15T00:00:00Z"),
      })
      // 2nd call: post-update discovery loads the updated connection
      .mockResolvedValueOnce({
        id: "conn-updated",
        organizationId: "org-updated",
        provider: "OPENAI",
        baseURL: "https://fixed.example.com/v1",
        extraHeaders: null,
        config: null,
        externalId: null,
        encryptedCredential: encrypt("sk-new"),
        status: "ENABLED",
        allowedModels: null,
        customModels: [],
        updatedAt: new Date("2026-12-15T00:01:00Z"),
      })
      // 3rd call: isConnectionUnchanged for the new connection returns it
      .mockResolvedValueOnce({ id: "conn-updated" })
      // 4th call: isConnectionUnchanged for the stale connection returns null
      .mockResolvedValueOnce(null);
    const prisma = {
      gatewayAiConnection: { findFirst },
    } as unknown as PrismaClient;

    let markStaleFetchStarted!: () => void;
    const staleFetchStarted = new Promise<void>((resolve) => {
      markStaleFetchStarted = resolve;
    });
    let releaseStaleFetch!: () => void;
    const staleFetchDone = new Promise<void>((resolve) => {
      releaseStaleFetch = resolve;
    });
    vi.mocked(getGatewayFetch)
      .mockReturnValueOnce(async () => {
        markStaleFetchStarted();
        await staleFetchDone;
        return new Response("stale failure", { status: 503 });
      })
      .mockReturnValueOnce(
        respondWith({ data: [{ id: "gpt-4o-mini", created: 1 }] }),
      );

    const service = new GatewayModelCatalogService(prisma, redis);
    const stalePromise = service.getModelCatalog({
      organizationId: "org-updated",
      connectionId: "conn-updated",
    });
    await staleFetchStarted;
    await service.clearModelCache("org-updated", "conn-updated");

    // A caller arriving after clearModelCache must not join the stale in-flight discovery.
    await expect(
      service.getModelCatalog({
        organizationId: "org-updated",
        connectionId: "conn-updated",
      }),
    ).resolves.toMatchObject({
      connectionId: "conn-updated",
      success: true,
    });

    releaseStaleFetch();
    await expect(stalePromise).resolves.toEqual({
      connectionId: "conn-updated",
      success: false,
      error: "provider_error",
    });
    expect(redis.setex).not.toHaveBeenCalledWith(
      "ai-gateway:models:v4-failure:org-updated:conn-updated",
      expect.anything(),
      expect.anything(),
    );
  });

  it("tags 503 model discovery failures with model_discovery_unavailable", async () => {
    const prisma = {
      gatewayAiConnection: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "conn-1",
            name: "proxy",
            provider: "OPENAI",
            allowedModels: null,
          },
        ]),
        findFirst: vi.fn().mockResolvedValue({
          id: "conn-1",
          organizationId: "org-1",
          provider: "OPENAI",
          baseURL: "https://proxy.example.com/v1",
          extraHeaders: null,
          config: null,
          externalId: null,
          encryptedCredential: encrypt("sk-test"),
          status: "ENABLED",
          allowedModels: null,
          customModels: [],
          updatedAt: new Date(0),
        }),
      },
      gatewayVirtualModel: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaClient;
    vi.mocked(getGatewayFetch).mockReturnValue(
      async () => new Response("upstream error", { status: 503 }),
    );

    const service = new GatewayModelsService(prisma, null);
    await expect(
      service.list({
        context: {
          organizationId: "org-1",
          keyAllowedModels: null,
          modelAccessPolicies: [],
        } as unknown as Parameters<GatewayModelsService["list"]>[0]["context"],
        apiFormat: "openai.responses",
      }),
    ).rejects.toMatchObject({
      status: 503,
      code: "model_discovery_unavailable",
    });
  });
});
