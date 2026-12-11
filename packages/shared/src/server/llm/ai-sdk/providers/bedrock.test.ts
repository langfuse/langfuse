import {
  context,
  propagation,
  trace,
  TraceFlags,
  type Baggage,
  type SpanContext,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { embed, generateText } from "ai";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { env } from "../../../../env";
import {
  BEDROCK_ROLE_PERMISSION_POLICY,
  BEDROCK_USE_DEFAULT_CREDENTIALS,
} from "../../../../interfaces/customLLMProviderConfigSchemas";

const createAmazonBedrockSpy = vi.hoisted(() => vi.fn());
const fromNodeProviderChain = vi.hoisted(() => vi.fn(() => vi.fn()));
const findProject = vi.hoisted(() => vi.fn());
const getStorageRoleCredentialsProvider = vi.hoisted(() =>
  vi.fn(() => async () => ({
    accessKeyId: "ASIA123",
    secretAccessKey: "secret",
    sessionToken: "session",
  })),
);

vi.mock("@ai-sdk/amazon-bedrock", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@ai-sdk/amazon-bedrock")>();
  createAmazonBedrockSpy.mockImplementation(actual.createAmazonBedrock);
  return {
    ...actual,
    createAmazonBedrock: createAmazonBedrockSpy,
  };
});
vi.mock("@aws-sdk/credential-providers", () => ({
  fromNodeProviderChain,
}));
vi.mock("../../../../db", () => ({
  prisma: { project: { findUnique: findProject } },
}));
vi.mock("../../../../encryption", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../encryption")>()),
  decrypt: (value: string) => value.replace(/^encrypted:/, ""),
}));
vi.mock("../../../ee/storageRoleAuth/storageRoleCredentials", () => ({
  getStorageRoleCredentialsProvider,
}));

import { OutboundUrlValidationError } from "../../../outbound-url/validation";
import {
  assertValidBedrockRegion,
  buildBedrockEmbeddingModel,
  buildBedrockModel,
  createDefaultBedrockProviderAuth,
  DEFAULT_BEDROCK_MIN_REMAINING_MS,
  DEFAULT_BEDROCK_REFRESH_MARGIN_MS,
  resolveBedrockProviderAuth,
  translateBedrockProviderOptions,
} from "./bedrock";

