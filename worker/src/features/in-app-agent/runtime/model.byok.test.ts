import { describe, expect, it } from "vitest";
import { encrypt } from "@langfuse/shared/encryption";
import { LLMAdapter } from "@langfuse/shared/src/server";
import {
  buildHaloByokAiSdkLanguageModel,
  isBedrockAnthropicCustomModel,
} from "@langfuse/shared/in-app-agent/server/modelConfig";
import type { LlmApiKeys } from "@langfuse/shared/src/db";

import { applyPromptCacheToCall } from "./promptCache";

function makeEncryptedKey(overrides: Partial<LlmApiKeys> = {}): LlmApiKeys {
  return {
    id: "key-1",
    createdAt: new Date(),
    updatedAt: new Date(),
    provider: "my-anthropic",
    adapter: LLMAdapter.Anthropic,
    displaySecretKey: "sk-ant-...1234",
    secretKey: encrypt("sk-ant-test-secret-value-123456"),
    baseURL: null,
    customModels: [],
    withDefaultModels: true,
    extraHeaders: encrypt(
      JSON.stringify({ "X-Custom-Auth": "hdr-secret-9876" }),
    ),
    extraHeaderKeys: ["X-Custom-Auth"],
    config: null,
    externalId: null,
    projectId: null,
    organizationId: "org-1",
    ...overrides,
  };
}

describe("Halo BYOK worker model construction and prompt caching", () => {
  it("builds a LanguageModelV4 via buildAiSdkModel and collects secrets to redact", async () => {
    const built = await buildHaloByokAiSdkLanguageModel({
      llmApiKey: makeEncryptedKey(),
      modelId: "claude-sonnet-4-5",
      organizationId: "org-1",
    });

    expect(typeof built.model).toBe("object");
    expect(
      (built.model as { specificationVersion?: string }).specificationVersion,
    ).toBe("v4");
    expect(built.secretsToRedact).toContain("sk-ant-test-secret-value-123456");
    expect(built.secretsToRedact).toContain("hdr-secret-9876");
  });

  it("applies Bedrock prompt cache checkpoints for custom inference profile ARNs marked modelFamily=anthropic", () => {
    const arn =
      "arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc123";
    const isAnthropicArn = isBedrockAnthropicCustomModel(arn, {
      region: "us-east-1",
      customModelConfig: {
        [arn]: { modelFamily: "anthropic" },
      },
    });
    expect(isAnthropicArn).toBe(true);

    const options = applyPromptCacheToCall({
      provider: "amazon-bedrock",
      modelId: arn,
      isBedrockAnthropicModel: isAnthropicArn,
      options: {
        prompt: [
          { role: "system", content: "You are Halo." },
          { role: "user", content: [{ type: "text", text: "Hello" }] },
        ],
      },
    });

    expect(
      (
        options.prompt[0] as {
          providerOptions?: { bedrock?: { cachePoint?: unknown } };
        }
      ).providerOptions?.bedrock?.cachePoint,
    ).toEqual({ type: "default" });
  });
});
