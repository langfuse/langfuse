/* eslint-disable @typescript-eslint/no-use-before-define */
import { type ZodType } from "zod";

import {
  Output,
  embedMany,
  generateText,
  jsonSchema,
  streamText,
  tool,
  type GenerateTextAbortEvent,
  type GenerateTextInclude,
  type GenerateTextOnAbortCallback,
  type GenerateTextOnEndCallback,
  type GenerateTextResult,
  type EmbedManyResult,
  type Experimental_DownloadFunction,
  type JSONValue,
  type LanguageModelCallOptions,
  type ModelMessage,
  type StreamTextOnErrorCallback,
  type StreamTextResult,
  type TimeoutConfiguration,
  type ToolSet,
} from "ai";

import { decrypt } from "../../encryption";
import { env } from "../../env";
import type { LLMConnectionConfig } from "../../interfaces/customLLMProviderConfigSchemas";
import { LLMValidationError } from "./errors";
import { resolveEvaluatorMediaTransport } from "./mediaMessages";
import { mapChatMessagesToModelMessages } from "./ai-sdk/messages";
import { buildAiSdkEmbeddingModel, buildAiSdkModel } from "./ai-sdk/providers";
import { translateAnthropicProviderOptions } from "./ai-sdk/providers/anthropic";
import { translateBedrockProviderOptions } from "./ai-sdk/providers/bedrock";
import { translateGoogleProviderOptions } from "./ai-sdk/providers/google";
import {
  isOpenAICompatibleEndpoint,
  translateOpenAIProviderOptions,
} from "./ai-sdk/providers/openai";
import {
  translateAnthropicProviderTools,
  translateOpenAIProviderTools,
  type TranslatedProviderTools,
} from "./ai-sdk/providers/providerTools";
import { wrapFetchWithOpenRouterInternalTraceProvenance } from "./ai-sdk/openRouterProvenance";
import type {
  LLMCredentialSource,
  TranslatedProviderOptions,
} from "./ai-sdk/providers/types";
import { isClaudeModel } from "./ai-sdk/providers/vertex";
import {
  recordAiSdkExecution,
  resolveAiSdkModelConfig,
} from "./ai-sdk/resolveAiSdkModelConfig";
import {
  createAiSdkTelemetryCapture,
  type AiSdkTelemetryCapture,
} from "./ai-sdk/telemetry";
import { createSecureLlmFetch } from "./secureLlmFetch";
import type {
  ChatMessage,
  LLMJSONSchema,
  LLMToolDefinition,
  ModelParams,
  TraceSinkParams,
} from "./types";
import { LangfuseInternalTraceEnvironment, LLMAdapter } from "./types";
import { decryptAndParseExtraHeaders } from "./utils";

type RuntimeContext = Record<string, unknown>;
type ProviderOptions = Record<string, Record<string, JSONValue>>;

const CLIENT_INITIATED_NON_STREAMING_LLM_TIMEOUT_CAP_MS = 95_000;

// Finish client-initiated non-streaming calls before the 102-second load balancer timeout.
export const getClientInitiatedNonStreamingLlmTimeoutMs = () =>
  Math.min(
    env.LANGFUSE_FETCH_LLM_COMPLETION_TIMEOUT_MS,
    CLIENT_INITIATED_NON_STREAMING_LLM_TIMEOUT_CAP_MS,
  );

export type LLMModelRef = {
  adapter: LLMAdapter;
  id: string;
};

export type LLMConnection = {
  /** Project from the stored credential's DB row, never from a raw credential request. */
  projectId?: string;
  /** Set instead of projectId when testing an organization connection. */
  organizationId?: string;
  /** Encrypted credential. It is decrypted only inside the execution boundary. */
  secretKey: string;
  /** Encrypted external ID of a Bedrock connection with IAM role auth, from its DB row. */
  externalId?: string | null;
  /** Encrypted JSON object of additional headers. */
  extraHeaders?: string | null;
  baseURL?: string | null;
  config?: LLMConnectionConfig | null;
};

