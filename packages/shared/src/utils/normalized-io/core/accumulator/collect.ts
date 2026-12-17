import { registeredProviders } from "../../conventions";
import type { MessageSource } from "../../conventions/io-convention";
import {
  asRecord,
  parseArray,
  parseIfString,
  parseRecord,
  recordKeyAsParsed,
} from "../utils/json";
import type { NormalizedMessage, NormalizedMessagePart } from "../../types";
import { addMessage, addToolDefinitionValue } from "./helpers";
import type { NormalizedIOAccumulator } from "./interface";
import type { ParserContext } from "../parser-context";
import { normalizePartValue } from "../normalize/part";
import { normalizeMessage } from "../normalize/message";
import { normalizeFinishReason } from "../normalize/finish-reason";
import { isMessageLike, isToolDefinitionMessage } from "../utils/format";

export type ParsedIOValue = {
  value: unknown;
  record?: Record<string, unknown>;
};

function collectToolDefinitionsFromRecord(
  record: Record<string, unknown>,
  accumulator: NormalizedIOAccumulator,
): boolean {
  const toolsFullyParsed = addToolDefinitionValue(accumulator, record.tools, {
    allowProviderToolWithoutName: true,
    allowToolMap: true,
  });

  if (isToolDefinitionMessage(record)) {
    addToolDefinitionValue(accumulator, record.content);
  }
  return toolsFullyParsed;
}

function collectRootToolDefinitions(
  root: Record<string, unknown>,
  accumulator: NormalizedIOAccumulator,
): void {
  if (collectToolDefinitionsFromRecord(root, accumulator)) {
    recordKeyAsParsed(root, "tools");
  }

  // Definitions are independent of the message claim. A record can contain
  // an OpenAI `choices` carrier and, next to it, a framework `messages` or
  // `contents` carrier with additional declarations. Inspect only these
  // known carrier boundaries; do not recursively walk arbitrary payloads.
  for (const key of [
    "messages",
    "choices",
    "candidates",
    "contents",
    "output",
    "new_message",
  ]) {
    const parsed = parseIfString(root[key]);
    const candidate = parseRecord(parsed);
    const values = (() => {
      if (Array.isArray(parsed)) {
        return parsed;
      }
      if (candidate) {
        return [candidate];
      }
      return [];
    })();
    for (const value of values) {
      const record = asRecord(value);
      if (!record) continue;
      collectToolDefinitionsFromRecord(record, accumulator);
      for (const nestedKey of ["message", "content", "parts"]) {
        const nested = parseRecord(record[nestedKey]);
        if (nested) collectToolDefinitionsFromRecord(nested, accumulator);
      }
    }
  }

  for (const provider of registeredProviders) {
    const sources = provider.collectToolDefinitionSources?.({ root }) ?? [];
    for (const source of sources) {
      addToolDefinitionValue(accumulator, source.value, source.options);
    }
  }
}

function collectMetadataToolDefinitions(
  metadata: Record<string, unknown>,
  accumulator: NormalizedIOAccumulator,
): void {
  addToolDefinitionValue(accumulator, metadata.tools);

  const attributes = parseRecord(metadata.attributes);
  if (!attributes) return;

  addToolDefinitionValue(accumulator, attributes.tools);
  for (const provider of registeredProviders) {
    const sources =
      provider.collectToolDefinitionSources?.({
        metadataAttributes: attributes,
      }) ?? [];
    for (const source of sources) {
      addToolDefinitionValue(accumulator, source.value, source.options);
    }
  }
}

function collectMessageSequence(
  values: unknown[],
  fallbackRole: "user" | "assistant",
  parserContext: ParserContext,
  messages: NormalizedMessage[],
  accumulator: NormalizedIOAccumulator,
): void {
  const { source } = parserContext;
  const standaloneToolCalls: NormalizedMessagePart[] = [];

  const flushStandaloneToolCalls = () => {
    if (standaloneToolCalls.length === 0) return;
    addMessage(
      messages,
      {
        role: "assistant",
        parts: standaloneToolCalls.splice(0),
        source,
      },
      parserContext,
    );
  };

  for (const value of values) {
    // Some providers return a list of messages, rather than a single message.
    if (Array.isArray(value)) {
      flushStandaloneToolCalls();
      collectMessageSequence(
        value,
        fallbackRole,
        parserContext,
        messages,
        accumulator,
      );
      continue;
    }

    const record = asRecord(value);
    if (record) collectToolDefinitionsFromRecord(record, accumulator);

    // OpenAI Responses tool listings are declarations, not conversation
    // content. Keep them side-band without breaking an adjacent call batch.
    if (record?.type === "mcp_list_tools") continue;

    if (record && !isMessageLike(record)) {
      // A response envelope inside a list, such as [responseObject], holds its own messages.
      const claimed = claimMessages(record, source, parserContext);
      if (claimed.length > 0) {
        flushStandaloneToolCalls();
        for (const claimedSource of claimed)
          emitRootSource(claimedSource, parserContext, messages, accumulator);
        continue;
      }
      const parts = normalizePartValue(record, parserContext);
      const onlyToolCalls =
        parts.length > 0 && parts.every((part) => part.type === "tool-call");
      if (onlyToolCalls) {
        standaloneToolCalls.push(...parts);
        continue;
      }
    }

    flushStandaloneToolCalls();
    const message = normalizeMessage(value, fallbackRole, parserContext);
    if (message) addMessage(messages, message, parserContext);
  }

  flushStandaloneToolCalls();
}

