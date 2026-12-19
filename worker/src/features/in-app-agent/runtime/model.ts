import { createAmazonBedrock } from "ai-sdk-amazon-bedrock-v4";
import { createBedrockAnthropic } from "ai-sdk-amazon-bedrock-v4/anthropic";
import { createAnthropic } from "ai-sdk-anthropic-v4";
import { createVertex } from "ai-sdk-google-vertex-v4";
import { createVertexAnthropic } from "ai-sdk-google-vertex-v4/anthropic";
import { createOpenAICompatible } from "ai-sdk-openai-compatible-v4";
import { createOpenAI } from "ai-sdk-openai-v4";

import type { InAppAgentModelConfig } from "@langfuse/shared/in-app-agent/server/modelProvider";
import {
  isOpenAICompatibleEndpoint,
  resolveLangfuseAIOpenAICall,
} from "@langfuse/shared/in-app-agent/server/openaiCompatibility";
import { env } from "@langfuse/shared/src/env";
import {
  assertValidAnthropicVertexModelName,
  createDefaultBedrockProviderAuth,
  generateVertexAccessTokenFromADC,
  isClaudeModel,
  resolveVertexProjectIdFromADC,
} from "@langfuse/shared/src/server";

const BEDROCK_CLAUDE_MODEL_ID_PART = "anthropic.claude";
const ANTHROPIC_CLAUDE_MODEL_ID_PART = "claude";

// Existing Vertex connections default the location to "global" for both model
// families; the in-app agent follows the same default.
const DEFAULT_VERTEX_LOCATION = "global";

export type InAppAgentLanguageModel = ReturnType<
  ReturnType<typeof createAmazonBedrock>
>;

export async function createInAppAgentLanguageModel(params: {
  config: InAppAgentModelConfig;
  awsProfile?: string;
}): Promise<InAppAgentLanguageModel> {
  switch (params.config.provider) {
    case "anthropic": {
      const anthropic = createAnthropic({
        apiKey: params.config.apiKey,
        baseURL: params.config.baseURL,
        ...(params.config.extraHeaders
          ? { headers: params.config.extraHeaders }
          : {}),
      });

      return anthropic(
        params.config.modelId as Parameters<typeof anthropic>[0],
      ) as InAppAgentLanguageModel;
    }
    case "openai": {
      return createOpenAIInAppAgentLanguageModel(
        params.config,
      ) as InAppAgentLanguageModel;
    }
    case "vertex": {
      return (await createVertexInAppAgentLanguageModel(
        params.config,
      )) as InAppAgentLanguageModel;
    }
    case "bedrock": {
      const settings = {
        ...(params.config.region ? { region: params.config.region } : {}),
        ...createDefaultBedrockProviderAuth(
          params.awsProfile ? { profile: params.awsProfile } : undefined,
        ),
      };

      // Claude goes through InvokeModel with the Anthropic Messages format,
      // which supports native tool search; Converse does not.
      if (params.config.modelId.includes(BEDROCK_CLAUDE_MODEL_ID_PART)) {
        return withConfiguredResponseModelId(
          createBedrockAnthropic(settings)(
            params.config.modelId,
          ) as InAppAgentLanguageModel,
        );
      }

      const bedrock = createAmazonBedrock(settings);

      return bedrock(params.config.modelId as Parameters<typeof bedrock>[0]);
    }
    default: {
      const _exhaustive: never = params.config;
      throw new Error(
        `Unsupported Langfuse AI provider: ${(_exhaustive as InAppAgentModelConfig).provider}`,
      );
    }
  }
}

async function createVertexInAppAgentLanguageModel(config: {
  modelId: string;
  location?: string;
}) {
  // Vertex authenticates through application default credentials, and the AI
  // SDK needs the project spelled out for URL construction, so resolve it from
  // the same credential chain. Project and token both come from shared so the
  // worker never constructs google-auth-library (pnpm does not expose it).
  const project = await resolveVertexProjectIdFromADC();
  const location = config.location ?? DEFAULT_VERTEX_LOCATION;

  if (isClaudeModel(config.modelId)) {
    assertValidAnthropicVertexModelName(config.modelId);

    const vertexAnthropic = createVertexAnthropic({
      project,
      location,
      generateAuthToken: generateVertexAccessTokenFromADC,
    });

    return vertexAnthropic(
      config.modelId as Parameters<typeof vertexAnthropic>[0],
    );
  }

  const vertex = createVertex({ project, location });

  return vertex(config.modelId as Parameters<typeof vertex>[0]);
}