export type LLMModelMessage = ModelMessage;
export type LLMToolSet = ToolSet;
export type LLMProviderOptions = ProviderOptions;
export type LLMOutput<
  OUTPUT = unknown,
  PARTIAL = unknown,
  ELEMENT = never,
> = Output.Output<OUTPUT, PARTIAL, ELEMENT>;

export type StreamLLMTextOnAbortCallback<TOOLS extends ToolSet = ToolSet> =
  GenerateTextOnAbortCallback<TOOLS, RuntimeContext>;

type BaseLLMTextOptions<TOOLS extends ToolSet, OUTPUT extends Output.Output> = {
  model: LLMModelRef;
  connection: LLMConnection;
  /** Per-call OpenAI Chat provider selection; omitted preserves connection routing. */
  openAIChatProvider?: "native";
  messages: ModelMessage[];
  /**
   * Tool definitions only. Supplying an `execute` function is rejected so a
   * completion cannot silently become an agent loop inside this boundary.
   */
  tools?: TOOLS;
  output?: OUTPUT;
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  reasoning?: LanguageModelCallOptions["reasoning"];
  /** Canonical, provider-namespaced AI SDK options. */
  providerOptions?: ProviderOptions;
  maxRetries?: number;
  timeout?: TimeoutConfiguration<TOOLS>;
  abortSignal?: AbortSignal;
  trace?: TraceSinkParams;
  /**
   * Internal Langfuse trace environment stamped onto outbound provider
   * provenance (such as OpenRouter Broadcast) even when Langfuse does not emit
   * an internal trace for this call. Defaults to `trace?.environment`.
   */
  internalEnvironment?: LangfuseInternalTraceEnvironment;
  /**
   * Input recorded on traced root and generation spans. Defaults to messages.
   * Use this when provider messages contain ephemeral credentials such as
   * signed media URLs.
   */
  traceInput?: unknown;
  credentialSource?: LLMCredentialSource;
  onEnd?: GenerateTextOnEndCallback<TOOLS, RuntimeContext>;
};

export type GenerateLLMTextOptions<
  TOOLS extends ToolSet = {},
  OUTPUT extends Output.Output = Output.Output<string, string, never>,
> = BaseLLMTextOptions<TOOLS, OUTPUT> & {
  include?: GenerateTextInclude;
};

export type StreamLLMTextOptions<
  TOOLS extends ToolSet = {},
  OUTPUT extends Output.Output = Output.Output<string, string, never>,
> = BaseLLMTextOptions<TOOLS, OUTPUT> & {
  onError?: StreamTextOnErrorCallback;
  onAbort?: StreamLLMTextOnAbortCallback<TOOLS>;
};

export type GenerateLLMTextResult<
  TOOLS extends ToolSet = {},
  OUTPUT extends Output.Output = Output.Output<string, string, never>,
> = GenerateTextResult<TOOLS, RuntimeContext, OUTPUT>;

export type StreamLLMTextResult<
  TOOLS extends ToolSet = {},
  OUTPUT extends Output.Output = Output.Output<string, string, never>,
> = StreamTextResult<TOOLS, RuntimeContext, OUTPUT>;

type PreparedLLMTextCall<TOOLS extends ToolSet> = {
  languageModel: Awaited<ReturnType<typeof buildAiSdkModel>>;
  capture?: AiSdkTelemetryCapture;
  runInTraceContext: <T>(fn: () => T) => T;
  callOptions: {
    messages: ModelMessage[];
    allowSystemInMessages: true;
    tools?: TOOLS;
    maxOutputTokens?: number;
    temperature?: number;
    topP?: number;
    reasoning?: LanguageModelCallOptions["reasoning"];
    providerOptions?: ProviderOptions;
    maxRetries?: number;
    timeout: TimeoutConfiguration<TOOLS>;
    abortSignal?: AbortSignal;
    experimental_download: Experimental_DownloadFunction;
    telemetry?: AiSdkTelemetryCapture["telemetry"];
  };
};

