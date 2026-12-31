import { Sha256 } from "@aws-crypto/sha256-js";
import { SignatureV4 } from "@smithy/signature-v4";
import {
  APICallError,
  NoObjectGeneratedError,
  Output,
  TypeValidationError,
  type LanguageModelUsage,
  type StepResult,
  type ToolSet,
} from "ai";
import { z } from "zod";
import { decrypt } from "../../encryption";
import { BedrockConfigSchema } from "../../interfaces/customLLMProviderConfigSchemas";
import {
  assertValidBedrockRegion,
  canUseBedrockDefaultCredentials,
  resolveBedrockProviderAuth,
} from "../llm/ai-sdk/providers/bedrock";
import { isOpenRouterEndpoint } from "../llm/ai-sdk/openRouterProvenance";
import { isPlainObject } from "../llm/ai-sdk/providers/utils";
import { generateLLMText } from "../llm/llmText";
import {
  LangfuseInternalTraceEnvironment,
  LLMAdapter,
  type TraceSinkParams,
} from "../llm/types";
import { logger } from "../logger";
import { parseOutboundUrl } from "../outbound-url/validation";
import { writeInternalTraceViaOtelIngestion } from "../otel/internalTraceOtelWriter";
import { env } from "../../env";
import type { TopicsModel } from "./model-config";

/** Output floors when Topics cannot turn reasoning off. Older OpenAI models such as gpt-4-turbo cap output at 4,096. */
export const TOPICS_OPENAI_REASONING_OUTPUT_TOKENS = 4_096;
/** Reasoning models, such as o3 or Mistral's GLM, reason past 4,096 tokens. */
export const TOPICS_REASONING_OUTPUT_TOKENS = 8_192;

// Error identity and lifetime are preserved, including for frozen SDK errors.
const responseMetadataByError = new WeakMap<
  object,
  TopicTextResponseMetadata
>();

const RAW_FINISH_REASONS = new Set([
  "stop",
  "length",
  "content_filter",
  "tool_calls",
  "function_call",
  "end_turn",
  "max_tokens",
  "stop_sequence",
  "tool_use",
  "refusal",
  "guardrail_intervened",
  "content_filtered",
  "model_context_window_exceeded",
  "malformed_model_output",
  "pause_turn",
  "STOP",
  "MAX_TOKENS",
  "SAFETY",
  "RECITATION",
  "OTHER",
]);

/**
 * Structured Topics text through the project's LLM connection. GPT-5.6+ models
 * on Bedrock reuse a shared prompt prefix only with explicit cache breakpoints,
 * which Converse does not accept for them, so cached prompts on those models
 * use InvokeModel at the same regional endpoint and model ID.
 */
export async function generateTopicText<T>(
  requested: TopicTextParams<T>,
): Promise<TopicTextResult & TopicTextUsageDetails> {
  // Reasoning we cannot turn off spends output tokens before the JSON starts.
  const params =
    topicReasoning(requested.model) === undefined ||
    requested.model.modelParams?.reasoning_effort === "low"
      ? {
          ...requested,
          maxOutputTokens: Math.max(
            requested.maxOutputTokens,
            hasLegacyOpenAIOutputCap(requested.model)
              ? TOPICS_OPENAI_REASONING_OUTPUT_TOKENS
              : TOPICS_REASONING_OUTPUT_TOKENS,
          ),
        }
      : requested;
  const startTimeISO = new Date().toISOString();
  let result: TopicTextResult | undefined;
  let responseMetadata: TopicTextResponseMetadata | undefined;
  let failure: unknown;
  const recordResponse = (
    response: TopicTextResult,
    metadata?: TopicTextResponseMetadata,
  ) => {
    result = response;
    responseMetadata = metadata;
  };
  try {
    result =
      isBedrockGPT(params.model) && params.system.some((part) => part.cache)
        ? await invokeWithCache(params, recordResponse)
        : await generateWithConnection(params, recordResponse);
    return { ...result, ...textUsageDetails(result) };
  } catch (error) {
    failure = error;
    // Responses refusal blocks can fail SDK validation before onEnd runs.
    if (
      APICallError.isInstance(error) &&
      error.statusCode === 200 &&
      TypeValidationError.isInstance(error.cause) &&
      hasOpenAIRefusal(error.cause.value)
    ) {
      responseMetadata = {
        "langfuse.topics.response.finish_reason": "content-filter",
      };
    }
    if (responseMetadata && error !== null && typeof error === "object") {
      responseMetadataByError.set(error, responseMetadata);
    }
    if (!result && NoObjectGeneratedError.isInstance(error)) {
      result = { output: error.text, usage: topicUsage(error.usage) };
    }
    if (result && params.onFailedResponseUsage)
      await params.onFailedResponseUsage(textUsageDetails(result));
    throw error;
  } finally {
    await writeTopicTrace(params, startTimeISO, result, failure);
  }
}

