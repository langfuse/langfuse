/* oxlint-disable no-lonely-if -- baseline before rule enablement */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useRef,
} from "react";

import { v4 as uuidv4 } from "uuid";

import { createEmptyMessage } from "@/src/components/ChatMessages/utils/createEmptyMessage";
import { useModelParams } from "@/src/features/playground/page/hooks/useModelParams";
import usePlaygroundCache from "@/src/features/playground/page/hooks/usePlaygroundCache";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import {
  ChatMessageRole,
  extractVariables,
  type ChatMessageWithId,
  type ChatMessageWithIdNoPlaceholders,
  type PromptVariable,
  ToolCallResponseSchema,
  type UIModelParams,
  type ToolCallResponse,
  type LLMToolCall,
  ChatMessageType,
  type ChatMessage,
  compileChatMessagesWithIds,
  type MessagePlaceholderValues,
} from "@langfuse/shared";

import type { MessagesContext } from "@/src/components/ChatMessages/types";
import type { ModelParamsContext } from "@/src/components/ModelParameters";
import { env } from "@/src/env.mjs";
import {
  type PlaygroundSchema,
  type PlaygroundSourcePrompt,
  type PlaygroundTool,
  type PlaceholderMessageFillIn,
  type PlaygroundProviderProps,
  type PlaygroundHandle,
  type PlaygroundRunResult,
  PLAYGROUND_EVENTS,
  MULTI_WINDOW_CONFIG,
} from "@/src/features/playground/page/types";
import {
  getGlobalRunCount,
  getPlaygroundEventBus,
  useWindowCoordination,
} from "@/src/features/playground/page/hooks/useWindowCoordination";
import { useSyncMessageSearchMessages } from "@/src/components/ChatMessages/messageSearch/MessageSearchProvider";
import { getFinalModelParams } from "@/src/utils/getFinalModelParams";
import { STREAMING_PREF_KEY } from "@/src/features/playground/page/storage/keys";
import { captureUnknownError } from "@/src/utils/captureUnknownError";

type PlaygroundContextType = {
  windowId: string;
  promptVariables: PromptVariable[];
  updatePromptVariableValue: (variable: string, value: string) => void;
  deletePromptVariable: (variable: string) => void;

  messagePlaceholders: PlaceholderMessageFillIn[];
  updateMessagePlaceholderValue: (name: string, value: ChatMessage[]) => void;
  deleteMessagePlaceholder: (name: string) => void;

  tools: PlaygroundTool[];
  setTools: React.Dispatch<React.SetStateAction<PlaygroundTool[]>>;

  structuredOutputSchema: PlaygroundSchema | null;
  setStructuredOutputSchema: (schema: PlaygroundSchema | null) => void;

  sourcePrompt: PlaygroundSourcePrompt | null;

  output: string;
  outputReasoning: string;
  outputJson: string;
  outputToolCalls: LLMToolCall[];
  outputError: string | null;
  hasContent: boolean;

  runs: PlaygroundRunResult[];

  handleSubmit: (streaming?: boolean) => Promise<void>;
  isStreaming: boolean;

  // Scroll-into-view for a freshly appended message (LFE-6864). ChatMessages
  // owns the row/editor registry and registers its scroll helper here; append
  // sites outside AddMessageButton (e.g. GenerationOutput's "Add to messages")
  // call scrollToMessage so the new row lands in view rather than below the
  // fold. Pass focus=false to scroll without stealing focus into the new
  // editor (the default true keeps the Add-message button focusing behavior).
  scrollToMessage: (id: string, focus?: boolean) => void;
  registerScrollToMessage: (
    fn: ((id: string, focus?: boolean) => void) | null,
  ) => void;
} & ModelParamsContext &
  MessagesContext;

const PlaygroundContext = createContext<PlaygroundContextType | undefined>(
  undefined,
);

export const usePlaygroundContext = () => {
  const context = useContext(PlaygroundContext);
  if (!context) {
    throw new Error(
      "usePlaygroundContext must be used within a PlaygroundProvider",
    );
  }
  return context;
};

export const useOptionalPlaygroundContext = () => useContext(PlaygroundContext);