/** Executes one non-streaming LLM call and returns the native AI SDK result. */
export async function generateLLMText<
  TOOLS extends ToolSet = {},
  OUTPUT extends Output.Output = Output.Output<string, string, never>,
>(
  options: GenerateLLMTextOptions<TOOLS, OUTPUT>,
): Promise<GenerateLLMTextResult<TOOLS, OUTPUT>> {
  const prepared = await prepareLLMTextCall(options);
  const { capture, runInTraceContext } = prepared;

  try {
    const result = await runInTraceContext(() =>
      generateText<TOOLS, RuntimeContext, OUTPUT>({
        model: prepared.languageModel,
        ...prepared.callOptions,
        output: options.output,
        include: options.include,
        onEnd: options.onEnd,
      }),
    );

    capture?.setRootOutput(
      options.output
        ? result.output
        : toTraceOutput({
            text: result.text,
            reasoningText: result.finalStep.reasoningText,
            toolCalls: result.toolCalls,
          }),
    );

    return result;
  } catch (error) {
    capture?.setRootError(error);
    throw error;
  } finally {
    await capture?.flush();
  }
}

/**
 * Starts one streaming LLM call and returns the native AI SDK stream result.
 * Model construction can be asynchronous (notably Vertex ADC), so callers
 * await this function before consuming `textStream`, `stream`, or result
 * promises.
 */
export async function streamLLMText<
  TOOLS extends ToolSet = {},
  OUTPUT extends Output.Output = Output.Output<string, string, never>,
>(
  options: StreamLLMTextOptions<TOOLS, OUTPUT>,
): Promise<StreamLLMTextResult<TOOLS, OUTPUT>> {
  const prepared = await prepareLLMTextCall(options);
  const { capture, runInTraceContext } = prepared;

  try {
    return runInTraceContext(() =>
      streamText<TOOLS, RuntimeContext, OUTPUT>({
        model: prepared.languageModel,
        ...prepared.callOptions,
        output: options.output,
        onEnd: async (event) => {
          capture?.setRootOutput(
            toTraceOutput({
              text: event.text,
              reasoningText: event.finalStep.reasoningText,
              toolCalls: event.toolCalls,
            }),
          );
          try {
            await options.onEnd?.(event);
          } finally {
            await capture?.flush();
          }
        },
        onError: async (event) => {
          capture?.setRootError(event.error);
          try {
            await options.onError?.(event);
          } finally {
            await capture?.flush();
          }
        },
        onAbort: async (event) => {
          const nativeEvent = event as GenerateTextAbortEvent<
            TOOLS,
            RuntimeContext
          >;
          capture?.setRootError(
            nativeEvent.reason ??
              new DOMException("LLM call aborted", "AbortError"),
          );
          try {
            await options.onAbort?.(nativeEvent);
          } finally {
            await capture?.flush();
          }
        },
      }),
    );
  } catch (error) {
    capture?.setRootError(error);
    await capture?.flush();
    throw error;
  }
}

async function prepareLLMTextCall<
  TOOLS extends ToolSet,
  OUTPUT extends Output.Output,
