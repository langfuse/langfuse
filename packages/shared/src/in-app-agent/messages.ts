/* oxlint-disable logical-assignment-operators -- baseline before rule enablement */
/* eslint-disable @repo/no-length-as-boolean */
import type { AgUiMessage } from "./schema";

/**
 * Message-shape pruning shared by model-context replay and settled-transcript
 * rendering. These operate on canonical AG-UI messages and must never run over
 * a live agent seed: an in-flight tool call has no result yet, and removing it
 * leaves the arriving TOOL_CALL_RESULT with nothing to attach to.
 */

export function dropUnpairedAssistantToolCalls(
  messages: readonly AgUiMessage[],
) {
  const assistantToolCallIds = new Set(
    messages.flatMap((message) =>
      message.role === "assistant" && message.toolCalls?.length
        ? message.toolCalls.map((toolCall) => toolCall.id)
        : [],
    ),
  );
  const toolResultIds = new Set(
    messages.flatMap((message) =>
      message.role === "tool" ? [message.toolCallId] : [],
    ),
  );
  let changed = false;

  const sanitizedMessages: AgUiMessage[] = [];
  for (const message of messages) {
    if (message.role === "tool") {
      if (!assistantToolCallIds.has(message.toolCallId)) {
        changed = true;
        continue;
      }
      sanitizedMessages.push(message);
      continue;
    }

    if (message.role !== "assistant" || !message.toolCalls?.length) {
      sanitizedMessages.push(message);
      continue;
    }

    const pairedToolCalls = message.toolCalls.filter((toolCall) =>
      toolResultIds.has(toolCall.id),
    );

    if (pairedToolCalls.length === message.toolCalls.length) {
      sanitizedMessages.push(message);
      continue;
    }

    changed = true;

    if (pairedToolCalls.length === 0) {
      const sanitizedMessage = { ...message };
      delete sanitizedMessage.toolCalls;
      sanitizedMessages.push(sanitizedMessage);
      continue;
    }

    sanitizedMessages.push({ ...message, toolCalls: pairedToolCalls });
  }

  return changed ? sanitizedMessages : messages;
}

export function dropEmptyAssistantMessages(messages: readonly AgUiMessage[]) {
  let changed = false;
  const sanitizedMessages = messages.filter((message) => {
    if (message.role !== "assistant") {
      return true;
    }

    const hasContent =
      typeof message.content === "string" && message.content.length > 0;
    const hasToolCalls =
      message.toolCalls !== undefined && message.toolCalls.length > 0;
    const keepMessage = hasContent || hasToolCalls;

    changed = changed || !keepMessage;
    return keepMessage;
  });

  return changed ? sanitizedMessages : messages;
}