// Claude on Bedrock InvokeModel reports the Anthropic model name (for example
// `claude-opus-5-5`) as the response model. Generations are traced with the
// response model, and Bedrock prices match the configured Bedrock model id
// (for example `eu.anthropic.claude-opus-5-5`), so report that id instead.
function withConfiguredResponseModelId(
  model: InAppAgentLanguageModel,
): InAppAgentLanguageModel {
  // Copy provider/supportedUrls explicitly: they are prototype getters, and
  // object spread only copies own enumerable properties.
  return {
    ...model,
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: async (options) => {
      const result = await model.doGenerate(options);

      return result.response
        ? {
            ...result,
            response: { ...result.response, modelId: model.modelId },
          }
        : result;
    },
    doStream: async (options) => {
      const result = await model.doStream(options);

      return {
        ...result,
        stream: result.stream.pipeThrough(
          new TransformStream({
            transform(part, controller) {
              controller.enqueue(
                part.type === "response-metadata"
                  ? { ...part, modelId: model.modelId }
                  : part,
              );
            },
          }),
        ),
      };
    },
  };
}

function createOpenAIInAppAgentLanguageModel(config: {
  modelId: string;
  apiKey: string;
  baseURL?: string;
  extraHeaders?: Record<string, string>;
}) {
  const { apiMode } = resolveLangfuseAIOpenAICallFromEnv(config.baseURL);
  const extraHeaders = config.extraHeaders
    ? { headers: config.extraHeaders }
    : {};

  // Match Ask AI / playground: custom OpenAI-compatible URLs use the
  // compatible Chat Completions client so OpenAI chat heuristics do not
  // run on a Claude (or other) model id behind a gateway.
  if (
    apiMode === "chat-completions" &&
    isOpenAICompatibleEndpoint(config.baseURL)
  ) {
    const openaiCompatible = createOpenAICompatible({
      name: "openai",
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      ...extraHeaders,
    });

    return openaiCompatible.languageModel(config.modelId);
  }

  const openai = createOpenAI({
    apiKey: config.apiKey,
    ...(config.baseURL ? { baseURL: config.baseURL } : {}),
    ...extraHeaders,
    ...(apiMode === "responses" && isAzureFoundryProjectEndpoint(config.baseURL)
      ? { fetch: fetchWithExplicitMessageItemType }
      : {}),
  });

  return apiMode === "responses"
    ? openai.responses(config.modelId)
    : openai.chat(config.modelId);
}

function isAzureFoundryProjectEndpoint(baseURL: string | undefined): boolean {
  if (!baseURL || !URL.canParse(baseURL)) return false;
  const url = new URL(baseURL);
  return (
    url.hostname.endsWith(".services.ai.azure.com") &&
    /^\/api\/projects\/[^/]+\/openai\/v1\/?$/.test(url.pathname)
  );
}

function fetchWithExplicitMessageItemType(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1],
): ReturnType<typeof fetch> {
  if (typeof init?.body !== "string") return fetch(input, init);

  const body = JSON.parse(init.body) as { input?: unknown[] };
  if (!Array.isArray(body.input)) return fetch(input, init);

  return fetch(input, {
    ...init,
    body: JSON.stringify({
      ...body,
      input: body.input.map((item) => {
        if (
          item &&
          typeof item === "object" &&
          "role" in item &&
          (item.role === "system" ||
            item.role === "developer" ||
            item.role === "user" ||
            item.role === "assistant") &&
          "content" in item
        ) {
          return { ...item, type: "message" };
        }
        return item;
      }),
    }),
  });
}

// Adaptive thinking is the default for every Claude model so new generations
// work without maintaining a model list. Older models that only support
// thinking.type.enabled (e.g. haiku 4.5) reject adaptive with a 400 — the
// in-app agent must run on a model generation that supports it.
//
// Claude on Bedrock runs the Anthropic Messages model, which reads the
// canonical "anthropic" provider options. Adaptive thinking only engages with
// an effort level; the provider maps it onto the wire `output_config.effort`.
/** @internal */
export function getBedrockReasoningProviderOptions(modelId: string) {
  if (!modelId.includes(BEDROCK_CLAUDE_MODEL_ID_PART)) {
    return undefined;
  }

  return {
    anthropic: {
      thinking: {
        type: "adaptive" as const,
        display: "summarized" as const,
      },
      effort: "medium" as const,
    },
  };
}

