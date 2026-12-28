import { EventType } from "@ag-ui/core";
import { IN_APP_AGENT_TOOL_REJECTION_ERROR_CODE } from "@langfuse/shared/in-app-agent";
import {
  type AgUiEvent,
  type AgUiMessage,
  type InAppAgentToolApprovalRequest,
  type InAppAgentToolInputs,
  type InAppAgentToolWithInputs,
  isInAppAgentToolWithInputs,
} from "@langfuse/shared/in-app-agent";
import { toAgUiToolResultContent } from "@langfuse/shared/in-app-agent/server/toolResults";
import { getToolFailureMessage } from "@langfuse/shared/in-app-agent/server/toolErrors";
import type { AgUiRunAgentInput, ResumeForwardedProps } from "./types";

const MANUAL_TOOL_APPROVAL_REJECTION_MESSAGE =
  "Tool call was not approved by the user.";
const MANUAL_TOOL_APPROVAL_REJECTION_ERROR = JSON.stringify({
  code: IN_APP_AGENT_TOOL_REJECTION_ERROR_CODE,
  message: MANUAL_TOOL_APPROVAL_REJECTION_MESSAGE,
});

/**
 * The approved tool's own entry of the decision's tool inputs, which the tool
 * reads as Mastra's `context.agent.resumeData`.
 */
export type ManualToolApprovalResumeData =
  | InAppAgentToolInputs[InAppAgentToolWithInputs]
  | undefined;

type ExecuteApprovedToolCall = (
  approvalRequest: InAppAgentToolApprovalRequest,
  resumeData: ManualToolApprovalResumeData,
) => Promise<{ result: unknown; modelResult: unknown }>;

export type ManualToolApprovalRunInput = {
  input: AgUiRunAgentInput;
  syntheticEvents: AgUiEvent[];
  toolCallApproval?: {
    toolCallId: string;
    status: "approved" | "rejected";
  };
};

export async function createManualToolApprovalRunInput(params: {
  input: AgUiRunAgentInput;
  executeToolCall: ExecuteApprovedToolCall;
  onApprovedToolCallExecuted?: () => void | Promise<void>;
}): Promise<ManualToolApprovalRunInput> {
  const forwardedProps = getResumeForwardedProps(params.input);

  if (!forwardedProps) {
    return { input: params.input, syntheticEvents: [] };
  }

  const { approved, approvalRequest, toolInputs } =
    forwardedProps.command.resume;
  if (!approved) {
    const assistantMessage =
      createManualToolCallAssistantMessage(approvalRequest);
    const toolResultContent = createToolRejectionResultContent(approvalRequest);
    const toolMessage: AgUiMessage = {
      id: createManualToolResultMessageId(approvalRequest),
      role: "tool",
      content: toolResultContent,
      toolCallId: approvalRequest.toolCallId,
      error: MANUAL_TOOL_APPROVAL_REJECTION_ERROR,
    };

    return {
      input: {
        ...params.input,
        messages: [...params.input.messages, assistantMessage, toolMessage],
        forwardedProps: {},
      },
      syntheticEvents: createManualToolApprovalEvents({
        approvalRequest,
        toolResultContent,
        toolError: MANUAL_TOOL_APPROVAL_REJECTION_ERROR,
      }),
      toolCallApproval: {
        toolCallId: approvalRequest.toolCallId,
        status: "rejected",
      },
    };
  }

  const { toolResult, modelToolResult, toolError } =
    await executeApprovedToolCall({
      approvalRequest,
      resumeData: getToolResumeData(approvalRequest.toolName, toolInputs),
      executeToolCall: params.executeToolCall,
    });
  await params.onApprovedToolCallExecuted?.();
  const assistantMessage =
    createManualToolCallAssistantMessage(approvalRequest);
  // A successful tool call needs no guidance: the assistant tool call plus its
  // tool result already carry the outcome. A failed one's result tells the
  // model how to proceed, and is persisted as sent because later runs replay
  // the persisted result. The UI shows `error` for a failed call.
  const modelToolResultContent = toolError
    ? createToolExecutionErrorResultContent(approvalRequest, toolError)
    : toAgUiToolResultContent(modelToolResult);
  const toolResultContent = toolError
    ? modelToolResultContent
    : serializeToolResultContent(toolResult);
  const toolMessage: AgUiMessage = {
    id: createManualToolResultMessageId(approvalRequest),
    role: "tool",
    content: modelToolResultContent,
    toolCallId: approvalRequest.toolCallId,
    ...(toolError ? { error: toolError } : {}),
  };
  const syntheticEvents = createManualToolApprovalEvents({
    approvalRequest,
    toolResultContent,
    toolError,
  });

  return {
    input: {
      ...params.input,
      messages: [...params.input.messages, assistantMessage, toolMessage],
      forwardedProps: {},
    },
    syntheticEvents,
    toolCallApproval: {
      toolCallId: approvalRequest.toolCallId,
      status: "approved",
    },
  };
}

/**
 * Approval-outcome guidance travels in the tool result rather than the system
 * prompt, which stays identical across runs so its prompt cache holds.
 */