function textUsageDetails(result: TopicTextResult): TopicTextUsageDetails {
  return {
    usageDetails: topicTraceUsage(result.usage) ?? {},
    providedCostDetails: result.providedCostDetails ?? {},
  };
}

/** Bounded response diagnostics for the existing Topics failure log; no content. */
export function getTopicTextResponseMetadata(error: unknown) {
  return error !== null && typeof error === "object"
    ? responseMetadataByError.get(error)
    : undefined;
}

async function writeTopicTrace<T>(
  params: TopicTextParams<T>,
  startTimeISO: string,
  result: TopicTextResult | undefined,
  failure: unknown,
) {
  const { trace } = params;
  if (!trace) return;
  try {
    /** Validation marks the trace; the caller validates after accounting for usage. */
    const validation = params.schema.safeParse(result?.output);
    await writeInternalTraceViaOtelIngestion({
      rootSpanId: trace.traceId,
      eventInputs: [
        {
          projectId: trace.targetProjectId,
          traceId: trace.traceId,
          spanId: trace.traceId,
          name: trace.traceName,
          traceName: trace.traceName,
          type: "GENERATION",
          environment: trace.environment,
          startTimeISO,
          endTimeISO: new Date().toISOString(),
          modelName: params.model.model,
          modelParameters: { maxOutputTokens: params.maxOutputTokens },
          input: JSON.stringify(topicMessages(params)),
          output: JSON.stringify(result?.output),
          providedUsageDetails: topicTraceUsage(result?.usage),
          providedCostDetails: result?.providedCostDetails,
          metadata: trace.metadata ?? {},
          userId: trace.userId,
          sessionId: trace.sessionId,
          ...topicTraceError(failure ?? validation.error),
        },
      ],
    });
  } catch {
    logger.error("Failed to publish Topics model trace", {
      traceId: trace.traceId,
    });
  }
}

function topicTraceUsage(usage: TopicTextResult["usage"] | undefined) {
  if (!usage) return undefined;
  const details: Record<string, number | undefined> = {
    input: undefined,
    output:
      usage.outputTokens === undefined
        ? undefined
        : Math.max(0, usage.outputTokens - (usage.reasoningTokens ?? 0)),
    total: usage.totalTokens,
    input_cached_tokens: usage.cacheReadTokens,
    input_cache_creation: usage.cacheWriteTokens,
    output_reasoning_tokens: usage.reasoningTokens,
  };
  /** Standard input excludes cached tokens, which have their own prices. */
  if (usage.inputTokens !== undefined) {
    details.input = Math.max(
      0,
      usage.inputTokens -
        (usage.cacheReadTokens ?? 0) -
        (usage.cacheWriteTokens ?? 0),
    );
  }
  return Object.fromEntries(
    Object.entries(details).filter(
      (entry): entry is [string, number] => entry[1] !== undefined,
    ),
  );
}

function topicTraceError(failure: unknown) {
  if (failure === undefined) return {};
  return {
    level: "ERROR" as const,
    statusMessage: failure instanceof Error ? failure.message : String(failure),
  };
}

/** The provider-bound messages of a Topics request; also used to measure its egress. */
export function topicMessages(params: {
  system: TopicPromptPart[];
  input: string;
}) {
  return [
    {
      role: "system" as const,
      content: params.system.map((part) => part.text).join("\n\n"),
    },
    { role: "user" as const, content: params.input },
  ];
}

function topicUsage(
  usage: LanguageModelUsage | undefined,
  responseBody?: unknown,
): TopicTextResult["usage"] {
  const raw = responseUsage(responseBody);
  const details = isPlainObject(raw.prompt_tokens_details)
    ? raw.prompt_tokens_details
    : {};
  return {
    inputTokens: usage?.inputTokens,
    outputTokens: usage?.outputTokens,
    totalTokens: usage?.totalTokens,
    cacheReadTokens: usage?.inputTokenDetails?.cacheReadTokens,
    // Compatible adapters can retain cache writes only in the raw response.
    cacheWriteTokens:
      usage?.inputTokenDetails?.cacheWriteTokens ??
      nonNegativeNumber(details.cache_write_tokens),
    reasoningTokens: usage?.outputTokenDetails?.reasoningTokens || undefined,
  };
}

