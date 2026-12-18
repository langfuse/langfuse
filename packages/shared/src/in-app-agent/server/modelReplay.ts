import { EventType } from "@ag-ui/core";

import { assertUnreachable } from "../../utils/typeChecks";
import { AgUiMessageSchema, type AgUiEvent, type AgUiMessage } from "../schema";
import {
  dropEmptyAssistantMessages,
  dropUnpairedAssistantToolCalls,
} from "../messages";
import {
  getPublicInAppAgentMcpToolResultContent,
  toModelVisibleMcpToolResultContent,
} from "./toolResults";

export type ModelReplayEvent = { event: AgUiEvent; runId: string };

export type ModelReplayOptions = {
  /** Tools the provider executes itself, such as Anthropic's tool search. */
  isProviderTool: (toolName: string) => boolean;
  /** Tools whose MCP result `_meta` the model never saw. */
  hidesResultMeta: (toolName: string) => boolean;
};

type ToolCall = {
  id: string;
  name: string;
  args: string;
  parentMessageId: string;
};

type Step = {
  reasoning: { id: string; content: string; encryptedValue?: string }[];
  text: { id: string; content: string }[];
  toolCalls: ToolCall[];
  results: Extract<AgUiMessage, { role: "tool" }>[];
};

/**
 * Rebuilds the model's view of a conversation from its persisted events, so
 * a run replays history as the model saw it and the prompt cache carries
 * over.
 *
 * Each model step becomes its own assistant message, in the order Mastra
 * keeps a finished step: the signed reasoning, the text and client tool
 * calls, their results, and then the provider-executed tool calls with their
 * results. A step ends at its tool results: the next text, reasoning, or tool
 * call starts the next step. Reasoning replays only with the signature the
 * provider returned for it, since providers reject unsigned reasoning.
 *
 * Tool results are what the model saw: silent MCP output is the pointer to
 * its sandbox file, and `_meta` is dropped only for tools that hid it from the
 * model.
 */
export function getModelReplayMessages(
  events: readonly ModelReplayEvent[],
  options: ModelReplayOptions,
): readonly AgUiMessage[] {
  const messages: AgUiMessage[] = [];
  const seenMessageIds = new Set<string>();

  const pushStep = (step: Step) => {
    const providerCalls = step.toolCalls.filter((call) =>
      options.isProviderTool(call.name),
    );
    const clientCalls = step.toolCalls.filter(
      (call) => !options.isProviderTool(call.name),
    );
    const resultsOf = (calls: ToolCall[]) =>
      step.results.filter((result) =>
        calls.some((call) => call.id === result.toolCallId),
      );
    const messageId =
      step.toolCalls[0]?.parentMessageId ??
      step.text[0]?.id ??
      step.reasoning[0]?.id;
    if (!messageId) return;

    for (const reasoning of step.reasoning) {
      if (reasoning.encryptedValue) {
        messages.push({
          id: reasoning.id,
          role: "reasoning",
          content: reasoning.content,
          encryptedValue: reasoning.encryptedValue,
        });
      }
    }
    const text = step.text.map((part) => part.content).join("");
    if (text || clientCalls.length > 0) {
      messages.push({
        id: messageId,
        role: "assistant",
        ...(text ? { content: text } : {}),
        ...(clientCalls.length > 0
          ? { toolCalls: clientCalls.map(toAgUiToolCall) }
          : {}),
      });
    }
    messages.push(...resultsOf(clientCalls));
    if (providerCalls.length > 0) {
      messages.push({
        id: messageId,
        role: "assistant",
        toolCalls: providerCalls.map(toAgUiToolCall),
      });
      messages.push(...resultsOf(providerCalls));
    }
  };

  let currentRunId: string | undefined;
  let step = emptyStep();
  let stepHasResults = false;
  const finishStep = () => {
    pushStep(step);
    step = emptyStep();
    stepHasResults = false;
  };
  const startContent = () => {
    if (stepHasResults) finishStep();
  };

  for (const { event, runId } of events) {
    if (runId !== currentRunId) {
      finishStep();
      currentRunId = runId;
    }
    // A newer deployment may have stored event types this one doesn't know.
    if (!isKnownEventType(event.type)) continue;

    switch (event.type) {
      case EventType.RUN_STARTED: {
        const input = isRecord(event.input) ? event.input.messages : undefined;
        for (const raw of Array.isArray(input) ? input : []) {
          const parsed = AgUiMessageSchema.safeParse(raw);
          if (parsed.success && !seenMessageIds.has(parsed.data.id)) {
            seenMessageIds.add(parsed.data.id);
            messages.push(parsed.data);
          }
        }
        break;
      }
      case EventType.REASONING_MESSAGE_START: {
        const id = getString(event, "messageId");
        if (!id) break;
        startContent();
        step.reasoning.push({ id, content: "" });
        break;
      }
      case EventType.REASONING_MESSAGE_CONTENT:
      case EventType.REASONING_MESSAGE_CHUNK: {
        const reasoning = step.reasoning.find(
          (part) => part.id === getString(event, "messageId"),
        );
        if (reasoning) reasoning.content += getString(event, "delta") ?? "";
        break;
      }
      case EventType.REASONING_ENCRYPTED_VALUE: {
        const reasoning = step.reasoning.find(
          (part) => part.id === getString(event, "entityId"),
        );
        if (reasoning && getString(event, "subtype") === "message") {
          reasoning.encryptedValue = getString(event, "encryptedValue");
        }
        break;
      }
      case EventType.TEXT_MESSAGE_START:
      case EventType.TEXT_MESSAGE_CONTENT:
      case EventType.TEXT_MESSAGE_CHUNK: {
        const role = getString(event, "role");
        const messageId = getString(event, "messageId");
        if ((role && role !== "assistant") || !messageId) break;
        startContent();
        let text = step.text.find((part) => part.id === messageId);
        if (!text) {
          text = { id: messageId, content: "" };
          step.text.push(text);
        }
        text.content += getString(event, "delta") ?? "";
        break;
      }
      case EventType.TOOL_CALL_START: {
        const id = getString(event, "toolCallId");
        const name = getString(event, "toolCallName");
        const parentMessageId = getString(event, "parentMessageId");
        if (!id || !name || !parentMessageId) break;
        startContent();
        step.toolCalls.push({ id, name, args: "", parentMessageId });
        break;
      }
      case EventType.TOOL_CALL_ARGS: {
        const call = step.toolCalls.find(
          (part) => part.id === getString(event, "toolCallId"),
        );
        if (call) call.args += getString(event, "delta") ?? "";
        break;
      }
      case EventType.TOOL_CALL_RESULT: {
        const messageId = getString(event, "messageId");
        const content = getString(event, "content");
        const call = step.toolCalls.find(
          (part) => part.id === getString(event, "toolCallId"),
        );
        if (!call || !messageId || content === undefined) break;
        const error = getString(event, "error");
        step.results.push({
          id: messageId,
          role: "tool",
          toolCallId: call.id,
          content: toModelSeenToolResult(content, call.name, options),
          ...(error ? { error } : {}),
        });
        stepHasResults = true;
        break;
      }
      case EventType.TEXT_MESSAGE_END:
      case EventType.TOOL_CALL_END:
      case EventType.TOOL_CALL_CHUNK:
      case EventType.REASONING_START:
      case EventType.REASONING_MESSAGE_END:
      case EventType.REASONING_END:
      case EventType.RUN_FINISHED:
      case EventType.RUN_ERROR:
      case EventType.MESSAGES_SNAPSHOT:
      case EventType.ACTIVITY_SNAPSHOT:
      case EventType.ACTIVITY_DELTA:
      case EventType.STATE_SNAPSHOT:
      case EventType.STATE_DELTA:
      case EventType.RAW:
      case EventType.CUSTOM:
      case EventType.STEP_STARTED:
      case EventType.STEP_FINISHED:
      case EventType.SUBAGENT_STARTED:
      case EventType.SUBAGENT_FINISHED:
      case EventType.SUBAGENT_ERROR:
        break;
      default:
        assertUnreachable(event.type);
    }
  }
  finishStep();

  return closeToolResultsBeforeUserMessages(
    dropEmptyAssistantMessages(dropUnpairedAssistantToolCalls(messages)),
  );
}