describe("translateBedrockProviderOptions", () => {
  it("returns undefined for empty input", () => {
    expect(translateBedrockProviderOptions(undefined)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(translateBedrockProviderOptions({})).toEqual({
      ok: true,
      value: undefined,
    });
  });

  it("wraps options verbatim as additionalModelRequestFields", () => {
    expect(
      translateBedrockProviderOptions({
        thinking: { type: "enabled", budget_tokens: 1024 },
        top_k: 10,
      }),
    ).toEqual({
      ok: true,
      value: {
        additionalModelRequestFields: {
          thinking: { type: "enabled", budget_tokens: 1024 },
          top_k: 10,
        },
      },
    });
  });

  it("keeps a non-object bedrock key in the verbatim passthrough", () => {
    expect(
      translateBedrockProviderOptions({ bedrock: ["us-east-1"], top_k: 10 }),
    ).toEqual({
      ok: true,
      value: {
        additionalModelRequestFields: { bedrock: ["us-east-1"], top_k: 10 },
      },
    });
  });

  it("merges a nested bedrock object as AI SDK-shaped options", () => {
    expect(
      translateBedrockProviderOptions({
        bedrock: {
          reasoningConfig: { type: "enabled", budgetTokens: 1024 },
        },
        anthropic_beta: ["computer-use-2024-10-22"],
      }),
    ).toEqual({
      ok: true,
      value: {
        additionalModelRequestFields: {
          anthropic_beta: ["computer-use-2024-10-22"],
        },
        reasoningConfig: { type: "enabled", budgetTokens: 1024 },
      },
    });
  });
});

describe("assertValidBedrockRegion", () => {
  it("accepts AWS region identifiers and undefined", () => {
    expect(() => assertValidBedrockRegion("us-east-1")).not.toThrow();
    expect(() => assertValidBedrockRegion("eu-central-1")).not.toThrow();
    expect(() => assertValidBedrockRegion(undefined)).not.toThrow();
  });

  it("rejects host-reshaping regions", () => {
    expect(() =>
      assertValidBedrockRegion("us-east-1.amazonaws.com@attacker.test/"),
    ).toThrow("Invalid Bedrock region");
    expect(() => assertValidBedrockRegion("us-east-1.attacker.test")).toThrow(
      "Invalid Bedrock region",
    );
  });
});

describe("Bedrock profile selection", () => {
  const originalEnv = {
    AWS_PROFILE: env.AWS_PROFILE,
    LANGFUSE_AI_FEATURES_AWS_PROFILE: env.LANGFUSE_AI_FEATURES_AWS_PROFILE,
    LANGFUSE_IN_APP_AGENT_AWS_PROFILE: env.LANGFUSE_IN_APP_AGENT_AWS_PROFILE,
    LANGFUSE_AI_AWS_BEDROCK_REGION: env.LANGFUSE_AI_AWS_BEDROCK_REGION,
    NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  };

  beforeEach(() => {
    createAmazonBedrockSpy.mockClear();
    fromNodeProviderChain.mockClear();
    env.AWS_PROFILE = undefined;
    env.LANGFUSE_IN_APP_AGENT_AWS_PROFILE = "legacy";
    env.LANGFUSE_AI_AWS_BEDROCK_REGION = "eu-west-1";
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
  });

  afterEach(() => {
    Object.assign(env, originalEnv);
  });

  it.each([
    ["ai", "langfuse", "ai"],
    [undefined, "langfuse", "legacy"],
    ["ai", "user", undefined],
  ] as const)(
    "AI profile %s with %s credentials selects %s",
    async (profile, credentialSource, expected) => {
      env.LANGFUSE_AI_FEATURES_AWS_PROFILE = profile;
      buildBedrockModel({
        modelId: "test-model",
        apiKey: BEDROCK_USE_DEFAULT_CREDENTIALS,
        config: { region: "eu-west-1" },
        credentialSource,
      });
      await createAmazonBedrockSpy.mock.calls
        .at(-1)?.[0]
        ?.credentialProvider?.();
      expect(fromNodeProviderChain).toHaveBeenCalledWith({
        ...(expected ? { profile: expected } : {}),
        clientConfig: expect.objectContaining({
          requestHandler: expect.objectContaining({
            throwOnRequestTimeout: true,
          }),
        }),
      });
    },
  );
});

describe("resolveBedrockProviderAuth", () => {
  it("uses the default credential chain for the sentinel when allowed", () => {
    const auth = resolveBedrockProviderAuth({
      secretKey: BEDROCK_USE_DEFAULT_CREDENTIALS,
      allowDefaultCredentials: true,
    });
    expect(auth.credentialProvider).toBeTypeOf("function");
    expect(auth.accessKeyId).toBeUndefined();
    // Empty string (not undefined) so the provider never falls back to the
    // server's AWS_BEARER_TOKEN_BEDROCK env var.
    expect(auth.apiKey).toBe("");
  });

  it("rejects the sentinel when default credentials are not allowed", () => {
    expect(() =>
      resolveBedrockProviderAuth({
        secretKey: BEDROCK_USE_DEFAULT_CREDENTIALS,
        allowDefaultCredentials: false,
      }),
    ).toThrow("Invalid Bedrock credentials");
  });

  it("maps access key JSON to explicit credentials, suppressing the bearer env fallback", () => {
    expect(
      resolveBedrockProviderAuth({
        secretKey: JSON.stringify({
          accessKeyId: "AKIA123",
          secretAccessKey: "secret",
        }),
        allowDefaultCredentials: false,
      }),
    ).toEqual({
      accessKeyId: "AKIA123",
      secretAccessKey: "secret",
      apiKey: "",
    });
  });

  it("maps a Bedrock API key to bearer auth", () => {
    expect(
      resolveBedrockProviderAuth({
        secretKey: JSON.stringify({ apiKey: "bedrock-key" }),
        allowDefaultCredentials: false,
      }),
    ).toEqual({ apiKey: "bedrock-key" });
  });

  it("rejects malformed credentials", () => {
    expect(() =>
      resolveBedrockProviderAuth({
        secretKey: "not-json",
        allowDefaultCredentials: false,
      }),
    ).toThrow("Invalid Bedrock credentials");
  });

  it("assumes an IAM role with the connection's external ID, limited to model invocation", async () => {
    const roleArn = "arn:aws:iam::123456789012:role/langfuse-bedrock";
    findProject.mockResolvedValue({ orgId: "org-1" });

    const auth = resolveBedrockProviderAuth({
      secretKey: JSON.stringify({ roleArn }),
      allowDefaultCredentials: false,
      projectId: "project-1",
      externalId: "encrypted:lf-external-id",
    });

    expect(auth.apiKey).toBe("");
    await expect(auth.credentialProvider?.()).resolves.toMatchObject({
      sessionToken: "session",
    });
    expect(getStorageRoleCredentialsProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        roleArn,
        externalId: "lf-external-id",
        projectId: "project-1",
        orgId: "org-1",
        sessionPolicy: JSON.stringify(BEDROCK_ROLE_PERMISSION_POLICY),
      }),
    );
  });

  it("assumes an IAM role for an organization without a project", async () => {
    findProject.mockClear();
    getStorageRoleCredentialsProvider.mockClear();

    const auth = resolveBedrockProviderAuth({
      secretKey: JSON.stringify({
        roleArn: "arn:aws:iam::123456789012:role/langfuse-bedrock",
      }),
      allowDefaultCredentials: false,
      organizationId: "org-1",
      externalId: "encrypted:lf-external-id",
    });

    await expect(auth.credentialProvider?.()).resolves.toMatchObject({
      sessionToken: "session",
    });
    expect(findProject).not.toHaveBeenCalled();
    expect(getStorageRoleCredentialsProvider).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: undefined, orgId: "org-1" }),
    );
  });

  it("caches default AWS credentials across calls and handles failed background refreshes", async () => {
    vi.useFakeTimers();
    const unhandledRejection = vi.fn();
    process.on("unhandledRejection", unhandledRejection);

    try {
      const lifetimeMs = DEFAULT_BEDROCK_REFRESH_MARGIN_MS * 12;
      const initialCredentials = {
        accessKeyId: "ASIA-INITIAL",
        secretAccessKey: "initial-secret",
        sessionToken: "initial-token",
        expiration: new Date(Date.now() + lifetimeMs),
      };
      const resolveCredentials = vi
        .fn()
        .mockResolvedValueOnce(initialCredentials)
        .mockRejectedValueOnce(new Error("STS unavailable"));
      fromNodeProviderChain.mockReset();
      fromNodeProviderChain.mockImplementation(() => resolveCredentials);

      const first = await createDefaultBedrockProviderAuth({
        profile: "cached-bedrock-test",
      }).credentialProvider();
      const second = await createDefaultBedrockProviderAuth({
        profile: "cached-bedrock-test",
      }).credentialProvider();

      expect(first).toBe(initialCredentials);
      expect(second).toBe(initialCredentials);
      expect(fromNodeProviderChain).toHaveBeenCalledTimes(1);
      expect(resolveCredentials).toHaveBeenCalledTimes(1);

      // Advance into the proactive refresh window while credentials remain valid.
      vi.advanceTimersByTime(
        lifetimeMs -
          (DEFAULT_BEDROCK_REFRESH_MARGIN_MS +
            DEFAULT_BEDROCK_MIN_REMAINING_MS) /
            2,
      );

      const duringFailedRefresh = await createDefaultBedrockProviderAuth({
        profile: "cached-bedrock-test",
      }).credentialProvider();
      await vi.advanceTimersByTimeAsync(0);

      expect(duringFailedRefresh).toBe(initialCredentials);
      expect(resolveCredentials).toHaveBeenCalledTimes(2);
      expect(unhandledRejection).not.toHaveBeenCalled();

      // Failure backoff keeps serving the still-valid credentials without retrying immediately.
      const duringBackoff = await createDefaultBedrockProviderAuth({
        profile: "cached-bedrock-test",
      }).credentialProvider();
      expect(duringBackoff).toBe(initialCredentials);
      expect(resolveCredentials).toHaveBeenCalledTimes(2);
    } finally {
      process.off("unhandledRejection", unhandledRejection);
      fromNodeProviderChain.mockReset();
      fromNodeProviderChain.mockImplementation(() => vi.fn());
      vi.useRealTimers();
    }
  });

  it("retries immediately after a transient cold-start lookup failure", async () => {
    try {
      const recoveredCredentials = {
        accessKeyId: "ASIA-RECOVERED",
        secretAccessKey: "recovered-secret",
        sessionToken: "recovered-token",
        expiration: new Date(
          Date.now() + DEFAULT_BEDROCK_REFRESH_MARGIN_MS * 12,
        ),
      };
      const resolveCredentials = vi
        .fn()
        .mockRejectedValueOnce(new Error("STS timeout"))
        .mockResolvedValueOnce(recoveredCredentials);
      fromNodeProviderChain.mockReset();
      fromNodeProviderChain.mockImplementation(() => resolveCredentials);

      await expect(
        createDefaultBedrockProviderAuth({
          profile: "transient-failure-bedrock-test",
        }).credentialProvider(),
      ).rejects.toThrow("STS timeout");

      const recovered = await createDefaultBedrockProviderAuth({
        profile: "transient-failure-bedrock-test",
      }).credentialProvider();
      expect(recovered).toBe(recoveredCredentials);
      expect(resolveCredentials).toHaveBeenCalledTimes(2);
    } finally {
      fromNodeProviderChain.mockReset();
      fromNodeProviderChain.mockImplementation(() => vi.fn());
    }
  });

  it("does not cache default credentials without an expiration so rotated static keys take effect", async () => {
    try {
      const initialKey = {
        accessKeyId: "AKIA-FIRST",
        secretAccessKey: "first-secret",
      };
      const rotatedKey = {
        accessKeyId: "AKIA-SECOND",
        secretAccessKey: "second-secret",
      };
      const resolveCredentials = vi
        .fn()
        .mockResolvedValueOnce(initialKey)
        .mockResolvedValueOnce(rotatedKey);
      fromNodeProviderChain.mockReset();
      fromNodeProviderChain.mockImplementation(() => resolveCredentials);

      const first = await createDefaultBedrockProviderAuth({
        profile: "static-key-bedrock-test",
      }).credentialProvider();
      const second = await createDefaultBedrockProviderAuth({
        profile: "static-key-bedrock-test",
      }).credentialProvider();

      expect(first).toBe(initialKey);
      expect(second).toBe(rotatedKey);
      expect(resolveCredentials).toHaveBeenCalledTimes(2);
    } finally {
      fromNodeProviderChain.mockReset();
      fromNodeProviderChain.mockImplementation(() => vi.fn());
    }
  });
});

function writeProcessEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("Bedrock LLM host allowlist", () => {
  const originalAllowedHosts = env.LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS;
  const originalCloudRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  const runtimeEndpointEnv = "AWS_ENDPOINT_URL_BEDROCK_RUNTIME";
  const originalRuntimeEndpoint = process.env[runtimeEndpointEnv];

  const userConnection = {
    modelId: "test-model",
    apiKey: JSON.stringify({ apiKey: "bedrock-key" }),
    config: { region: "eu-west-1" },
    credentialSource: "user" as const,
  };

  beforeEach(() => {
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    env.LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS = [];
    writeProcessEnv(runtimeEndpointEnv, undefined);
  });

  afterEach(() => {
    env.LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS = originalAllowedHosts;
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalCloudRegion;
    writeProcessEnv(
      runtimeEndpointEnv,
      typeof originalRuntimeEndpoint === "string"
        ? originalRuntimeEndpoint
        : undefined,
    );
  });

  it("allows the region host only when it is listed", () => {
    env.LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS = ["litellm.corp"];
    expect(() => buildBedrockModel(userConnection)).toThrow(
      OutboundUrlValidationError,
    );

    env.LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS = [
      "bedrock-runtime.eu-west-1.amazonaws.com",
    ];
    expect(() => buildBedrockModel(userConnection)).not.toThrow();
  });

  it("checks the Bedrock endpoint override instead of the region host", () => {
    writeProcessEnv(runtimeEndpointEnv, "https://vpce.internal/bedrock");
    env.LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS = [
      "bedrock-runtime.eu-west-1.amazonaws.com",
    ];
    expect(() => buildBedrockModel(userConnection)).toThrow(
      OutboundUrlValidationError,
    );

    env.LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS = ["vpce.internal"];
    expect(() => buildBedrockModel(userConnection)).not.toThrow();
  });

  it("ignores the allowlist on Langfuse Cloud", () => {
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    env.LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS = ["litellm.corp"];

    expect(() => buildBedrockModel(userConnection)).not.toThrow();
  });
});

