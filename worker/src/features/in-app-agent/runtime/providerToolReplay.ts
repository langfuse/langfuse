import { isRecord } from "@langfuse/shared/in-app-agent/server/toolErrors";

/**
 * Replays provider-executed tool calls (Anthropic tool search, and any other
 * provider tool in the request) from earlier runs the way the provider
 * produced them.
 *
 * Halo rebuilds history from stored AG-UI events, which have no notion of a
 * provider-executed call: such a call comes back as a client tool call with a
 * text result in a `tool` message. The provider then sends a plain
 * `tool_use`/`tool_result` instead of its server tool blocks, so for tool
 * search the references found earlier are not expanded again.
 *
 * A tool call is provider-executed when its name is a provider tool of this
 * request. Each such call is marked `providerExecuted`, and its result moves
 * into the assistant message right after the call with the structured value
 * parsed back from the stored JSON, which is how the model returned them
 * within the run. Calls already marked, and results that do not parse, are
 * left as they are.
 */
export function restoreProviderExecutedToolCalls<T>(options: T): T {
  if (
    !isRecord(options) ||
    !Array.isArray(options.prompt) ||
    !Array.isArray(options.tools)
  ) {
    return options;
  }

  const providerToolNames = new Set(
    options.tools.flatMap((tool: unknown) =>
      isRecord(tool) &&
      tool.type === "provider" &&
      typeof tool.name === "string"
        ? [tool.name]
        : [],
    ),
  );
  if (providerToolNames.size === 0) {
    return options;
  }

  const results = new Map<string, Record<string, unknown>>();
  for (const message of options.prompt) {
    if (!isRecord(message) || message.role !== "tool") continue;
    for (const part of asParts(message.content)) {
      if (
        part.type !== "tool-result" ||
        typeof part.toolCallId !== "string" ||
        typeof part.toolName !== "string" ||
        !providerToolNames.has(part.toolName)
      ) {
        continue;
      }
      const output = toProviderToolOutput(part.output);
      if (output) {
        results.set(part.toolCallId, {
          type: "tool-result",
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          output,
          ...(part.providerOptions !== undefined
            ? { providerOptions: part.providerOptions }
            : {}),
        });
      }
    }
  }

  const moved = new Set<string>();
  const assistantPrompt = options.prompt.map((message: unknown) => {
    if (
      !isRecord(message) ||
      message.role !== "assistant" ||
      !Array.isArray(message.content)
    ) {
      return message;
    }

    let changed = false;
    const content = message.content.flatMap((part: unknown) => {
      const result =
        isRecord(part) &&
        part.type === "tool-call" &&
        part.providerExecuted !== true &&
        typeof part.toolCallId === "string"
          ? results.get(part.toolCallId)
          : undefined;
      if (!isRecord(part) || !result || result.toolName !== part.toolName) {
        return [part];
      }

      changed = true;
      moved.add(part.toolCallId as string);
      return [{ ...part, providerExecuted: true }, result];
    });

    return changed ? { ...message, content } : message;
  });

  if (moved.size === 0) {
    return options;
  }

  const prompt = assistantPrompt.flatMap((message: unknown) => {
    if (!isRecord(message) || message.role !== "tool") {
      return [message];
    }

    const content = asParts(message.content).filter(
      (part) =>
        part.type !== "tool-result" ||
        typeof part.toolCallId !== "string" ||
        !moved.has(part.toolCallId),
    );
    if (content.length === 0) {
      return [];
    }

    return [
      content.length === (message.content as unknown[]).length
        ? message
        : { ...message, content },
    ];
  });

  return { ...options, prompt };
}

function asParts(content: unknown): Record<string, unknown>[] {
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

// Stored results are the JSON the provider returned, read back as text.
function toProviderToolOutput(output: unknown) {
  if (!isRecord(output)) {
    return undefined;
  }

  if (output.type === "json" || output.type === "error-json") {
    return output;
  }

  if (
    (output.type !== "text" && output.type !== "error-text") ||
    typeof output.value !== "string"
  ) {
    return undefined;
  }

  try {
    return {
      type: output.type === "text" ? "json" : "error-json",
      value: JSON.parse(output.value) as unknown,
    };
  } catch {
    return undefined;
  }
}