/**
 * Anthropic's server-side tool search for Claude on Bedrock and the Anthropic
 * API. Tools marked `providerOptions.anthropic.deferLoading` stay out of the
 * context until this tool returns them. Returns the tool with the name the
 * agent registers it under; other providers get no search tool.
 */
export function getInAppAgentToolSearchTool(config: InAppAgentModelConfig) {
  if (
    config.provider === "bedrock" &&
    config.modelId.includes(BEDROCK_CLAUDE_MODEL_ID_PART)
  ) {
    return {
      name: "toolSearch",
      tool: createBedrockAnthropic().tools.toolSearchBm25_20251119(),
    };
  }

  if (
    config.provider === "anthropic" &&
    config.modelId.includes(ANTHROPIC_CLAUDE_MODEL_ID_PART)
  ) {
    return {
      name: "toolSearch",
      tool: createAnthropic().tools.toolSearchBm25_20251119(),
    };
  }

  return undefined;
}

export function getInAppAgentReasoningProviderOptions(
  config: InAppAgentModelConfig,
) {
  switch (config.provider) {
    case "anthropic": {
      if (!config.modelId.includes(ANTHROPIC_CLAUDE_MODEL_ID_PART)) {
        return undefined;
      }

      return {
        anthropic: {
          thinking: {
            type: "adaptive" as const,
            display: "summarized" as const,
          },
        },
      };
    }
    case "openai": {
      const call = resolveLangfuseAIOpenAICallFromEnv(config.baseURL);
      if (
        call.apiMode !== "responses" ||
        !config.modelId.includes(ANTHROPIC_CLAUDE_MODEL_ID_PART)
      ) {
        return call.providerOptions;
      }

      return forceResponsesReasoning(call.providerOptions);
    }
    case "vertex": {
      // Claude on Vertex runs the Anthropic Messages model, which reads its
      // canonical "anthropic" provider options regardless of the
      // vertex-prefixed provider name.
      //
      // Gemini has no adaptive switch: thoughts surface only with an explicit
      // thinkingBudget alongside includeThoughts, so it currently spends
      // reasoning tokens without showing them. Wiring that up needs a default
      // budget and should reuse the budget and clamp rules in
      // buildThinkingConfig rather than restate them, so it stays out of here.
      if (!isClaudeModel(config.modelId)) {
        return undefined;
      }

      return {
        anthropic: {
          thinking: {
            type: "adaptive" as const,
            display: "summarized" as const,
          },
          // Adaptive thinking only engages when an effort level accompanies
          // it; without this the model silently answers with no thinking at
          // all. These models also reject thinking.type.enabled outright.
          // The provider maps this onto the wire `output_config.effort`.
          effort: "medium" as const,
        },
      };
    }
    case "bedrock":
      return getBedrockReasoningProviderOptions(config.modelId);
    default: {
      const _exhaustive: never = config;
      return undefined;
    }
  }
}

function resolveLangfuseAIOpenAICallFromEnv(baseURL: string | undefined) {
  return resolveLangfuseAIOpenAICall({
    baseURL,
    useResponsesApi: env.LANGFUSE_AI_USE_RESPONSES_API,
  });
}

// @ai-sdk/openai sends `reasoning` (and requests encrypted reasoning for
// stateless replay) only for model ids it detects as gpt/o-series reasoning
// models. `forceReasoning` extends that to Claude ids behind a Responses
// gateway. Forced reasoning also defaults `systemMessageMode` to `developer`;
// pinning it to `system` keeps the system role, so the reasoning fields are
// the only difference from the unforced request.
function forceResponsesReasoning(
  providerOptions: Extract<
    ReturnType<typeof resolveLangfuseAIOpenAICallFromEnv>,
    { apiMode: "responses" }
  >["providerOptions"],
) {
  return {
    openai: {
      ...providerOptions.openai,
      forceReasoning: true,
      systemMessageMode: "system" as const,
    },
  };
}