export const PlaygroundProvider: React.FC<PlaygroundProviderProps> = ({
  children,
  windowId,
}) => {
  const effectiveWindowId = windowId || MULTI_WINDOW_CONFIG.DEFAULT_WINDOW_ID;
  const capture = usePostHogClientCapture();
  const projectId = useProjectIdFromURL();
  const { playgroundCache, setPlaygroundCache } = usePlaygroundCache(windowId);
  const sourcePrompt = playgroundCache?.sourcePrompt ?? null;
  const [promptVariables, setPromptVariables] = useState<PromptVariable[]>([]);
  const [messagePlaceholders, setMessagePlaceholders] = useState<
    PlaceholderMessageFillIn[]
  >([]);
  const [output, setOutput] = useState("");
  const [outputReasoning, setOutputReasoning] = useState("");
  const [outputToolCalls, setOutputToolCalls] = useState<LLMToolCall[]>([]);
  const [outputJson, setOutputJson] = useState("");
  const [runs, setRuns] = useState<PlaygroundRunResult[]>([]);
  const [outputError, setOutputError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const isStreamingRef = useRef(isStreaming);
  const [tools, setTools] = useState<PlaygroundTool[]>([]);
  const [structuredOutputSchema, setStructuredOutputSchema] =
    useState<PlaygroundSchema | null>(null);
  const [messages, setMessages] = useState<ChatMessageWithId[]>([
    createEmptyMessage({
      type: ChatMessageType.System,
      role: ChatMessageRole.System,
      content: "",
    }),
    createEmptyMessage({
      type: ChatMessageType.User,
      role: ChatMessageRole.User,
      content: "",
    }),
  ]);

  const {
    modelParams,
    setModelParams,
    availableProviders,
    availableModels,
    updateModelParamValue,
    setModelParamEnabled,
    providerModelCombinations,
  } = useModelParams(windowId);
  const { registerWindow, unregisterWindow } = useWindowCoordination();

  // ChatMessages registers its scroll-into-view helper here so sibling append
  // sites (e.g. GenerationOutput) can scroll a newly added message into view
  // (LFE-6864).
  const scrollToMessageRef = useRef<
    ((id: string, focus?: boolean) => void) | null
  >(null);
  const registerScrollToMessage = useCallback(
    (fn: ((id: string, focus?: boolean) => void) | null) => {
      scrollToMessageRef.current = fn;
    },
    [],
  );
  const scrollToMessage = useCallback((id: string, focus = true) => {
    scrollToMessageRef.current?.(id, focus);
  }, []);

  const toolCallIds = messages.reduce((acc, m) => {
    if (m.type === ChatMessageType.AssistantToolCall) {
      acc.push(...m.toolCalls.map((tc) => tc.id));
    }
    return acc;
  }, [] as string[]);

  // Load state from cache
  const [cacheLoaded, setCacheLoaded] = useState(false);
  useEffect(() => {
    if (!playgroundCache) {
      setCacheLoaded(true);
      return;
    }

    const {
      messages: cachedMessages,
      modelParams: cachedModelParams,
      output: cachedOutput,
      promptVariables: cachedPromptVariables,
      messagePlaceholders: cachedMessagePlaceholders,
      tools: cachedTools,
      structuredOutputSchema: cachedStructuredOutputSchema,
    } = playgroundCache;

    setMessages(
      cachedMessages.map((m) => ({
        ...m,
        id: "id" in m && typeof m.id === "string" ? m.id : uuidv4(),
      })),
    );

    if (cachedOutput) {
      // Try parsing a previous output with tool calls
      try {
        const completion = JSON.parse(cachedOutput);
        const parsed = ToolCallResponseSchema.parse(completion);

        setOutput(String(parsed.content));
        setOutputToolCalls(parsed.tool_calls);
      } catch {
        setOutput(cachedOutput);
        setOutputJson("");
      }
    }
    setOutputError(null);

    if (cachedModelParams) {
      setModelParams((prev) => ({ ...prev, ...cachedModelParams }));
    }

    if (cachedPromptVariables) {
      setPromptVariables(cachedPromptVariables);
    }

    if (cachedMessagePlaceholders) {
      setMessagePlaceholders(cachedMessagePlaceholders);
    }

    if (cachedTools) {
      setTools(cachedTools);
    }

    if (cachedStructuredOutputSchema) {
      setStructuredOutputSchema(cachedStructuredOutputSchema);
    }

    setCacheLoaded(true);
  }, [playgroundCache, setModelParams]);

  const updatePromptVariables = useCallback(() => {
    const messageContents = messages
      .map((m) => ("content" in m ? m.content : m.name))
      .join("\n");
    const variables = extractVariables(messageContents)
      .map((v) => v.trim())
      .filter(Boolean);

    setPromptVariables((prev) => {
      // Update isUsed flag
      const next = prev.reduce<PromptVariable[]>((acc, v) => {
        const isUsed = variables.includes(v.name);

        if (!isUsed && !v.value) return acc;

        acc.push({ ...v, isUsed: isUsed });

        return acc;
      }, []);

      // Create new variables if any
      for (const variable of variables) {
        if (!next.some((v) => v.name === variable)) {
          next.push({ name: variable, value: "", isUsed: true });
        }
      }

      return next;
    });
  }, [messages]);

  useEffect(updatePromptVariables, [messages, updatePromptVariables]);
  useSyncMessageSearchMessages(effectiveWindowId, messages);

  const addMessage: PlaygroundContextType["addMessage"] = useCallback(
    (message) => {
      if (message.type === ChatMessageType.AssistantToolCall) {
        const toolCallMessage = createEmptyMessage({
          type: ChatMessageType.AssistantToolCall,
          role: ChatMessageRole.Assistant,
          content: message.content ?? "",
          toolCalls: message.toolCalls,
        });
        const toolResultMessages: ChatMessageWithId[] = [];

        for (const toolCall of message.toolCalls) {
          const toolResultMessage = createEmptyMessage({
            type: ChatMessageType.ToolResult,
            role: ChatMessageRole.Tool,
            content: "",
            toolCallId: toolCall.id,
          });

          toolResultMessages.push(toolResultMessage);
        }

        setMessages((prev) => [
          ...prev,
          ...[toolCallMessage],
          ...toolResultMessages,
        ]);

        // Return the last appended row so callers scroll to the newest content:
        // for a tool-call add we append the tool-call row plus one ToolResult
        // placeholder per tool call, and the final placeholder is what should
        // land in view (LFE-6864). Falls back to the tool-call row when there
        // are no tool calls.
        return toolResultMessages.at(-1) ?? toolCallMessage;
      } else if (message.type === ChatMessageType.Placeholder) {
        const placeholderMessage = {
          ...message,
          id: uuidv4(),
        } as ChatMessageWithId;
        setMessages((prev) => [...prev, placeholderMessage]);
        return placeholderMessage;
      }
      const newMessage = createEmptyMessage(message);
      setMessages((prev) => [...prev, newMessage]);

      return newMessage;
    },
    [],
  );

  const updateMessage: PlaygroundContextType["updateMessage"] = useCallback(
    (_, id, key, value) => {
      setMessages((prev) =>
        prev.map((message) =>
          message.id === id ? { ...message, [key]: value } : message,
        ),
      );
    },
    [],
  );

  const replaceMessage: PlaygroundContextType["replaceMessage"] = useCallback(
    (id, message) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === id ? { id, ...message } : m)),
      );
    },
    [],
  );

  const deleteMessage: PlaygroundContextType["deleteMessage"] = useCallback(
    (id) => {
      setMessages((prev) => prev.filter((message) => message.id !== id));
    },
    [],
  );

  const hasContent = hasPlaygroundMessageContent(messages);

  const handleSubmit: PlaygroundContextType["handleSubmit"] = useCallback(
    async (streaming) => {
      const shouldStream = streaming ?? getStoredStreamingPreference();
      try {
        setIsStreaming(true);
        setOutput("");
        setOutputReasoning("");
        setOutputJson("");
        setOutputToolCalls([]);
        setRuns([]);
        setOutputError(null);

        const finalMessages = getFinalMessages(
          promptVariables,
          messages,
          messagePlaceholders,
        );

        if (finalMessages.length === 0) {
          throw new Error("Add at least one message with content to run.");
        }

        const leftOverVariables = extractVariables(
          finalMessages
            .map((m) => (typeof m.content === "string" ? m.content : ""))
            .join("\n"),
        );

        if (!modelParams.provider.value || !modelParams.model.value) {
          throw new Error("Select a model to run this window.");
        }

        if (leftOverVariables.length > 0) {
          throw new Error(
            "Couldn't replace all prompt variables. Check your variable values and try again.",
          );
        }

        if (tools.length > 0 && structuredOutputSchema) {
          throw new Error(
            "Cannot use both tools and structured output at the same time.",
          );
        }

        const runCount = getGlobalRunCount();

        let response = "";
        if (runCount > 1) {
          // Repetitions mode: execute the same configuration N times in
          // parallel (always non-streaming) so output variance across runs
          // can be inspected in a single submission.
          setRuns(
            Array.from({ length: runCount }, (_, index) => ({
              index,
              status: "running" as const,
              content: "",
              toolCalls: [],
              latencyMs: 0,
            })),
          );

          const executeOnce = async (): Promise<{
            content: string;
            reasoning?: string;
            toolCalls: LLMToolCall[];
          }> => {
            if (tools.length > 0) {
              const completion = await getChatCompletionWithTools(
                projectId,
                finalMessages,
                modelParams,
                tools,
                false,
              );

              const displayContent =
                typeof completion.content === "string"
                  ? completion.content
                  : ((completion.content.find(
                      (m): m is { type: "text"; text: string } =>
                        "type" in m && m.type === "text",
                    )?.text as string) ?? "");

              return {
                content: displayContent,
                reasoning: completion.reasoning,
                toolCalls: completion.tool_calls,
              };
            }

            if (structuredOutputSchema) {
              const structuredResponse =
                await getChatCompletionWithStructuredOutput(
                  projectId,
                  finalMessages,
                  modelParams,
                  structuredOutputSchema,
                  false,
                );

              return { content: structuredResponse, toolCalls: [] };
            }

            const result = await getChatCompletionNonStreaming(
              projectId,
              finalMessages,
              modelParams,
            );

            return {
              content: result.content,
              reasoning: result.reasoning,
              toolCalls: [],
            };
          };

          // Bounded worker pool: with up to MAX_RUN_COUNT repetitions,
          // firing everything at once would trip provider rate limits.
          const CONCURRENT_RUNS = 5;
          const results: PlaygroundRunResult[] = new Array(runCount);
          let nextRunIndex = 0;

          const executeRunAt = async (index: number) => {
            const startedAt = performance.now();
            let run: PlaygroundRunResult;
            try {
              const result = await executeOnce();
              run = {
                index,
                status: "completed",
                content: result.content,
                reasoning: result.reasoning,
                toolCalls: result.toolCalls,
                latencyMs: Math.round(performance.now() - startedAt),
              };
            } catch (err) {
              run = {
                index,
                status: "error",
                content: "",
                toolCalls: [],
                latencyMs: Math.round(performance.now() - startedAt),
                error: formatPlaygroundRunError(err),
              };
            }
            results[index] = run;
            setRuns((prev) =>
              prev.map((prevRun) => (prevRun.index === index ? run : prevRun)),
            );
          };

          await Promise.all(
            Array.from(
              { length: Math.min(CONCURRENT_RUNS, runCount) },
              async () => {
                while (nextRunIndex < runCount) {
                  const index = nextRunIndex;
                  nextRunIndex += 1;
                  await executeRunAt(index);
                }
              },
            ),
          );

          const firstCompleted = results.find(
            (run) => run.status === "completed",
          );
          if (!firstCompleted) {
            throw new Error(
              results.find((run) => run.error)?.error ?? "All runs failed",
            );
          }

          // Keep the single-output state in sync with the first completed run
          // so existing consumers (cache restore, output JSON) keep working.
          // With tool calls, serialize the same shape as the single-run tools
          // path so cache restoration preserves the tool-call cards.
          setOutput(firstCompleted.content);
          setOutputToolCalls(firstCompleted.toolCalls);
          if (firstCompleted.reasoning)
            setOutputReasoning(firstCompleted.reasoning);
          response =
            firstCompleted.toolCalls.length > 0
              ? JSON.stringify(
                  {
                    content: firstCompleted.content,
                    tool_calls: firstCompleted.toolCalls,
                    ...(firstCompleted.reasoning
                      ? { reasoning: firstCompleted.reasoning }
                      : {}),
                  },
                  null,
                  2,
                )
              : firstCompleted.content;
        } else if (tools.length > 0) {
          const completion = await getChatCompletionWithTools(
            projectId,
            finalMessages,
            modelParams,
            tools,
            shouldStream,
          );

          const displayContent =
            typeof completion.content === "string"
              ? completion.content
              : (completion.content.find(
                  (m): m is { type: "text"; text: string } =>
                    "type" in m && m.type === "text",
                )?.text as string);

          setOutput(displayContent);
          setOutputToolCalls(completion.tool_calls);
          if (completion.reasoning) setOutputReasoning(completion.reasoning);

          response = JSON.stringify(completion, null, 2);
        } else if (structuredOutputSchema) {
          response = await getChatCompletionWithStructuredOutput(
            projectId,
            finalMessages,
            modelParams,
            structuredOutputSchema,
            shouldStream,
          );

          setOutput(response);
        } else {
          if (shouldStream) {
            const completionStream = getChatCompletionStream(
              projectId,
              finalMessages,
              modelParams,
            );

            for await (const token of completionStream) {
              response += token;
              setOutput(response);
            }

            if (response.length === 0) {
              throw new PlaygroundRunError(
                "The model returned no output. Check the model settings, API key, or token limit, then retry.",
                {
                  errorOrigin: "backend",
                  errorCategory: "empty_stream",
                },
              );
            }
          } else {
            const result = await getChatCompletionNonStreaming(
              projectId,
              finalMessages,
              modelParams,
            );
            response = result.content;
            setOutput(result.content);
            if (result.reasoning) setOutputReasoning(result.reasoning);
          }
        }

        setOutputJson(
          getOutputJson(
            response,
            finalMessages,
            modelParams,
            tools,
            structuredOutputSchema,
          ),
        );
        setPlaygroundCache({
          messages,
          modelParams,
          output: response,
          promptVariables,
          messagePlaceholders,
          tools,
          structuredOutputSchema,
          sourcePrompt,
        });
        capture("playground:execute_button_click", {
          inputLength: finalMessages.length,
          modelName: modelParams.model,
          modelAdapter: modelParams.adapter.value,
          outputLength: response.length,
          toolCount: tools.length,
          isStructuredOutput: Boolean(structuredOutputSchema),
          runCount,
        });
      } catch (err) {
        const errorAnalytics = getPlaygroundRunErrorAnalytics(err);
        capture("playground:run_failed", {
          errorOrigin: errorAnalytics.errorOrigin,
          errorCategory: errorAnalytics.errorCategory,
          ...(errorAnalytics.httpStatus !== undefined
            ? { httpStatus: errorAnalytics.httpStatus }
            : {}),
          modelAdapter: modelParams.adapter.value,
          isStreaming: shouldStream,
          toolCount: tools.length,
          isStructuredOutput: Boolean(structuredOutputSchema),
        });
        setOutputError(formatPlaygroundRunError(err));
      } finally {
        setIsStreaming(false);
      }
    },
    [
      messages,
      modelParams,
      promptVariables,
      messagePlaceholders,
      tools,
      capture,
      setPlaygroundCache,
      structuredOutputSchema,
      sourcePrompt,
      projectId,
    ],
  );

  // Command enter handling moved to Messages component to access streaming preference

  const updatePromptVariableValue = useCallback(
    (variable: string, value: string) => {
      setPromptVariables((prev) =>
        prev.map((v) => (v.name === variable ? { ...v, value } : v)),
      );
    },
    [],
  );

  const deletePromptVariable = useCallback((variable: string) => {
    setPromptVariables((prev) => prev.filter((v) => v.name !== variable));
  }, []);

  const updateMessagePlaceholderValue = useCallback(
    (name: string, value: ChatMessage[]) => {
      setMessagePlaceholders((prev) =>
        prev.map((p) => (p.name === name ? { ...p, value } : p)),
      );
    },
    [],
  );

  const deleteMessagePlaceholder = useCallback((name: string) => {
    setMessagePlaceholders((prev) => prev.filter((p) => p.name !== name));
  }, []);

  const updateMessagePlaceholders = useCallback(() => {
    const placeholderNames = messages
      .filter(
        (
          msg,
        ): msg is ChatMessageWithId & {
          type: ChatMessageType.Placeholder;
          name: string;
        } => msg.type === ChatMessageType.Placeholder,
      )
      .map((msg) => msg.name);

    setMessagePlaceholders((prev) => {
      // Set isUsed flag for existing placeholders and remove unused ones
      const next = prev.reduce<PlaceholderMessageFillIn[]>(
        (updatedPlaceholders, p) => {
          const isUsed = placeholderNames.includes(p.name);
          // Remove unused placeholders
          if (!isUsed && p.value.length === 0) {
            return updatedPlaceholders;
          }
          updatedPlaceholders.push({ ...p, isUsed });
          return updatedPlaceholders;
        },
        [],
      );

      // Add new placeholders
      for (const name of placeholderNames) {
        if (!next.some((p) => p.name === name)) {
          next.push({ name, value: [], isUsed: true });
        }
      }

      return next;
    });
  }, [messages]);

  useEffect(updateMessagePlaceholders, [messages, updateMessagePlaceholders]);

  // Save state to cache whenever it changes
  // This ensures that user changes are persisted across refreshes and navigation
  useEffect(() => {
    // Only save after cache has been loaded to avoid overwriting with initial state
    if (!cacheLoaded) return;

    // Don't save empty initial state to avoid overwriting valid cache
    // Save if we have messages - provider selection is optional
    if (messages.length > 0) {
      setPlaygroundCache({
        messages,
        modelParams,
        output,
        promptVariables,
        messagePlaceholders,
        tools,
        structuredOutputSchema,
        sourcePrompt,
      });
    }
  }, [
    messages,
    modelParams,
    output,
    promptVariables,
    messagePlaceholders,
    tools,
    structuredOutputSchema,
    sourcePrompt,
    setPlaygroundCache,
    cacheLoaded,
  ]);

  // Window self-registration for global coordination
  // This effect registers the window with the global coordination system
  // and sets up event listeners for global actions like "Run All" and "Stop All"
  useEffect(() => {
    const playgroundEventBus = getPlaygroundEventBus();

    const playgroundHandle: PlaygroundHandle = {
      handleSubmit,
      stopExecution: () => {
        setIsStreaming(false);
        isStreamingRef.current = false;
      },
      getIsStreaming: () => isStreamingRef.current,
      hasModelConfigured: () => {
        return Boolean(modelParams.provider.value && modelParams.model.value);
      },
      hasContent: () => hasContent,
    };

    registerWindow(effectiveWindowId, playgroundHandle);

    const handleGlobalExecute = () => {
      if (!isStreamingRef.current && playgroundHandle.hasContent()) {
        handleSubmit().catch((err) =>
          captureUnknownError("playground.run", err),
        );
      }
    };

    const handleGlobalStop = () => {
      if (isStreamingRef.current) {
        setIsStreaming(false);
        isStreamingRef.current = false;
      }
    };

    playgroundEventBus.addEventListener(
      PLAYGROUND_EVENTS.EXECUTE_ALL,
      handleGlobalExecute,
    );
    playgroundEventBus.addEventListener(
      PLAYGROUND_EVENTS.STOP_ALL,
      handleGlobalStop,
    );

    return () => {
      unregisterWindow(effectiveWindowId);

      playgroundEventBus.removeEventListener(
        PLAYGROUND_EVENTS.EXECUTE_ALL,
        handleGlobalExecute,
      );
      playgroundEventBus.removeEventListener(
        PLAYGROUND_EVENTS.STOP_ALL,
        handleGlobalStop,
      );
    };
  }, [
    effectiveWindowId,
    handleSubmit,
    hasContent,
    registerWindow,
    unregisterWindow,
    modelParams.provider.value,
    modelParams.model.value,
  ]);

  // Keep ref in sync with state for external consumers
  useEffect(() => {
    isStreamingRef.current = isStreaming;

    // Dispatch execution state change event so global coordinator can update counts
    const playgroundEventBus = getPlaygroundEventBus();
    playgroundEventBus.dispatchEvent(
      new CustomEvent(PLAYGROUND_EVENTS.WINDOW_EXECUTION_STATE_CHANGE, {
        detail: {
          windowId: effectiveWindowId,
          isStreaming,
        },
      }),
    );
  }, [effectiveWindowId, isStreaming]);

  // Notify when model configuration changes
  useEffect(() => {
    const playgroundEventBus = getPlaygroundEventBus();
    playgroundEventBus.dispatchEvent(
      new CustomEvent(PLAYGROUND_EVENTS.WINDOW_MODEL_CONFIG_CHANGE, {
        detail: {
          windowId: effectiveWindowId,
          hasModel: Boolean(
            modelParams.provider.value && modelParams.model.value,
          ),
        },
      }),
    );
  }, [effectiveWindowId, modelParams.provider.value, modelParams.model.value]);

  return (
    <PlaygroundContext.Provider
      value={{
        windowId: effectiveWindowId,
        promptVariables,
        updatePromptVariableValue,
        deletePromptVariable,
        messagePlaceholders,
        updateMessagePlaceholderValue,
        deleteMessagePlaceholder,

        tools,
        setTools,

        structuredOutputSchema,
        setStructuredOutputSchema,

        sourcePrompt,

        messages,
        addMessage,
        setMessages,
        updateMessage,
        replaceMessage,
        deleteMessage,
        toolCallIds,

        modelParams,
        updateModelParamValue,
        setModelParamEnabled,
        providerModelCombinations,

        output,
        outputReasoning,
        outputJson,
        outputToolCalls,
        runs,
        outputError,
        hasContent,
        handleSubmit,
        isStreaming,
        scrollToMessage,
        registerScrollToMessage,

        availableProviders,
        availableModels,
      }}
    >
      {children}
    </PlaygroundContext.Provider>
  );
};