const UNANSWERED_TURN_PLACEHOLDER =
  "(No reply was shown to the user for this turn.)";
const ANSWERED_TURN_PLACEHOLDER = "(The turn ended after the tool result.)";

/**
 * A turn that ended on a tool result, or with only reasoning, would otherwise
 * replay a `tool_result` directly before the next user message. Anthropic
 * models often answer that shape with an empty `end_turn`, so a placeholder
 * assistant message closes the earlier turn. The placeholder only claims there
 * was no reply when the turn has no assistant text at all. Reasoning and
 * activity messages do not count as a separator.
 */
function closeToolResultsBeforeUserMessages(
  messages: readonly AgUiMessage[],
): readonly AgUiMessage[] {
  let changed = false;
  let lastModelRole: AgUiMessage["role"] | undefined;
  let turnHasAssistantText = false;
  const closedMessages: AgUiMessage[] = [];

  for (const message of messages) {
    if (message.role === "user") {
      if (lastModelRole === "tool") {
        changed = true;
        closedMessages.push({
          id: `${message.id}-unanswered-turn`,
          role: "assistant",
          content: turnHasAssistantText
            ? ANSWERED_TURN_PLACEHOLDER
            : UNANSWERED_TURN_PLACEHOLDER,
        });
      }
      turnHasAssistantText = false;
    }
    if (message.role === "assistant" && message.content) {
      turnHasAssistantText = true;
    }
    if (message.role !== "activity" && message.role !== "reasoning") {
      lastModelRole = message.role;
    }
    closedMessages.push(message);
  }

  return changed ? closedMessages : messages;
}

function toModelSeenToolResult(
  content: string,
  toolName: string,
  options: ModelReplayOptions,
) {
  const publicContent = getPublicInAppAgentMcpToolResultContent(content);
  if (publicContent !== content) return publicContent;
  return options.hidesResultMeta(toolName)
    ? toModelVisibleMcpToolResultContent(content)
    : content;
}

function toAgUiToolCall(call: ToolCall) {
  return {
    id: call.id,
    type: "function" as const,
    function: { name: call.name, arguments: call.args },
  };
}

function emptyStep(): Step {
  return { reasoning: [], text: [], toolCalls: [], results: [] };
}

function getString(event: unknown, key: string): string | undefined {
  const value = isRecord(event) ? event[key] : undefined;
  return typeof value === "string" ? value : undefined;
}

function isKnownEventType(type: unknown): type is EventType {
  return Object.values(EventType).some((eventType) => eventType === type);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