describe("Bedrock outbound fetch baggage stripping", () => {
  const contextManager = new AsyncLocalStorageContextManager();
  const callerSpanContext: SpanContext = {
    traceId: "0af7651916cd43dd8448eb211c80319c",
    spanId: "b7ad6b7169203331",
    traceFlags: TraceFlags.SAMPLED,
  };

  beforeAll(() => {
    contextManager.enable();
    context.setGlobalContextManager(contextManager);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(() => {
    context.disable();
  });

  function createCallerContext() {
    const withSpan = trace.setSpanContext(context.active(), callerSpanContext);
    return propagation.setBaggage(
      withSpan,
      propagation.createBaggage({
        "langfuse.project.id": { value: "project-1" },
        "langfuse.org.id": { value: "org-1" },
      }),
    );
  }

  it.each([
    [
      "SigV4 access keys",
      JSON.stringify({ accessKeyId: "AKIA123", secretAccessKey: "secret" }),
    ],
    ["Bedrock API key", JSON.stringify({ apiKey: "bedrock-key" })],
  ])(
    "strips active OTel baggage on buildBedrockModel (%s) while preserving span and outer baggage",
    async (_authLabel, apiKey) => {
      let outboundBaggage: Baggage | undefined = propagation.createBaggage();
      let outboundSpanContext: SpanContext | undefined;

      vi.stubGlobal(
        "fetch",
        vi.fn<typeof globalThis.fetch>(async () => {
          outboundBaggage = propagation.getBaggage(context.active());
          outboundSpanContext = trace.getSpanContext(context.active());
          return Response.json({
            output: {
              message: { role: "assistant", content: [{ text: "ok" }] },
            },
            stopReason: "end_turn",
            usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
            metrics: { latencyMs: 1 },
          });
        }),
      );

      const model = buildBedrockModel({
        modelId: "anthropic.claude-3-5-sonnet-20241022-v2:0",
        apiKey,
        config: { region: "us-east-1" },
        credentialSource: "user",
      });

      let outerBaggageAfter: string | undefined;
      await context.with(createCallerContext(), async () => {
        await generateText({ model, prompt: "hello" });
        outerBaggageAfter = propagation
          .getBaggage(context.active())
          ?.getEntry("langfuse.project.id")?.value;
      });

      expect(outboundBaggage).toBeUndefined();
      expect(outboundSpanContext).toEqual(callerSpanContext);
      expect(outerBaggageAfter).toBe("project-1");
    },
  );

  it.each([
    [
      "SigV4 access keys",
      JSON.stringify({ accessKeyId: "AKIA123", secretAccessKey: "secret" }),
    ],
    ["Bedrock API key", JSON.stringify({ apiKey: "bedrock-key" })],
  ])(
    "strips active OTel baggage on buildBedrockEmbeddingModel (%s) while preserving span and outer baggage",
    async (_authLabel, apiKey) => {
      let outboundBaggage: Baggage | undefined = propagation.createBaggage();
      let outboundSpanContext: SpanContext | undefined;

      vi.stubGlobal(
        "fetch",
        vi.fn<typeof globalThis.fetch>(async () => {
          outboundBaggage = propagation.getBaggage(context.active());
          outboundSpanContext = trace.getSpanContext(context.active());
          return Response.json({
            embedding: [0.1, 0.2],
            inputTextTokenCount: 2,
          });
        }),
      );

      const model = buildBedrockEmbeddingModel({
        modelId: "amazon.titan-embed-text-v2:0",
        apiKey,
        config: { region: "us-east-1" },
        credentialSource: "user",
      });

      let outerBaggageAfter: string | undefined;
      await context.with(createCallerContext(), async () => {
        await embed({ model, value: "hello" });
        outerBaggageAfter = propagation
          .getBaggage(context.active())
          ?.getEntry("langfuse.project.id")?.value;
      });

      expect(outboundBaggage).toBeUndefined();
      expect(outboundSpanContext).toEqual(callerSpanContext);
      expect(outerBaggageAfter).toBe("project-1");
    },
  );
});