function hasPlaygroundMessageContent(messages: ChatMessageWithId[]): boolean {
  return messages.some(
    (message) =>
      message.type === ChatMessageType.Placeholder ||
      typeof message.content !== "string" ||
      message.content.trim().length > 0 ||
      ("toolCalls" in message &&
        Array.isArray(message.toolCalls) &&
        message.toolCalls.length > 0),
  );
}

function getStoredStreamingPreference(): boolean {
  const defaultStreaming =
    env.NEXT_PUBLIC_LANGFUSE_PLAYGROUND_STREAMING_ENABLED_DEFAULT === "true";
  try {
    const raw = localStorage.getItem(STREAMING_PREF_KEY);
    if (raw !== null) return Boolean(JSON.parse(raw));
  } catch {
    // Malformed localStorage value — fall back to default.
  }
  return defaultStreaming;
}

type PlaygroundRunErrorOrigin = "frontend" | "backend" | "network";
type PlaygroundRunErrorCategory =
  | "user_input"
  | "permission"
  | "rate_limit"
  | "transient"
  | "empty_stream"
  | "internal";

type PlaygroundRunErrorAnalytics = {
  errorOrigin: PlaygroundRunErrorOrigin;
  errorCategory: PlaygroundRunErrorCategory;
  httpStatus?: number;
};

