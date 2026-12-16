import {
  extractVariables,
  type ChatMessageWithId,
  type ChatMessageWithIdNoPlaceholders,
  type MessagePlaceholderValues,
  type PromptVariable,
  compileChatMessagesWithIds,
} from "@langfuse/shared";
import type { PlaceholderMessageFillIn } from "../types";

/**
 * Extracts prompt variable names from playground messages, skipping messages
 * loaded from a trace generation whose `{{...}}` sequences are literal content.
 */
export function extractPlaygroundVariables(
  messages: ChatMessageWithId[],
): string[] {
  const messageContents = messages
    .filter((m) => !m.skipVariableExtraction)
    .map((m) => ("content" in m ? m.content : m.name))
    .join("\n");

  return extractVariables(messageContents)
    .map((v) => v.trim())
    .filter(Boolean);
}

/**
 * Returns leftover unreplaced `{{...}}` variable names from compiled messages,
 * ignoring messages that originated from a trace generation.
 */
export function getLeftoverPlaygroundVariables(
  finalMessages: ChatMessageWithIdNoPlaceholders[],
  originalMessages: ChatMessageWithId[],
): string[] {
  const skippedIds = new Set(
    originalMessages.filter((m) => m.skipVariableExtraction).map((m) => m.id),
  );

  return extractVariables(
    finalMessages
      .filter((m) => !skippedIds.has(m.id))
      .map((m) => (typeof m.content === "string" ? m.content : ""))
      .join("\n"),
  );
}

export function getFinalMessages(
  promptVariables: PromptVariable[],
  messages: ChatMessageWithId[],
  messagePlaceholders: PlaceholderMessageFillIn[],
): ChatMessageWithIdNoPlaceholders[] {
  const missingVariables = promptVariables.filter((v) => !v.value && v.isUsed);
  if (missingVariables.length > 0) {
    throw new Error(
      `Please set a value for the following variables: ${missingVariables
        .map((v) => v.name)
        .join(", ")}`,
    );
  }

  const missingPlaceholders = messagePlaceholders.filter(
    (p) => p.value.length === 0 && p.isUsed,
  );
  if (missingPlaceholders.length > 0) {
    throw new Error(
      `Please set values for the following message placeholders: ${missingPlaceholders
        .map((p) => p.name)
        .join(", ")}`,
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