function responseUsage(body: unknown): Record<string, unknown> {
  return isPlainObject(body) && isPlainObject(body.usage) ? body.usage : {};
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function openRouterCost(body: unknown): number | undefined {
  const usage = responseUsage(body);
  const cost = nonNegativeNumber(usage.cost);
  if (cost === undefined || usage.is_byok !== true) return cost;
  const upstreamCost = isPlainObject(usage.cost_details)
    ? nonNegativeNumber(usage.cost_details.upstream_inference_cost)
    : undefined;
  // BYOK bills the provider separately; an incomplete total uses catalog pricing.
  return upstreamCost === undefined
    ? undefined
    : nonNegativeNumber(cost + upstreamCost);
}

async function generateWithConnection<T>(
  params: TopicTextParams<T>,
  recordResponse: (
    result: TopicTextResult,
    metadata: TopicTextResponseMetadata,
  ) => void,
): Promise<TopicTextResult> {
  const isOpenRouter =
    params.model.adapter === LLMAdapter.OpenAI &&
    isOpenRouterEndpoint(params.model.connection.baseURL);
  const suppliedCosts = (body: unknown): Record<string, number> => {
    const total = isOpenRouter ? openRouterCost(body) : undefined;
    return total === undefined ? {} : { total };
  };
  const result = await generateLLMText({
    model: { adapter: params.model.adapter, id: params.model.model },
    connection: params.model.connection,
    internalEnvironment: LangfuseInternalTraceEnvironment.Topics,
    // Custom base URLs (gateways, proxies) also need max_completion_tokens for
    // OpenAI reasoning models; the compatible adapter only sends max_tokens, but
    // parses the content-chunk arrays other reasoning models (e.g. Mistral) return.
    openAIChatProvider: isOpenAIModel(params.model) ? "native" : undefined,
    // The static system prompt comes first so providers with automatic prefix
    // caching can reuse it across traces.
    messages: topicMessages(params),
    output: Output.object({ schema: params.schema }),
    maxOutputTokens: params.maxOutputTokens,
    reasoning: topicReasoning(params.model),
    // Bedrock ignores portable reasoning for OpenAI models; their default effort
    // is not none.
    ...(isBedrockGPT(params.model)
      ? {
          providerOptions: {
            bedrock: {
              additionalModelRequestFields: { reasoning: { effort: "none" } },
            },
          },
        }
      : {}),
    // @ai-sdk/openai detects reasoning models by ID prefix, which gateway slugs hide.
    ...(isOpenAIReasoningModel(params.model)
      ? { providerOptions: { openai: { forceReasoning: true } } }
      : {}),
    // It drops a stored effort on the Responses API otherwise; the compatible
    // Chat Completions adapter would forward these options into the request body.
    ...(params.model.connection.config?.useResponsesApi === true &&
    params.model.modelParams?.reasoning_effort
      ? {
          providerOptions: {
            openai: { forceReasoning: true, systemMessageMode: "system" },
          },
        }
      : {}),
    // The AI SDK retries 429 and 5xx responses with exponential backoff.
    maxRetries: params.maxRetries ?? env.LANGFUSE_TOPICS_LLM_MAX_RETRIES,
    timeout: params.timeoutMs ?? env.LANGFUSE_TOPICS_LLM_TIMEOUT_MS,
    // Retain wire refusal markers in memory; diagnostics only expose their classification.
    include: { responseBody: true },
    // onEnd runs before structured-output parsing and the output getter can throw.
    onEnd: ({ finalStep }) => {
      const text = finalStep.text;
      recordResponse(
        {
          output: text,
          usage: topicUsage(finalStep.usage, finalStep.response.body),
          providedCostDetails: suppliedCosts(finalStep.response.body),
        },
        responseAttributes(finalStep, text.length, params.maxOutputTokens),
      );
    },
  });
  const body = result.finalStep.response.body;
  const usage = topicUsage(result.usage, body);
  return {
    output: result.output,
    usage,
    providedCostDetails: suppliedCosts(body),
    reasoned:
      Boolean(usage.reasoningTokens) ||
      result.finalStep.content.some(
        (part) => part.type === "reasoning" && part.text.length > 0,
      ),
  };
}

function responseAttributes(
  step: StepResult<ToolSet>,
  textCharacters: number,
  maxOutputTokens: number,
): TopicTextResponseMetadata {
  return {
    "langfuse.topics.response.finish_reason": hasOpenAIRefusal(
      step.response.body,
    )
      ? "content-filter"
      : step.finishReason,
    "langfuse.topics.response.raw_finish_reason": RAW_FINISH_REASONS.has(
      step.rawFinishReason ?? "",
    )
      ? step.rawFinishReason!
      : "other",
    "langfuse.topics.response.text_characters": textCharacters,
    "langfuse.topics.response.text_part_count": step.content.filter(
      (part) => part.type === "text",
    ).length,
    "langfuse.topics.response.reasoning_part_count": step.content.filter(
      (part) => part.type === "reasoning",
    ).length,
    "langfuse.topics.response.max_output_tokens": maxOutputTokens,
    ...(step.usage.outputTokens !== undefined && {
      "langfuse.topics.response.output_tokens": step.usage.outputTokens,
    }),
    ...(step.usage.outputTokenDetails?.reasoningTokens !== undefined && {
      "langfuse.topics.response.reasoning_tokens":
        step.usage.outputTokenDetails.reasoningTokens,
    }),
  };
}

function invokeFinishReason(json: {
  choices?: { finish_reason?: string }[];
}): string {
  if (hasOpenAIRefusal(json)) return "content-filter";
  const reason = json.choices?.[0]?.finish_reason ?? "";
  return RAW_FINISH_REASONS.has(reason) ? reason : "other";
}

/** Inspect wire markers only; generated text and exception messages are not signals. */
function hasOpenAIRefusal(body: unknown): boolean {
  if (!isPlainObject(body)) return false;
  const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const message = isPlainObject(choice) ? choice.message : undefined;
  if (
    isPlainObject(message) &&
    typeof message.refusal === "string" &&
    message.refusal.length > 0
  )
    return true;
  return (
    Array.isArray(body.output) &&
    body.output.some(
      (item: unknown) =>
        isPlainObject(item) &&
        item.type === "message" &&
        item.role === "assistant" &&
        Array.isArray(item.content) &&
        item.content.some(
          (part: unknown) => isPlainObject(part) && part.type === "refusal",
        ),
    )
  );
}

function topicReasoning(
  model: TopicsModel,
): "none" | "minimal" | "low" | undefined {
  if (model.modelParams?.reasoning_effort)
    return model.modelParams.reasoning_effort;
  if (isFirstPartyOpenAI(model)) return openAIReasoning(model.model);
  const effort =
    model.adapter === LLMAdapter.OpenAI
      ? openAIReasoning(providerModelId(model))
      : undefined;
  if (effort) return effort;
  /** Compatible endpoints choose their own supported reasoning settings. */
  if (
    model.adapter === LLMAdapter.OpenAI &&
    (model.connection.config?.useResponsesApi !== true || !isOpenAIModel(model))
  )
    return undefined;
  return "none";
}

/** Custom models Topics has no reasoning setting for; the setup check finds and stores one. */
export function needsReasoningCheck(model: TopicsModel): boolean {
  return (
    model.modelParams === undefined &&
    !isOpenAIModel(model) &&
    topicReasoning(model) === undefined
  );
}

/** Topics owns its OpenAI request options; saved evaluator options keep their routing. */
function isFirstPartyOpenAI(model: TopicsModel): boolean {
  if (model.adapter !== LLMAdapter.OpenAI) return false;
  if (!model.connection.baseURL) return true;
  try {
    const hostname = parseOutboundUrl(
      model.connection.baseURL.replace("{model}", model.model),
    ).hostname.replace(/\.$/, "");
    return (
      hostname === "api.openai.com" || hostname.endsWith(".api.openai.com")
    );
  } catch {
    return false;
  }
}

/** AI gateway model IDs are `<connection>:<provider model>`. */
function providerModelId(model: TopicsModel): string {
  return model.model.slice(model.model.indexOf(":") + 1);
}

function hasLegacyOpenAIOutputCap(model: TopicsModel): boolean {
  return (
    isOpenAIModel(model) &&
    /^(?:openai\/)?(?:gpt-[34]|chatgpt-)/.test(providerModelId(model))
  );
}

function isOpenAIModel(model: TopicsModel): boolean {
  if (model.adapter !== LLMAdapter.OpenAI) return false;
  return (
    isFirstPartyOpenAI(model) ||
    /^(?:openai\/)?(?:gpt-|chatgpt-|o\d+(?:-|$))/.test(providerModelId(model))
  );
}

function isOpenAIReasoningModel(model: TopicsModel): boolean {
  if (model.adapter !== LLMAdapter.OpenAI) return false;
  const id = providerModelId(model);
  return openAIReasoning(id) !== undefined || /^o\d+(?:-|$)/.test(id);
}

/** Selects low-latency reasoning only for known models; others use their defaults. */
function openAIReasoning(
  model: string,
): "none" | "minimal" | "low" | undefined {
  const id = model.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  if (/^gpt-5(?:-(?:mini|nano))?$/.test(id)) return "minimal";
  if (
    /^gpt-5\.[1-6](?:-(?:mini|nano|luna|sol|terra))?$/.test(id) ||
    id === "gpt-6-luna" ||
    id === "gpt-6-sol"
  )
    return "none";
  // The API accepts none, but @ai-sdk/openai drops it for other GPT-6 models.
  if (/^gpt-6(?:\.\d+)?(?:-[a-z]+)?$/.test(id)) return "low";
  return undefined;
}

function isBedrockGPT(model: TopicsModel): boolean {
  if (model.adapter !== LLMAdapter.Bedrock) return false;
  /** Opaque application inference profiles cannot identify the underlying model. */
  const version = /(?:^|[/.])openai\.gpt-(\d+)(?:\.(\d+))?(?:[-:]|$)/.exec(
    model.model,
  );
  return Boolean(
    version &&
    (Number(version[1]) > 5 ||
      (Number(version[1]) === 5 && Number(version[2] ?? 0) >= 6)),
  );
}

function signingCredentials(
  auth: ReturnType<typeof resolveBedrockProviderAuth>,
) {
  const { credentialProvider } = auth;
  if (credentialProvider)
    return async () => {
      const resolved = await credentialProvider();
      return {
        accessKeyId: resolved.accessKeyId,
        secretAccessKey: resolved.secretAccessKey,
        sessionToken: resolved.sessionToken,
      };
    };
  if (auth.accessKeyId && auth.secretAccessKey)
    return {
      accessKeyId: auth.accessKeyId,
      secretAccessKey: auth.secretAccessKey,
    };
  return undefined;
}

/** SigV4 or bearer-token auth from the connection's stored Bedrock credential. */
async function bedrockRequestHeaders(
  model: TopicsModel,
  url: URL,
  region: string,
  body: string,
): Promise<Record<string, string>> {
  const headers = {
    host: url.hostname,
    "content-type": "application/json",
    accept: "application/json",
  };
  const auth = resolveBedrockProviderAuth({
    secretKey: decrypt(model.connection.secretKey),
    allowDefaultCredentials: canUseBedrockDefaultCredentials(
      model.connection.projectId,
    ),
    projectId: model.connection.projectId,
    externalId: model.connection.externalId,
  });
  if (auth.apiKey)
    return { ...headers, authorization: `Bearer ${auth.apiKey}` };
  const credentials = signingCredentials(auth);
  if (!credentials)
    throw new Error(
      "Invalid Bedrock credentials. Expected AWS access key JSON or a Bedrock API key.",
    );
  // AWS's own SigV4 signer, as used by the AWS SDK.
  const signed = await new SignatureV4({
    credentials,
    region,
    service: "bedrock",
    sha256: Sha256,
  }).sign({
    method: "POST",
    protocol: url.protocol,
    hostname: url.hostname,
    path: url.pathname,
    headers,
    body,
  });
  return signed.headers;
}

async function invokeWithCache(
  params: TopicTextParams<unknown>,
  recordResponse: (
    result: TopicTextResult,
    metadata?: TopicTextResponseMetadata,
  ) => void,
): Promise<TopicTextResult> {
  const { region } = BedrockConfigSchema.parse(params.model.connection.config);
  assertValidBedrockRegion(region);
  const { $schema: _, ...schema } = z.toJSONSchema(params.schema);
  const url = new URL(
    `https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(params.model.model)}/invoke`,
  );
  const body = JSON.stringify({
    messages: [
      {
        role: "system",
        content: params.system.map((part) => ({
          type: "text",
          text: part.text,
          ...(part.cache
            ? { prompt_cache_breakpoint: { mode: "explicit" } }
            : {}),
        })),
      },
      { role: "user", content: [{ type: "text", text: params.input }] },
    ],
    prompt_cache_options: { mode: "explicit", ttl: "30m" },
    reasoning_effort: "none",
    max_completion_tokens: params.maxOutputTokens,
    response_format: {
      type: "json_schema",
      json_schema: { name: "topics", schema, strict: true },
    },
  });
  // A single attempt; the host is derived from the validated region.
  const response = await fetch(url, {
    method: "POST",
    headers: await bedrockRequestHeaders(params.model, url, region, body),
    body,
    signal: AbortSignal.timeout(
      params.timeoutMs ?? env.LANGFUSE_TOPICS_LLM_TIMEOUT_MS,
    ),
  });
  // The status lets the Topics error classification tell throttling from auth or input errors.
  if (!response.ok)
    throw Object.assign(
      new Error(
        `Bedrock InvokeModel failed with ${response.status}: ${(await response.text()).slice(0, 500)}`,
      ),
      { status: response.status },
    );
  const json = (await response.json()) as {
    choices?: {
      finish_reason?: string;
      message?: { content?: string | null; refusal?: string | null };
    }[];
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      prompt_tokens_details?: {
        cached_tokens?: number;
        cache_write_tokens?: number;
      };
      completion_tokens_details?: { reasoning_tokens?: number };
    };
  };
  const message = json.choices?.[0]?.message;
  const result: TopicTextResult = {
    output: message?.content ?? message?.refusal,
    usage: {
      inputTokens: json.usage?.prompt_tokens,
      outputTokens: json.usage?.completion_tokens,
      totalTokens: json.usage?.total_tokens,
      cacheReadTokens: json.usage?.prompt_tokens_details?.cached_tokens,
      cacheWriteTokens: json.usage?.prompt_tokens_details?.cache_write_tokens,
      reasoningTokens:
        json.usage?.completion_tokens_details?.reasoning_tokens || undefined,
    },
  };
  // Retain paid usage and the original response if parsing or validation fails.
  recordResponse(result, {
    "langfuse.topics.response.finish_reason": invokeFinishReason(json),
    "langfuse.topics.response.text_characters": message?.content?.length ?? 0,
    "langfuse.topics.response.max_output_tokens": params.maxOutputTokens,
    ...(result.usage.outputTokens !== undefined && {
      "langfuse.topics.response.output_tokens": result.usage.outputTokens,
    }),
    ...(result.usage.reasoningTokens !== undefined && {
      "langfuse.topics.response.reasoning_tokens": result.usage.reasoningTokens,
    }),
  });

  if (!message?.content || json.choices?.[0]?.finish_reason === "length")
    throw Object.assign(
      new Error(
        message?.refusal
          ? `The model refused: ${message.refusal}`
          : "The model returned no complete output.",
      ),
      { name: "AI_NoOutputGeneratedError" },
    );
  // A model can append text after a valid object; the caller treats that as unusable output.
  return { ...result, output: JSON.parse(message.content) as unknown };
}

/** A system prompt segment; `cache` ends a reusable prefix with a cache breakpoint. */
export type TopicPromptPart = { text: string; cache?: boolean };

type TopicTextResponseMetadata = Record<string, string | number>;

export type TopicTextUsageDetails = {
  usageDetails: Record<string, number>;
  providedCostDetails: Record<string, number>;
};

type TopicTextResult = {
  output: unknown;
  providedCostDetails?: Record<string, number>;
  usage: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
  };
  /** Whether the response showed reasoning tokens or reasoning text. */
  reasoned?: boolean;
};

type TopicTextParams<T> = {
  model: TopicsModel;
  system: TopicPromptPart[];
  input: string;
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  timeoutMs?: number;
  /** AI SDK retries of 429 and 5xx responses; callers with their own backoff pass 0. */
  maxRetries?: number;
  trace?: TraceSinkParams;
  /** A provider may report usage before its response fails structured-output validation. */
  onFailedResponseUsage?: (usage: TopicTextUsageDetails) => Promise<void>;
};
