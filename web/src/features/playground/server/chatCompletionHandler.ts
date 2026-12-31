import { NextResponse, type NextRequest } from "next/server";

import {
  BadGatewayError,
  BaseError,
  ForbiddenError,
  InvalidRequestError,
} from "@langfuse/shared";

import { authorizeRequestOrThrow } from "./authorizeRequest";
import { validateChatCompletionBody } from "./validateChatCompletionBody";

import { env } from "@/src/env.mjs";
import {
  createLLMOutput,
  createLLMToolSet,
  generateLLMText,
  getClientInitiatedNonStreamingLlmTimeoutMs,
  getLLMErrorInfo,
  logger,
  contextWithLangfuseProps,
  mapLegacyLLMCompletionParams,
  resolveLlmApiKey,
  streamLLMText,
} from "@langfuse/shared/src/server";
import * as opentelemetry from "@opentelemetry/api";

export default async function chatCompletionHandler(req: NextRequest) {
  let recommendStreamingOnTimeout = false;
  try {
    const body = validateChatCompletionBody(await req.json());
    recommendStreamingOnTimeout =
      !body.structuredOutputSchema &&
      !(body.tools && body.tools.length > 0) &&
      !body.messages.some((msg) => msg.type === "tool-result");
    const { userId } = await authorizeRequestOrThrow(body.projectId, req);

    const blockedUsers = env.LANGFUSE_BLOCKED_USERIDS_CHATCOMPLETION;
    if (blockedUsers.has(userId)) {
      const reason = blockedUsers.get(userId);
      logger.warn("Blocked chat completion access", { userId, reason });
      throw new ForbiddenError("Access denied");
    }

    const baggageCtx = contextWithLangfuseProps({
      userId: userId,
      projectId: body.projectId,
    });

    return await opentelemetry.context.with(baggageCtx, async () => {
      const {
        messages,
        modelParams,
        tools,
        structuredOutputSchema,
        streaming,
      } = body;

      const llmApiKey = await resolveLlmApiKey({
        projectId: body.projectId,
        provider: modelParams.provider,
      });

      if (!llmApiKey)
        throw new InvalidRequestError(
          `No ${modelParams.provider} API key found in project. Please add one in the project settings.`,
        );

      // If messages contain tool results, we include tools in the request
      const hasToolResults = messages.some((msg) => msg.type === "tool-result");
      // Fix empty tool_call_id values by mapping to langgraph IDs
      const fixedMessages =
        (tools && tools.length > 0) || hasToolResults
          ? messages.map((msg) => {
              if (
                msg.type === "tool-result" &&
                (!msg.toolCallId || msg.toolCallId === "")
              ) {
                const assistantMessages = messages
                  .filter(
                    (m) => m.type === "assistant-tool-call" && m.toolCalls,
                  )
                  .reverse();

                // Find the first matching tool call by name
                // Note: using 'as any' because we filtered for assistant-tool-call messages above
                for (const prevMsg of assistantMessages) {
                  const matchingToolCall = (prevMsg as any).toolCalls.find(
                    (tc: any) => tc.name === (msg as any)._originalRole,
                  );
                  if (matchingToolCall && matchingToolCall.id) {
                    return {
                      ...msg,
                      toolCallId: matchingToolCall.id,
                    };
                  }
                }
              }

              return msg;
            })
          : messages;

      const completionParams = mapLegacyLLMCompletionParams({
        connection: llmApiKey,
        messages: fixedMessages,
        modelParams,
      });
      const nonStreamingCompletionParams = {
        ...completionParams,
        timeout: getClientInitiatedNonStreamingLlmTimeoutMs(),
      };

      const hasTools = Boolean(tools && tools.length > 0);

      if (structuredOutputSchema && !hasTools) {
        const result = await generateLLMText({
          ...nonStreamingCompletionParams,
          output: createLLMOutput(structuredOutputSchema),
        });
        return NextResponse.json(result.output);
      }

      if (hasTools || hasToolResults) {
        const result = await generateLLMText({
          ...nonStreamingCompletionParams,
          tools: {
            ...completionParams.tools,
            ...createLLMToolSet(tools ?? []),
          },
          output: structuredOutputSchema
            ? createLLMOutput(structuredOutputSchema)
            : undefined,
        });
        // Provider-executed calls (e.g. web search) are already resolved and
        // need no tool result from the user.
        const pendingToolCalls = result.toolCalls.filter(
          (toolCall) => !toolCall.providerExecuted,
        );
        // The schema only applies to the final answer. While tool calls are
        // pending there is no output yet and reading `result.output` throws.
        const isStructuredAnswer =
          structuredOutputSchema && pendingToolCalls.length === 0;

        return NextResponse.json({
          content: isStructuredAnswer
            ? JSON.stringify(result.output, null, 2)
            : result.text,
          tool_calls: pendingToolCalls.map((toolCall) => ({
            name: toolCall.toolName,
            id: toolCall.toolCallId,
            args:
              typeof toolCall.input === "object" &&
              toolCall.input !== null &&
              !Array.isArray(toolCall.input)
                ? toolCall.input
                : {},
          })),
          ...(result.finalStep.reasoningText
            ? { reasoning: result.finalStep.reasoningText }
            : {}),
        });
      }

      if (streaming) {
        // The handler waits for the first text before it answers, so a
        // client disconnect has to abort the provider call itself.
        const completion = await streamLLMText({
          ...completionParams,
          abortSignal: req.signal,
        });
        // `textStream` drops error parts, so read the full part stream.
        const textStream = await toPlaygroundTextStream(completion.stream);
        return new Response(textStream.pipeThrough(new TextEncoderStream()), {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
          },
        });
      }
      const completion = await generateLLMText(nonStreamingCompletionParams);
      return NextResponse.json({
        content: completion.text,
        ...(completion.finalStep.reasoningText
          ? { reasoning: completion.finalStep.reasoningText }
          : {}),
      });
    });
  } catch (err) {
    logger.error("Failed to handle chat completion", err);

    if (err instanceof BaseError) {
      return NextResponse.json(
        {
          error: err.name,
          message: err.message,
        },
        { status: err.httpCode },
      );
    }

    if (err instanceof Error) {
      const llmError = getLLMErrorInfo(err);
      // Timeouts are gateway timeouts. Aborts and semantic AI SDK failures
      // (e.g. no structured output) have no provider HTTP status; treat
      // those as operational 400s, not internal 500s — the playground
      // already toasts the body.
      let statusCode = llmError?.statusCode ?? 500;
      if (llmError?.statusCode === undefined) {
        if (llmError?.kind === "timeout") {
          statusCode = 504;
        } else if (llmError?.kind === "ai-sdk" || llmError?.kind === "abort") {
          statusCode = 400;
        }
      }

      const timeoutSeconds =
        getClientInitiatedNonStreamingLlmTimeoutMs() / 1000;
      let errorMessage = llmError?.message ?? "An internal error occurred";
      if (llmError?.kind === "timeout") {
        errorMessage = `The model did not respond within ${timeoutSeconds} seconds.`;
        if (recommendStreamingOnTimeout) {
          errorMessage += " Try enabling streaming or shortening the prompt.";
        }
      }

      return NextResponse.json(
        {
          message: errorMessage,
          error: llmError ? err.name || "Error" : "InternalServerError",
        },
        { status: statusCode },
      );
    }

    throw err;
  }
}