function createToolRejectionResultContent(
  approvalRequest: InAppAgentToolApprovalRequest,
) {
  return [
    `The user declined the proposed tool call ${approvalRequest.toolName}.`,
    "The action was not completed.",
    "Do not retry this tool call or attempt an equivalent action unless the user explicitly requests it.",
    "Briefly acknowledge that the action was not completed and ask the user how they would like to continue.",
  ].join("\n");
}

async function executeApprovedToolCall(params: {
  approvalRequest: InAppAgentToolApprovalRequest;
  resumeData: ManualToolApprovalResumeData;
  executeToolCall: ExecuteApprovedToolCall;
}): Promise<{
  toolResult: unknown;
  modelToolResult: unknown;
  toolError?: string;
}> {
  try {
    const { result, modelResult } = await params.executeToolCall(
      params.approvalRequest,
      params.resumeData,
    );

    return {
      toolResult: result,
      modelToolResult: modelResult,
      toolError: getToolFailureMessage(undefined, result),
    };
  } catch (error) {
    const toolError = formatToolExecutionError(error);

    return { toolResult: toolError, modelToolResult: toolError, toolError };
  }
}

function getToolResumeData(
  toolName: string,
  toolInputs: InAppAgentToolInputs | undefined,
): ManualToolApprovalResumeData {
  return isInAppAgentToolWithInputs(toolName)
    ? toolInputs?.[toolName]
    : undefined;
}

function getResumeForwardedProps(
  input: AgUiRunAgentInput,
): ResumeForwardedProps | undefined {
  const forwardedProps = input.forwardedProps as
    | ResumeForwardedProps
    | undefined;

  if (!forwardedProps?.command?.resume) {
    return undefined;
  }

  return forwardedProps;
}

function createManualToolCallAssistantMessage(
  approvalRequest: InAppAgentToolApprovalRequest,
): AgUiMessage {
  return {
    id: createManualToolCallParentMessageId(approvalRequest),
    role: "assistant",
    content: "",
    toolCalls: [
      {
        id: approvalRequest.toolCallId,
        type: "function",
        function: {
          name: approvalRequest.toolName,
          arguments: serializeToolCallArgs(approvalRequest.args),
        },
      },
    ],
    runId: approvalRequest.runId,
  };
}

function createToolExecutionErrorResultContent(
  approvalRequest: InAppAgentToolApprovalRequest,
  toolError: string,
) {
  return [
    `The approved tool call ${approvalRequest.toolName} failed during execution.`,
    `Rejected arguments: ${serializeToolCallArgs(approvalRequest.args)}`,
    `Tool error: ${toolError}`,
    "Do not call the same tool again with identical arguments.",
    "Correct the arguments based on the tool error and retry only if a valid correction is clear. If you cannot infer a valid correction, ask the user for clarification or explain why the action could not be completed.",
  ].join("\n");
}

function createManualToolApprovalEvents(params: {
  approvalRequest: InAppAgentToolApprovalRequest;
  toolResultContent: string;
  toolError?: string;
}): AgUiEvent[] {
  const { approvalRequest } = params;
  const args = serializeToolCallArgs(approvalRequest.args);

  return [
    {
      type: EventType.TOOL_CALL_START,
      parentMessageId: createManualToolCallParentMessageId(approvalRequest),
      toolCallId: approvalRequest.toolCallId,
      toolCallName: approvalRequest.toolName,
    },
    {
      type: EventType.TOOL_CALL_ARGS,
      toolCallId: approvalRequest.toolCallId,
      delta: args,
    },
    {
      type: EventType.TOOL_CALL_END,
      toolCallId: approvalRequest.toolCallId,
    },
    {
      type: EventType.TOOL_CALL_RESULT,
      messageId: createManualToolResultMessageId(approvalRequest),
      toolCallId: approvalRequest.toolCallId,
      content: params.toolResultContent,
      role: "tool",
      ...(params.toolError ? { error: params.toolError } : {}),
    },
  ];
}

function formatToolExecutionError(error: unknown) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  if (typeof error === "string" && error) {
    return error;
  }

  return "Tool execution failed.";
}

function createManualToolCallParentMessageId(
  approvalRequest: InAppAgentToolApprovalRequest,
) {
  return `${approvalRequest.toolCallId}-approval-tool-call`;
}

function createManualToolResultMessageId(
  approvalRequest: Pick<InAppAgentToolApprovalRequest, "toolCallId">,
) {
  return `${approvalRequest.toolCallId}-approval-tool-result`;
}

/**
 * Tool calls whose result an approval decision fed to the model as text:
 * earlier ones replayed in the input, plus the one this run resumes.
 */
export function getApprovalDecisionToolCallIds(
  input: AgUiRunAgentInput,
): Set<string> {
  const toolCallIds = new Set<string>();
  for (const message of input.messages) {
    if (
      message.role === "tool" &&
      message.id === createManualToolResultMessageId(message)
    ) {
      toolCallIds.add(message.toolCallId);
    }
  }
  const resumedToolCallId =
    getResumeForwardedProps(input)?.command.resume.approvalRequest.toolCallId;
  if (resumedToolCallId) toolCallIds.add(resumedToolCallId);
  return toolCallIds;
}

function serializeToolCallArgs(args: unknown) {
  return serializeToolResultContent(args ?? {});
}

function serializeToolResultContent(value: unknown) {
  if (typeof value === "string") {
    return value;
  }

  try {
    return JSON.stringify(value ?? null);
  } catch {
    return String(value);
  }
}
