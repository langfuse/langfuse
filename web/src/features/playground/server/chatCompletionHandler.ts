import { NextResponse, type NextRequest } from "next/server";

import {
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
        const completion = await streamLLMText(completionParams);
        return new Response(
          completion.textStream.pipeThrough(new TextEncoderStream()),
          {
            status: 200,
            headers: {
              "Content-Type": "text/plain; charset=utf-8",
            },
          },
        );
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