>(
  options: BaseLLMTextOptions<TOOLS, OUTPUT>,
): Promise<PreparedLLMTextCall<TOOLS>> {
  assertDefinitionOnlyTools(options.tools);

  const credentialSource = options.credentialSource ?? "user";
  const timeout =
    options.timeout ?? env.LANGFUSE_FETCH_LLM_COMPLETION_TIMEOUT_MS;

  const modelConfig = resolveAiSdkModelConfig({
    model: options.model,
    connectionConfig: options.connection.config,
    baseURL: options.connection.baseURL,
    credentialSource,
  });
  recordAiSdkExecution({ model: options.model, modelConfig });

  const { apiKey, extraHeaders, createFetch } = openLLMConnection(
    options.connection,
    options.internalEnvironment ?? options.trace?.environment,
  );

  const languageModel = await buildAiSdkModel({
    model: options.model,
    modelConfig,
    openAIChatProvider: options.openAIChatProvider,
    apiKey,
    baseURL: options.connection.baseURL,
    extraHeaders,
    config: options.connection.config,
    projectId: options.connection.projectId,
    organizationId: options.connection.organizationId,
    externalId: options.connection.externalId,
    credentialSource,
    createFetch,
  });

  const capture = options.trace
    ? createAiSdkTelemetryCapture({
        traceSinkParams: options.trace,
        rootInput: options.traceInput ?? options.messages,
        generationInput: options.traceInput,
      })
    : undefined;

  return {
    languageModel,
    capture,
    runInTraceContext: <T>(fn: () => T): T =>
      capture ? capture.run(fn) : fn(),
    callOptions: {
      messages: options.messages,
      allowSystemInMessages: true,
      tools: options.tools,
      maxOutputTokens: options.maxOutputTokens,
      temperature: options.temperature,
      topP: options.topP,
      reasoning: options.reasoning,
      providerOptions: options.providerOptions,
      maxRetries: options.maxRetries,
      timeout,
      abortSignal: options.abortSignal,
      // URL transport preserves provider-supported media URLs without downloading
      // them. Inline and disabled modes continue to block remote downloads.
      experimental_download: createEvaluatorMediaUrlPolicy(options.messages),
      ...(capture ? { telemetry: capture.telemetry } : {}),
    },
  };
}

function openLLMConnection(
  connection: LLMConnection,
  internalEnvironment?: string,
) {
  const apiKey = decrypt(connection.secretKey);
  const extraHeaders = decryptAndParseExtraHeaders(connection.extraHeaders);
  const createFetch = (
    logContext: string,
    additionalSensitiveHeaders?: string[],
  ) =>
    wrapFetchWithOpenRouterInternalTraceProvenance({
      fetchImpl: createSecureLlmFetch({
        logContext,
        // Connection-specific headers are encrypted at rest and can contain
        // gateway credentials. Keep them on same-origin redirects, but strip
        // them alongside provider auth headers when the origin changes.
        additionalSensitiveHeaders: (additionalSensitiveHeaders ?? []).concat(
          Object.keys(extraHeaders ?? {}),
        ),
      }),
      baseURL: connection.baseURL,
      internalEnvironment,
    });
  return { apiKey, extraHeaders, createFetch };
}

/** Embeds values with a persisted connection, batched per provider limit; calls are not traced. */
export async function embedLLMText(options: {
  model: LLMModelRef;
  connection: LLMConnection;
  values: string[];
  dimensions?: number;
  providerOptions?: ProviderOptions;
  internalEnvironment?: LangfuseInternalTraceEnvironment;
  maxRetries?: number;
  maxParallelCalls?: number;
  abortSignal?: AbortSignal;
}): Promise<EmbedManyResult> {
  resolveAiSdkModelConfig({
    model: options.model,
    connectionConfig: options.connection.config,
    baseURL: options.connection.baseURL,
    credentialSource: "user",
  });
  const { apiKey, extraHeaders, createFetch } = openLLMConnection(
    options.connection,
    options.internalEnvironment,
  );
  const embeddingModel = await buildAiSdkEmbeddingModel({
    model: options.model,
    projectId: options.connection.projectId,
    organizationId: options.connection.organizationId,
    externalId: options.connection.externalId,
    apiKey,
    baseURL: options.connection.baseURL,
    extraHeaders,
    config: options.connection.config,
    credentialSource: "user",
    createFetch,
  });
  return embedMany({
    model: embeddingModel,
    values: options.values,
    dimensions: options.dimensions,
    providerOptions: options.providerOptions,
    maxRetries: options.maxRetries,
    maxParallelCalls: options.maxParallelCalls,
    abortSignal: options.abortSignal,
  });
}

export function createEvaluatorMediaUrlPolicy(
  messages: ModelMessage[],
): Experimental_DownloadFunction {
  const transport = resolveEvaluatorMediaTransport({
    configured: env.LANGFUSE_EVALUATOR_MEDIA_TRANSPORT,
    cloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  });

  return transport === "url"
    ? createProviderSupportedMediaUrlPolicy(messages)
    : rejectRemoteMediaDownloads;
}