type StreamPart = { type: string; text?: string; error?: unknown };

// `ai` marks `StreamProviderError` with this symbol. That class wraps an
// in-stream provider payload; the HTTP response already succeeded, so it has
// no status of its own. `APICallError` is a different class and keeps its
// status.
const STREAM_PROVIDER_ERROR_MARKER = Symbol.for(
  "vercel.ai.error.AI_StreamProviderError",
);

function isStreamProviderError(error: object): boolean {
  return STREAM_PROVIDER_ERROR_MARKER in error;
}

function streamErrorMessage(error: unknown): string {
  if (typeof error === "string" && error.trim().length > 0) return error.trim();
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.trim().length > 0
  ) {
    return error.message.trim();
  }
  return "The model provider returned an error.";
}

// `APICallError` and other AI SDK errors keep their own status handling.
// `StreamProviderError` and raw provider payloads become a 502.
function toStreamError(error: unknown): Error {
  if (error instanceof Error && !isStreamProviderError(error)) return error;
  return new BadGatewayError(streamErrorMessage(error));
}

/**
 * Converts the AI SDK part stream into the playground's plain-text stream.
 * A provider error before the first text delta is thrown, so the handler
 * answers with the provider's status (502 when it has none) and message. A provider error after
 * text was sent fails the response body, so the client sees an error
 * instead of a silently truncated answer.
 */
async function toPlaygroundTextStream(
  parts: ReadableStream<StreamPart>,
): Promise<ReadableStream<string>> {
  const reader = parts.getReader();

  let first = await reader.read();
  while (!first.done && first.value.type !== "text-delta") {
    if (first.value.type === "error") {
      releaseReader(reader);
      throw toStreamError(first.value.error);
    }
    first = await reader.read();
  }
  const firstText = first.done ? undefined : (first.value.text ?? "");

  return new ReadableStream<string>({
    start(controller) {
      if (firstText === undefined) controller.close();
      else controller.enqueue(firstText);
    },
    // Skip non-text parts (step markers, reasoning) inside one pull, so a
    // read always ends with text, the end of the stream, or an error.
    async pull(controller) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value.type === "error") {
          controller.error(toStreamError(value.error));
          releaseReader(reader);
          return;
        }
        if (value.type === "text-delta") {
          controller.enqueue(value.text ?? "");
          return;
        }
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

// The error is already reported, so cancelling the source is cleanup only and
// the response does not wait for it to settle.
function releaseReader(reader: ReadableStreamDefaultReader<unknown>) {
  reader.cancel().catch(() => {});
}