class PlaygroundRunError extends Error {
  readonly errorOrigin: PlaygroundRunErrorOrigin;
  readonly errorCategory: PlaygroundRunErrorCategory;
  readonly httpStatus?: number;

  constructor(message: string, analytics: PlaygroundRunErrorAnalytics) {
    super(message);
    this.name = "PlaygroundRunError";
    this.errorOrigin = analytics.errorOrigin;
    this.errorCategory = analytics.errorCategory;
    this.httpStatus = analytics.httpStatus;
  }
}

function getHttpErrorCategory(status: number): PlaygroundRunErrorCategory {
  if (status === 401 || status === 403) return "permission";
  if (status === 429) return "rate_limit";
  if (status === 400 || status === 422) return "user_input";
  if (status === 502 || status === 503 || status === 504) return "transient";
  return "internal";
}

function getPlaygroundRunErrorAnalytics(
  err: unknown,
): PlaygroundRunErrorAnalytics {
  if (err instanceof PlaygroundRunError) {
    return {
      errorOrigin: err.errorOrigin,
      errorCategory: err.errorCategory,
      ...(err.httpStatus !== undefined ? { httpStatus: err.httpStatus } : {}),
    };
  }
  if (err instanceof TypeError) {
    return { errorOrigin: "network", errorCategory: "transient" };
  }
  return { errorOrigin: "backend", errorCategory: "internal" };
}