const rejectRemoteMediaDownloads: Experimental_DownloadFunction = async (
  downloads,
) => {
  if (downloads.length > 0) {
    throw new LLMValidationError({
      code: "invalid-request",
      message:
        "Remote media downloads are not supported on the Langfuse server; use provider-supported URLs or inline data instead",
    });
  }
  return [];
};

function createProviderSupportedMediaUrlPolicy(
  messages: ModelMessage[],
): Experimental_DownloadFunction {
  // Keep the media type beside each URL so validation errors can explain which
  // input the selected model rejected.
  const mediaTypesByUrl = new Map<string, string>();
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part.type === "file" && part.data instanceof URL) {
        mediaTypesByUrl.set(part.data.href, part.mediaType);
      }
    }
  }

  return (downloads) =>
    enforceProviderSupportedMediaUrls(downloads, mediaTypesByUrl);
}

// The AI SDK asks about every URL. Preserve URLs supported by the provider and
// reject the rest instead of letting the SDK download them on this server.
async function enforceProviderSupportedMediaUrls(
  downloads: Parameters<Experimental_DownloadFunction>[0],
  mediaTypesByUrl: Map<string, string>,
) {
  const unsupportedDownloads = downloads.filter(
    ({ isUrlSupportedByModel }) => !isUrlSupportedByModel,
  );
  if (unsupportedDownloads.length > 0) {
    const mediaTypes = [
      ...new Set(
        unsupportedDownloads
          .map(({ url }) => mediaTypesByUrl.get(url.href))
          .filter((mediaType): mediaType is string => Boolean(mediaType)),
      ),
    ];
    const mediaTypeList = mediaTypes.join(", ");
    const mediaDescription = mediaTypeList
      ? `media with type ${mediaTypeList}`
      : "media";
    const modelSupportDescription = mediaTypeList
      ? `this media type. To continue, narrow the variable mapping so it does not include this media, or select a model that supports ${mediaTypeList}.`
      : "one or more media types. To continue, narrow the variable mapping so it does not include this media, or select a model that supports it.";

    throw new LLMValidationError({
      code: "invalid-request",
      message: `The interpolated prompt contains ${mediaDescription}, but the selected model does not support ${modelSupportDescription}`,
    });
  }
  // null instructs AI SDK to preserve each provider-supported URL as-is.
  return downloads.map(() => null);
}

export const providerSupportedMediaUrlPolicy: Experimental_DownloadFunction = (
  downloads,
) => enforceProviderSupportedMediaUrls(downloads, new Map());

function assertDefinitionOnlyTools(tools: ToolSet | undefined): void {
  if (!tools) return;

  const executableTool = Object.entries(tools).find(
    ([, definition]) =>
      typeof (definition as { execute?: unknown }).execute === "function",
  );
  if (!executableTool) return;

  throw new LLMValidationError({
    code: "invalid-request",
    message: `Tool "${executableTool[0]}" must not define execute; LLM text calls only accept tool definitions`,
  });
}

function toTraceOutput(params: {
  text: string;
  reasoningText?: string;
  toolCalls: readonly unknown[];
}): unknown {
  const { text, reasoningText, toolCalls } = params;

  if (toolCalls.length > 0) {
    return {
      text,
      toolCalls,
      ...(reasoningText ? { reasoningText } : {}),
    };
  }
  if (reasoningText) return { text, reasoningText };

  return text;
}

/** Creates definition-only AI SDK tools from the persisted playground shape. */
export function createLLMToolSet(tools: LLMToolDefinition[]): ToolSet {
  return Object.fromEntries(
    tools.map((definition) => [
      definition.name,
      tool({
        description: definition.description,
        inputSchema: jsonSchema(
          definition.parameters as Parameters<typeof jsonSchema>[0],
        ),
      }),
    ]),
  );
}

