import { EventType } from "@ag-ui/core";

import { IN_APP_AGENT_TOOL_REJECTION_ERROR_CODE } from "./constants";
import type {
  AgUiEvent,
  AgUiMessage,
  InAppAgentToolApprovalRequest,
} from "./schema";

/** `reason` of a rejection caused by a new message instead of a decision. */
export const IN_APP_AGENT_TOOL_REJECTION_SUPERSEDED_REASON = "superseded";

export type InAppAgentApprovalToolCall = {
  approvalRequest: InAppAgentToolApprovalRequest;
  toolResultContent: string;
  toolError?: string;
};

/**
 * A tool call that waits for approval exists only as an interrupt. Once it is
 * resolved, these events put it in the transcript with its result, so the
 * history never holds an unpaired tool call.
 */
export function buildInAppAgentApprovalToolCallEvents({
  approvalRequest,
  toolResultContent,
  toolError,
}: InAppAgentApprovalToolCall): AgUiEvent[] {
  return [
    {
      type: EventType.TOOL_CALL_START,
      parentMessageId: getApprovalToolCallMessageId(approvalRequest),
      toolCallId: approvalRequest.toolCallId,
      toolCallName: approvalRequest.toolName,
    },
    {
      type: EventType.TOOL_CALL_ARGS,
      toolCallId: approvalRequest.toolCallId,
      delta: serializeInAppAgentToolValue(approvalRequest.args ?? {}),
    },
    {
      type: EventType.TOOL_CALL_END,
      toolCallId: approvalRequest.toolCallId,
    },
    {
      type: EventType.TOOL_CALL_RESULT,
      messageId: getInAppAgentApprovalToolResultMessageId(approvalRequest),
      toolCallId: approvalRequest.toolCallId,
      content: toolResultContent,
      role: "tool",
      ...(toolError ? { error: toolError } : {}),
    },
  ];
}

/** The messages {@link buildInAppAgentApprovalToolCallEvents} replays to. */
export function buildInAppAgentApprovalToolCallMessages({
  approvalRequest,
  toolResultContent,
  toolError,
}: InAppAgentApprovalToolCall): Extract<
  AgUiMessage,
  { role: "assistant" | "tool" }
>[] {
  return [
    {
      id: getApprovalToolCallMessageId(approvalRequest),
      role: "assistant",
      content: "",
      toolCalls: [
        {
          id: approvalRequest.toolCallId,
          type: "function",
          function: {
            name: approvalRequest.toolName,
            arguments: serializeInAppAgentToolValue(approvalRequest.args ?? {}),
          },
        },
      ],
      runId: approvalRequest.runId,
    },
    {
      id: getInAppAgentApprovalToolResultMessageId(approvalRequest),
      role: "tool",
      content: toolResultContent,
      toolCallId: approvalRequest.toolCallId,
      ...(toolError ? { error: toolError } : {}),
    },
  ];
}

/** Outcome of a waiting approval that a new user message replaced. */
export function getSupersededInAppAgentApprovalToolCall(
  approvalRequest: InAppAgentToolApprovalRequest,
): InAppAgentApprovalToolCall {
  return {
    approvalRequest,
    toolResultContent: [
      `The user sent a new message instead of responding to the proposed tool call ${approvalRequest.toolName}.`,
      "The tool call was cancelled and the action was not completed.",
      "Do not retry this tool call or attempt an equivalent action unless the user explicitly requests it.",
    ].join("\n"),
    toolError: JSON.stringify({
      code: IN_APP_AGENT_TOOL_REJECTION_ERROR_CODE,
      reason: IN_APP_AGENT_TOOL_REJECTION_SUPERSEDED_REASON,
      message: "Cancelled by a new message.",
    }),
  };
}

export function getInAppAgentApprovalToolResultMessageId(
  approvalRequest: Pick<InAppAgentToolApprovalRequest, "toolCallId">,
) {
  return `${approvalRequest.toolCallId}-approval-tool-result`;
}

export function serializeInAppAgentToolValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  try {
    return JSON.stringify(value ?? null);
  } catch {
    return String(value);
  }
}

function getApprovalToolCallMessageId(
  approvalRequest: Pick<InAppAgentToolApprovalRequest, "toolCallId">,
) {
  return `${approvalRequest.toolCallId}-approval-tool-call`;
}