function formatPlaygroundRunError(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return "Something went wrong while running this window. Please try again.";
}

async function readChatCompletionErrorMessage(
  result: Response,
): Promise<string> {
  try {
    const data: unknown = await result.json();
    if (
      typeof data === "object" &&
      data !== null &&
      "message" in data &&
      typeof data.message === "string" &&
      data.message.trim().length > 0
    ) {
      return data.message;
    }
  } catch {
    // Non-JSON error body (for example an HTML gateway error page).
  }

  return "Couldn't complete the request. Please try again.";
}

async function fetchChatCompletion(
  payload: Record<string, unknown>,
): Promise<Response> {
  let result: Response;
  try {
    result = await fetch(
      `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/api/chatCompletion`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
  } catch {
    throw new PlaygroundRunError(
      "Couldn't reach the server. Check your connection and try again.",
      { errorOrigin: "network", errorCategory: "transient" },
    );
  }

  if (!result.ok) {
    throw new PlaygroundRunError(await readChatCompletionErrorMessage(result), {
      errorOrigin: "backend",
      errorCategory: getHttpErrorCategory(result.status),
      httpStatus: result.status,
    });
  }

  return result;
}

async function getChatCompletionWithTools(
  projectId: string | undefined,
  messages: ChatMessageWithIdNoPlaceholders[],
  modelParams: UIModelParams,
  tools: unknown[],
  streaming = false,
): Promise<ToolCallResponse & { reasoning?: string }> {
  if (!projectId) throw new Error("Project ID is not set.");

  const result = await fetchChatCompletion({
    projectId,
    messages,
    modelParams: getFinalModelParams(modelParams),
    tools,
    streaming,
  });

  const responseData = await result.json();

  const parsed = ToolCallResponseSchema.safeParse(responseData);
  if (!parsed.success)
    throw new Error(
      "Couldn't parse tool call response:\n" +
        JSON.stringify(responseData, null, 2),
    );

  return {
    ...parsed.data,
    ...(responseData.reasoning ? { reasoning: responseData.reasoning } : {}),
  };
}

async function getChatCompletionWithStructuredOutput(
  projectId: string | undefined,
  messages: ChatMessageWithId[],
  modelParams: UIModelParams,
  structuredOutputSchema: PlaygroundSchema | null,
  streaming = false,
): Promise<string> {
  if (!projectId) throw new Error("Project ID is not set.");

  const result = await fetchChatCompletion({
    projectId,
    messages,
    modelParams: getFinalModelParams(modelParams),
    structuredOutputSchema: structuredOutputSchema?.schema,
    streaming,
  });

  const responseData = await result.text();

  try {
    const parsed = JSON.parse(responseData);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return responseData;
  }
}

async function* getChatCompletionStream(
  projectId: string | undefined,
  messages: ChatMessageWithId[],
  modelParams: UIModelParams,
) {
  if (!projectId) {
    throw new Error("Project ID is not set.");
  }

  const hasToolResults = messages.some(
    (msg) => msg.type === ChatMessageType.ToolResult,
  );

  const result = await fetchChatCompletion({
    projectId,
    messages,
    modelParams: getFinalModelParams(modelParams),
    streaming: true,
    // Include empty tools array if there are tool result messages to ensure processing
    // E.g. if tool call was picked up through traces but not defined
    ...(hasToolResults && { tools: [] }),
  });

  const reader = result.body?.getReader();
  if (!reader) {
    throw new Error("Couldn't read response stream. Please try again.");
  }

  const decoder = new TextDecoder("utf-8");
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const token = decoder.decode(value);

      yield token;
    }
  } finally {
    reader.releaseLock();
  }
}