/** Creates a typed AI SDK object output from Zod or persisted JSON Schema. */
export function createLLMOutput<OUTPUT>(
  schema: ZodType<OUTPUT>,
): Output.Output<OUTPUT, unknown, never>;
export function createLLMOutput(
  schema: LLMJSONSchema,
): Output.Output<Record<string, unknown>, unknown, never>;
export function createLLMOutput(
  schema: ZodType | LLMJSONSchema,
): Output.Output<unknown, unknown, never>;
export function createLLMOutput(
  schema: ZodType | LLMJSONSchema,
): Output.Output<unknown, unknown, never> {
  const isStandardSchema =
    schema instanceof Object && "~standard" in (schema as object);
  const flexibleSchema = isStandardSchema
    ? (schema as ZodType)
    : jsonSchema(schema as Parameters<typeof jsonSchema>[0]);

  return Output.object({ schema: flexibleSchema }) as Output.Output<
    unknown,
    unknown,
    never
  >;
}

export type LegacyLLMTextOptions = {
  model: LLMModelRef;
  connection: LLMConnection;
  messages: ModelMessage[];
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
  reasoning?: LanguageModelCallOptions["reasoning"];
  providerOptions?: ProviderOptions;
  /**
   * Provider-executed tools (e.g. web search) from the persisted provider
   * options. Callers that pass their own tools must merge these in.
   */
  tools?: ToolSet;
  credentialSource: LLMCredentialSource;
};

/**
 * Compatibility boundary for persisted/UI Langfuse shapes. New runtime code
 * should pass native messages and namespaced provider options directly.
 */
export function mapLegacyLLMCompletionParams(params: {
  messages: ChatMessage[];
  modelParams: ModelParams;
  connection: LLMConnection;
  credentialSource?: LLMCredentialSource;
}): LegacyLLMTextOptions {
  const { modelParams } = params;
  const { providerOptions, tools } = translateLegacyProviderOptions({
    modelParams,
    connection: params.connection,
  });

  return {
    model: { adapter: modelParams.adapter, id: modelParams.model },
    connection: params.connection,
    messages: mapChatMessagesToModelMessages(params.messages, {
      adapter: modelParams.adapter,
    }),
    maxOutputTokens: modelParams.max_tokens,
    temperature: modelParams.temperature,
    topP: modelParams.top_p,
    reasoning:
      modelParams.adapter === LLMAdapter.OpenAI &&
      (params.connection.config?.useResponsesApi === true ||
        !isOpenAICompatibleEndpoint(params.connection.baseURL)) &&
      isOpenAIDefaultNonReasoningModel(modelParams.model)
        ? "none"
        : undefined,
    providerOptions,
    ...(tools ? { tools } : {}),
    credentialSource: params.credentialSource ?? "user",
  };
}