function emitRootSource(
  rootSource: MessageSource,
  parserContext: ParserContext,
  messages: NormalizedMessage[],
  accumulator: NormalizedIOAccumulator,
): void {
  if (rootSource.kind === "sequence") {
    collectMessageSequence(
      rootSource.values,
      rootSource.fallbackRole,
      parserContext,
      messages,
      accumulator,
    );
    return;
  }

  const message = normalizeMessage(
    rootSource.value,
    rootSource.fallbackRole,
    parserContext,
  );
  if (!message) return;

  const finishReason =
    (rootSource.finishReasonCarrier
      ? normalizeFinishReason(rootSource.finishReasonCarrier)
      : undefined) ?? message.finishReason;
  addMessage(
    messages,
    {
      ...message,
      role: rootSource.roleOverride ?? message.role,
      ...(finishReason ? { finishReason } : {}),
    },
    parserContext,
  );
}

function findSystemMessageSources(
  root: Record<string, unknown>,
  source: "input" | "output",
): MessageSource[] {
  const sources: MessageSource[] = [];
  for (const provider of registeredProviders) {
    const systemMessage = provider.getSystemMessage?.(root, source);
    if (systemMessage) sources.push(systemMessage);
  }
  return sources;
}

function claimMessages(
  root: Record<string, unknown>,
  source: "input" | "output",
  parserContext: ParserContext,
): MessageSource[] {
  for (const provider of registeredProviders) {
    const sources = provider.claimMessages?.(root, source) ?? [];
    if (sources.length > 0) {
      parserContext.preferredProvider = provider;
      return sources;
    }
  }
  return [];
}

function collectRecordMessages(
  root: Record<string, unknown>,
  hadOriginalKeys: boolean,
  parserContext: ParserContext,
  accumulator: NormalizedIOAccumulator,
): void {
  const { source } = parserContext;
  const fallbackRole = source === "input" ? "user" : "assistant";

  const systemSources =
    source === "input" ? findSystemMessageSources(root, source) : [];
  const claimedSources = claimMessages(root, source, parserContext);
  const rootMessages = parseArray(root.messages);
  const paramsMessages =
    source === "input"
      ? parseArray(parseRecord(root.params)?.messages)
      : undefined;
  const hasMessageShapedParams = paramsMessages?.some((value) => {
    const record = asRecord(value);
    return record !== undefined && isMessageLike(record);
  });

  const messages: NormalizedMessage[] = [];

  if (claimedSources.length > 0) {
    for (const rootSource of claimedSources) {
      emitRootSource(rootSource, parserContext, messages, accumulator);
    }
  } else if (rootMessages) {
    recordKeyAsParsed(root, "messages");
    collectMessageSequence(
      rootMessages,
      fallbackRole,
      parserContext,
      messages,
      accumulator,
    );
  } else if (paramsMessages && hasMessageShapedParams) {
    recordKeyAsParsed(root, "params", "messages");
    collectMessageSequence(
      paramsMessages,
      fallbackRole,
      parserContext,
      messages,
      accumulator,
    );
  } else if (Object.keys(root).length > 0 || !hadOriginalKeys) {
    const recordMessage = normalizeMessage(root, fallbackRole, parserContext);
    if (recordMessage) {
      addMessage(messages, recordMessage, parserContext);
      delete accumulator.unparsedKeys[source];
    }
  } else {
    delete accumulator.unparsedKeys[source];
  }

  // System instructions supplement the selected input conversation. Defer
  // them until after message normalization so an existing system message
  // suppresses every top-level system sidecar.
  if (source === "input" && !parserContext.hasSystemMessage) {
    const systemMessages: NormalizedMessage[] = [];
    for (const systemSource of systemSources) {
      emitRootSource(systemSource, parserContext, systemMessages, accumulator);
      if (systemMessages.length > 0) break;
    }
    messages.unshift(...systemMessages);
  }

  accumulator.messages.push(...messages);
}

export function collectMetadata(
  parsedValue: ParsedIOValue,
  accumulator: NormalizedIOAccumulator,
): void {
  if (parsedValue.record) {
    collectMetadataToolDefinitions(parsedValue.record, accumulator);
  }
  return;
}

export function collectIO(
  parsedValue: ParsedIOValue,
  context: ParserContext,
  accumulator: NormalizedIOAccumulator,
): void {
  const { source } = context;
  const fallbackRole = source === "input" ? "user" : "assistant";

  if (Array.isArray(parsedValue.value)) {
    collectMessageSequence(
      parsedValue.value,
      fallbackRole,
      context,
      accumulator.messages,
      accumulator,
    );
    return;
  }

  if (parsedValue.record) {
    const hadOriginalKeys = Object.keys(parsedValue.record).length > 0;
    const unparsedKeys = { ...parsedValue.record };
    accumulator.unparsedKeys[source] = unparsedKeys;
    collectRootToolDefinitions(unparsedKeys, accumulator);
    collectRecordMessages(unparsedKeys, hadOriginalKeys, context, accumulator);
    return;
  }

  const message = normalizeMessage(parsedValue.value, fallbackRole, context);
  if (message) addMessage(accumulator.messages, message, context);
}