async function getChatCompletionNonStreaming(
  projectId: string | undefined,
  messages: ChatMessageWithId[],
  modelParams: UIModelParams,
): Promise<{ content: string; reasoning?: string }> {
  if (!projectId) {
    throw new Error("Project ID is not set.");
  }

  const hasToolResults = messages.some(
    (msg) => msg.type === ChatMessageType.ToolResult,
  );

  const result = await fetchChatCompletion({
    projectId,
    messages,
    modelParams: getFinalModelParams(modelParams),
    streaming: false,
    // Include empty tools array if there are tool result messages to ensure processing
    // E.g. if tool call was picked up through traces but not defined
    ...(hasToolResults && { tools: [] }),
  });

  const responseData = await result.json();
  return {
    content: responseData.content || "",
    reasoning: responseData.reasoning,
  };
}

function getFinalMessages(
  promptVariables: PromptVariable[],
  messages: ChatMessageWithId[],
  messagePlaceholders: PlaceholderMessageFillIn[],
): ChatMessageWithIdNoPlaceholders[] {
  const missingVariables = promptVariables.filter((v) => !v.value && v.isUsed);
  if (missingVariables.length > 0) {
    throw new PlaygroundRunError(
      `Set a value for these variables before running: ${missingVariables
        .map((v) => v.name)
        .join(", ")}.`,
      { errorOrigin: "frontend", errorCategory: "user_input" },
    );
  }

  const missingPlaceholders = messagePlaceholders.filter(
    (p) => p.value.length === 0 && p.isUsed,
  );
  if (missingPlaceholders.length > 0) {
    throw new PlaygroundRunError(
      `Set values for these message placeholders before running: ${missingPlaceholders
        .map((p) => p.name)
        .join(", ")}.`,
      { errorOrigin: "frontend", errorCategory: "user_input" },
    );
  }

  const placeholderValues: MessagePlaceholderValues =
    messagePlaceholders.reduce((placeholderMap, p) => {
      placeholderMap[p.name] = p.value;
      return placeholderMap;
    }, {} as MessagePlaceholderValues);

  const textVariables = promptVariables.reduce(
    (variableMap, v) => {
      variableMap[v.name] = v.value;
      return variableMap;
    },
    {} as Record<string, string>,
  );

  const compiledMessages = compileChatMessagesWithIds(
    messages,
    placeholderValues,
    textVariables,
  );

  // Filter empty messages (except tool calls), e.g. if placeholder value was empty
  return compiledMessages.filter((m) => {
    // Standard ChatMessage filtering
    if (typeof m.content === "string") {
      return (
        m.content.length > 0 ||
        ("toolCalls" in m &&
          m.toolCalls &&
          Array.isArray(m.toolCalls) &&
          m.toolCalls.length > 0)
      );
    }

    // For arbitrary objects, keep them (assume they have meaningful content)
    return true;
  });
}

function getOutputJson(
  output: string,
  messages: ChatMessageWithId[],
  modelParams: UIModelParams,
  tools: PlaygroundTool[],
  structuredOutputSchema: PlaygroundSchema | null,
) {
  return JSON.stringify(
    {
      input: messages.map((obj) => filterKeyFromObject(obj, "id")),
      output,
      model: getFinalModelParams(modelParams),
      tools,
      structuredOutputSchema,
    },
    null,
    2,
  );
}

function filterKeyFromObject<T extends object>(obj: T, key: keyof T) {
  return Object.fromEntries(Object.entries(obj).filter(([k, _]) => k !== key));
}