function translateLegacyProviderOptions(params: {
  modelParams: ModelParams;
  connection: LLMConnection;
}): { providerOptions: ProviderOptions | undefined; tools?: ToolSet } {
  const { modelParams, connection } = params;
  let namespace: string;
  let translated: TranslatedProviderOptions;
  let translatedTools: TranslatedProviderTools | undefined;

  switch (modelParams.adapter) {
    case LLMAdapter.OpenAI: {
      namespace = "openai";
      const useResponsesApi = connection.config?.useResponsesApi === true;
      const useOpenAICompatibleChat =
        !useResponsesApi && isOpenAICompatibleEndpoint(connection.baseURL);
      const split = splitOpenAIProviderTools(modelParams.providerOptions, {
        useResponsesApi,
        useOpenAICompatibleChat,
      });
      translatedTools = split.translatedTools;
      translated = translateOpenAIProviderOptions(split.providerOptions, {
        passthroughUnknown: useOpenAICompatibleChat,
        target: useOpenAICompatibleChat ? "openai-compatible" : "openai",
      });
      // Never add Langfuse-derived controls to these translated options.
      // Custom OpenAI-compatible connections intentionally forward unknown
      // keys to the wire. Portable controls such as reasoning belong on the
      // top-level AI SDK call instead.
      break;
    }
    case LLMAdapter.Azure:
      namespace = "openai";
      translated = translateOpenAIProviderOptions(modelParams.providerOptions);
      break;
    case LLMAdapter.Anthropic: {
      namespace = "anthropic";
      const split = splitAnthropicProviderTools(modelParams.providerOptions);
      translatedTools = split.translatedTools;
      translated = translateAnthropicProviderOptions(split.providerOptions);
      break;
    }
    case LLMAdapter.Bedrock:
      namespace = "bedrock";
      translated = translateBedrockProviderOptions(modelParams.providerOptions);
      break;
    case LLMAdapter.GoogleAIStudio:
      namespace = "google";
      translated = translateGoogleProviderOptions({
        providerOptions: modelParams.providerOptions,
        model: modelParams.model,
      });
      break;
    case LLMAdapter.VertexAI: {
      const isClaude = isClaudeModel(modelParams.model);
      namespace = isClaude ? "anthropic" : "google";
      translated = isClaude
        ? translateAnthropicProviderOptions(modelParams.providerOptions, {
            dropModelOverride: true,
          })
        : translateGoogleProviderOptions({
            providerOptions: modelParams.providerOptions,
            model: modelParams.model,
            maxReasoningTokens: modelParams.maxReasoningTokens,
          });
      break;
    }
    case LLMAdapter.TypeSafe:
      throw new LLMValidationError({
        code: "invalid-request",
        message:
          "TypeSafe decision models cannot generate text; use a decision-model evaluator",
      });
    default: {
      const _exhaustiveCheck: never = modelParams.adapter;
      throw new LLMValidationError({
        code: "invalid-request",
        message: `Unsupported LLM adapter: ${_exhaustiveCheck}`,
      });
    }
  }

  if (!translated.ok) {
    throw new LLMValidationError({
      code: "invalid-request",
      message: `Unsupported ${modelParams.adapter} provider options: ${translated.unknownKeys.join(", ")}`,
    });
  }

  if (translatedTools && !translatedTools.ok) {
    throw new LLMValidationError({
      code: "invalid-request",
      message: `Unsupported ${modelParams.adapter} tools in provider options: ${translatedTools.reason}`,
    });
  }

  return {
    providerOptions: translated.value
      ? ({ [namespace]: translated.value } as ProviderOptions)
      : undefined,
    tools: translatedTools?.tools,
  };
}

type SplitProviderTools = {
  providerOptions: ModelParams["providerOptions"];
  translatedTools?: TranslatedProviderTools;
};

/**
 * Separates provider-executed tools from persisted OpenAI provider options.
 * OpenAI-compatible chat endpoints keep `tools` in the options, where it
 * reaches the wire like any other unknown key.
 */
function splitOpenAIProviderTools(
  providerOptions: ModelParams["providerOptions"],
  target: { useResponsesApi: boolean; useOpenAICompatibleChat: boolean },
): SplitProviderTools {
  const { tools, ...optionsWithoutTools } = providerOptions ?? {};
  if (tools === undefined || target.useOpenAICompatibleChat) {
    return { providerOptions };
  }

  const translatedTools = translateOpenAIProviderTools(tools);
  // The Chat Completions provider drops provider-executed tools.
  if (translatedTools.ok && translatedTools.tools && !target.useResponsesApi) {
    throw new LLMValidationError({
      code: "invalid-request",
      message:
        'OpenAI tools in provider options require the Responses API; enable "Use Responses API" on the LLM connection',
    });
  }

  return { providerOptions: optionsWithoutTools, translatedTools };
}

/** Separates provider-executed tools from persisted Anthropic provider options. */
function splitAnthropicProviderTools(
  providerOptions: ModelParams["providerOptions"],
): SplitProviderTools {
  const { tools, ...optionsWithoutTools } = providerOptions ?? {};
  return {
    providerOptions: optionsWithoutTools,
    translatedTools:
      tools === undefined ? undefined : translateAnthropicProviderTools(tools),
  };
}

function isOpenAIDefaultNonReasoningModel(model: string): boolean {
  return /^gpt-5\.4-(mini|nano)(-\d{4}-\d{2}-\d{2})?$/i.test(
    model.replace(/^openai\//i, ""),
  );
}

export { mapChatMessagesToModelMessages };
