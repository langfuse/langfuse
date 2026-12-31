import { AbstractAgent, type RunAgentInput } from "@ag-ui/client";
import { EventType, type BaseEvent, type Message } from "@ag-ui/core";
import { Observable } from "rxjs";

import {
  AgUiMessageSchema,
  InAppAgentRunStatus,
  type AgUiContext,
  type AgUiMessage,
} from "@langfuse/shared/in-app-agent";
import {
  InAppAgentWatchFrameSchema,
  type InAppAgentWatchFrame,
} from "../watchFrames";

import { env } from "@/src/env.mjs";
import { parseSSEBuffer } from "@/src/hooks/useSSEDashboardQuery";
import { BackgroundExecutionConnectionError } from "./backgroundExecutionErrors";

export type InAppAgentRunStatusUpdate = Extract<
  InAppAgentWatchFrame,
  { type: "status" }
>;

/** Where a streamed tool result carries its persisted `error` field. */
export const IN_APP_AGENT_TOOL_ERROR_METADATA_KEY = "langfuse.toolError";

const WATCH_RECONNECT_ATTEMPTS = 5;
const WATCH_RECONNECT_BASE_DELAY_MS = 500;

class InvalidWatchFrameError extends BackgroundExecutionConnectionError {
  constructor() {
    super("Assistant watch returned an invalid frame", { retryable: false });
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timeout = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timeout);
        resolve();
      },
      { once: true },
    );
  });
}

type StartRunFn = (params: {
  message: string;
  context: AgUiContext;
}) => Promise<{ runId: string }>;

type RunFramingState = {
  openRunId: string | null;
  openTextMessageIds: Set<string>;
  openReasoningMessageIds: Set<string>;
  openReasoningSpanIds: Set<string>;
  openToolCallIds: Set<string>;
  openStepNames: Set<string>;
  openSubagentRunIds: Set<string>;
};

function createRunFramingState(): RunFramingState {
  return {
    openRunId: null,
    openTextMessageIds: new Set(),
    openReasoningMessageIds: new Set(),
    openReasoningSpanIds: new Set(),
    openToolCallIds: new Set(),
    openStepNames: new Set(),
    openSubagentRunIds: new Set(),
  };
}

function eventField(
  event: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = event[key];
  return typeof value === "string" ? value : undefined;
}

function clearOpenProtocolUnits(framing: RunFramingState): void {
  framing.openTextMessageIds.clear();
  framing.openReasoningMessageIds.clear();
  framing.openReasoningSpanIds.clear();
  framing.openToolCallIds.clear();
  framing.openStepNames.clear();
  framing.openSubagentRunIds.clear();
}

function trackOpenProtocolUnit(
  event: Record<string, unknown>,
  framing: RunFramingState,
): void {
  switch (event.type) {
    case EventType.TEXT_MESSAGE_START: {
      const messageId = eventField(event, "messageId");
      if (messageId) {
        framing.openTextMessageIds.add(messageId);
      }
      break;
    }
    case EventType.TEXT_MESSAGE_END: {
      const messageId = eventField(event, "messageId");
      if (messageId) {
        framing.openTextMessageIds.delete(messageId);
      }
      break;
    }
    case EventType.REASONING_MESSAGE_START: {
      const messageId = eventField(event, "messageId");
      if (messageId) {
        framing.openReasoningMessageIds.add(messageId);
      }
      break;
    }
    case EventType.REASONING_MESSAGE_END: {
      const messageId = eventField(event, "messageId");
      if (messageId) {
        framing.openReasoningMessageIds.delete(messageId);
      }
      break;
    }
    case EventType.REASONING_START: {
      const messageId = eventField(event, "messageId");
      if (messageId) {
        framing.openReasoningSpanIds.add(messageId);
      }
      break;
    }
    case EventType.REASONING_END: {
      const messageId = eventField(event, "messageId");
      if (messageId) {
        framing.openReasoningSpanIds.delete(messageId);
      }
      break;
    }
    case EventType.TOOL_CALL_START: {
      const toolCallId = eventField(event, "toolCallId");
      if (toolCallId) {
        framing.openToolCallIds.add(toolCallId);
      }
      break;
    }
    case EventType.TOOL_CALL_END: {
      const toolCallId = eventField(event, "toolCallId");
      if (toolCallId) {
        framing.openToolCallIds.delete(toolCallId);
      }
      break;
    }
    case EventType.STEP_STARTED: {
      const stepName = eventField(event, "stepName");
      if (stepName) {
        framing.openStepNames.add(stepName);
      }
      break;
    }
    case EventType.STEP_FINISHED: {
      const stepName = eventField(event, "stepName");
      if (stepName) {
        framing.openStepNames.delete(stepName);
      }
      break;
    }
    case EventType.SUBAGENT_STARTED: {
      const subagentRunId = eventField(event, "subagentRunId");
      if (subagentRunId) {
        framing.openSubagentRunIds.add(subagentRunId);
      }
      break;
    }
    case EventType.SUBAGENT_FINISHED:
    case EventType.SUBAGENT_ERROR: {
      const subagentRunId = eventField(event, "subagentRunId");
      if (subagentRunId) {
        framing.openSubagentRunIds.delete(subagentRunId);
      }
      break;
    }
    default:
      break;
  }
}

function emitClosingEventsForOpenProtocolUnits(
  subscriber: { next: (event: BaseEvent) => void },
  framing: RunFramingState,
): void {
  for (const messageId of framing.openReasoningMessageIds) {
    subscriber.next({
      type: EventType.REASONING_MESSAGE_END,
      messageId,
    } as BaseEvent);
  }
  for (const messageId of framing.openReasoningSpanIds) {
    subscriber.next({
      type: EventType.REASONING_END,
      messageId,
    } as BaseEvent);
  }
  for (const messageId of framing.openTextMessageIds) {
    subscriber.next({
      type: EventType.TEXT_MESSAGE_END,
      messageId,
    } as BaseEvent);
  }
  for (const toolCallId of framing.openToolCallIds) {
    subscriber.next({
      type: EventType.TOOL_CALL_END,
      toolCallId,
    } as BaseEvent);
  }
  for (const stepName of framing.openStepNames) {
    subscriber.next({
      type: EventType.STEP_FINISHED,
      stepName,
    } as BaseEvent);
  }
  for (const subagentRunId of framing.openSubagentRunIds) {
    subscriber.next({
      type: EventType.SUBAGENT_FINISHED,
      subagentRunId,
    } as BaseEvent);
  }
  clearOpenProtocolUnits(framing);
}

// AG-UI transport backed by a tRPC start mutation and persisted event tail.
export class InAppAgentBackgroundClient extends AbstractAgent {
  private readonly projectId: string;
  private readonly conversationId: string;
  private readonly startRun: StartRunFn;
  private onStatus?: (status: InAppAgentRunStatusUpdate) => void;
  private onCursor?: (cursor: number) => void;
  private cursor: number;
  private abortController = new AbortController();

  constructor(config: {
    projectId: string;
    conversationId: string;
    /** High-water `sequenceNumber` of the hydrated history. */
    cursor: number;
    startRun: StartRunFn;
    onStatus?: (status: InAppAgentRunStatusUpdate) => void;
    threadId?: string;
    initialMessages?: AgUiMessage[];
  }) {
    super({
      threadId: config.threadId,
      initialMessages: config.initialMessages
        ? toAgentMessages(config.initialMessages)
        : undefined,
    });

    this.projectId = config.projectId;
    this.conversationId = config.conversationId;
    this.cursor = config.cursor;
    this.startRun = config.startRun;
    this.onStatus = config.onStatus;
  }

  run(input: RunAgentInput): Observable<BaseEvent> {
    return new Observable<BaseEvent>((subscriber) => {
      const controller = this.resetAbortController();

      const message = getLastUserMessageContent(input.messages);

      if (!message) {
        subscriber.error(new Error("A user message is required"));
        return;
      }

      this.startRun({
        message,
        context: input.context,
      })
        .then(({ runId }) => {
          this.onStatus?.({
            type: "status",
            runId,
            status: InAppAgentRunStatus.QUEUED,
            errorCode: null,
            cancelRequested: false,
          });
          return this.streamWithReconnects(subscriber, controller.signal);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) {
            subscriber.complete();
            return;
          }
          subscriber.error(error);
        });

      return () => {
        controller.abort();
      };
    });
  }

  connect(): Observable<BaseEvent> {
    return new Observable<BaseEvent>((subscriber) => {
      const controller = this.resetAbortController();

      this.streamWithReconnects(subscriber, controller.signal).catch(
        (error: unknown) => {
          if (controller.signal.aborted) {
            subscriber.complete();
            return;
          }
          subscriber.error(error);
        },
      );

      return () => {
        controller.abort();
      };
    });
  }

  // Stop observing without cancelling the server run.
  abortRun(): void {
    this.abortController.abort();
    super.abortRun();
  }

  setPersistedMessages(messages: AgUiMessage[]): void {
    super.setMessages(toAgentMessages(messages));
  }

  // Hydration must set messages and cursor from the same persisted snapshot.
  setCursor(cursor: number): void {
    this.cursor = cursor;
  }

  setStatusListener(
    listener?: (status: InAppAgentRunStatusUpdate) => void,
  ): void {
    this.onStatus = listener;
  }

  setCursorListener(listener?: (cursor: number) => void): void {
    this.onCursor = listener;
  }

  private resetAbortController(): AbortController {
    this.abortController.abort();
    this.abortController = new AbortController();
    return this.abortController;
  }

  private async streamWithReconnects(
    subscriber: {
      next: (event: BaseEvent) => void;
      complete: () => void;
    },
    signal: AbortSignal,
  ): Promise<void> {
    let consecutiveFailures = 0;
    let consecutiveQuietConnections = 0;
    const runFraming: RunFramingState = createRunFramingState();

    while (!signal.aborted) {
      const cursorBeforeRequest = this.cursor;
      let sawDoneFrame: boolean;

      try {
        sawDoneFrame = await this.streamOnce(subscriber, signal, runFraming);
      } catch (error) {
        if (signal.aborted) {
          break;
        }

        if (
          error instanceof BackgroundExecutionConnectionError &&
          !error.retryable
        ) {
          throw error;
        }

        consecutiveFailures += 1;

        // Give up only once retrying has stopped looking like a blip;
        // the run itself keeps executing regardless of the browser.
        if (consecutiveFailures > WATCH_RECONNECT_ATTEMPTS) {
          throw new BackgroundExecutionConnectionError(getErrorMessage(error), {
            retryable: true,
            cause: error,
          });
        }

        await sleep(
          WATCH_RECONNECT_BASE_DELAY_MS * consecutiveFailures,
          signal,
        );
        continue;
      }

      if (sawDoneFrame) {
        subscriber.complete();
        return;
      }

      consecutiveFailures = 0;

      if (this.cursor !== cursorBeforeRequest) {
        consecutiveQuietConnections = 0;
        continue;
      }

      consecutiveQuietConnections += 1;
      await sleep(
        WATCH_RECONNECT_BASE_DELAY_MS *
          Math.min(consecutiveQuietConnections, WATCH_RECONNECT_ATTEMPTS),
        signal,
      );
    }

    subscriber.complete();
  }

  /** Returns whether the server signalled that there is nothing left to watch. */
  private async streamOnce(
    subscriber: { next: (event: BaseEvent) => void },
    signal: AbortSignal,
    runFraming: RunFramingState,
  ): Promise<boolean> {
    const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";
    const url = new URL(
      `${basePath}/api/in-app-agent/watch`,
      window.location.origin,
    );
    url.searchParams.set("projectId", this.projectId);
    url.searchParams.set("conversationId", this.conversationId);
    url.searchParams.set("cursor", String(this.cursor));
    if (runFraming.openRunId) {
      url.searchParams.set("openRunId", runFraming.openRunId);
    }

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "text/event-stream" },
      signal,
    });

    if (!response.ok) {
      const message = await readErrorMessage(response);
      if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 429
      ) {
        throw new BackgroundExecutionConnectionError(message, {
          retryable: false,
        });
      }
      throw new Error(message);
    }

    const reader = response.body?.getReader();

    if (!reader) {
      throw new Error("The Halo stream is unavailable");
    }

    const decoder = new TextDecoder();
    let buffer = "";

    while (!signal.aborted) {
      const { done, value } = await reader.read();

      if (done) {
        return false;
      }

      buffer += decoder.decode(value, { stream: true });
      const { events, remaining } = parseSSEBuffer(buffer);
      buffer = remaining;

      for (const sseEvent of events) {
        let payload: unknown;
        try {
          payload = JSON.parse(sseEvent.data) as unknown;
        } catch {
          throw new InvalidWatchFrameError();
        }
        const frame = InAppAgentWatchFrameSchema.safeParse(payload);

        if (!frame.success) {
          throw new InvalidWatchFrameError();
        }

        if (frame.data.type === "done") {
          return true;
        }

        if (frame.data.type === "status") {
          // Run status is not an AG-UI event; it drives the drawer's own
          // "working" / failure rendering.
          this.onStatus?.(frame.data);
          continue;
        }

        if (frame.data.type === "error") {
          // A server-side tail failure, not a run failure. Reconnecting with
          // the cursor is the correct response.
          throw new Error(frame.data.message);
        }

        let event = frame.data.event;
        if (
          event.type === EventType.TOOL_CALL_RESULT &&
          typeof event.error === "string"
        ) {
          const { error, ...toolResult } = event;
          const metadata = toolResult.metadata;
          if (
            metadata !== undefined &&
            (!metadata ||
              typeof metadata !== "object" ||
              Array.isArray(metadata))
          ) {
            throw new InvalidWatchFrameError();
          }
          // The persisted error is an application field. AG-UI preserves
          // namespaced metadata through its protocol enforcement boundary.
          event = {
            ...toolResult,
            metadata: {
              ...metadata,
              [IN_APP_AGENT_TOOL_ERROR_METADATA_KEY]: error,
            },
          };
        }

        if (
          event.type === EventType.RUN_STARTED &&
          typeof event.runId === "string"
        ) {
          runFraming.openRunId = event.runId;
        } else if (
          (event.type === EventType.RUN_FINISHED ||
            event.type === EventType.RUN_ERROR) &&
          event.runId === runFraming.openRunId
        ) {
          runFraming.openRunId = null;
        }

        this.cursor = frame.data.sequenceNumber;
        this.onCursor?.(this.cursor);
        if (
          (event.type === EventType.REASONING_START ||
            event.type === EventType.REASONING_END) &&
          event.messageId === undefined
        ) {
          // Historical span markers lack IDs. The REASONING_MESSAGE_* events
          // carry the transcript and loading state independently of these spans.
          continue;
        }
        if (event.type === EventType.RUN_STARTED) {
          clearOpenProtocolUnits(runFraming);
        }
        if (event.type === EventType.RUN_FINISHED) {
          // Close explicit START units that the persist/cancel path left open.
          // CHUNK streams are closed by the AG-UI client transform.
          emitClosingEventsForOpenProtocolUnits(subscriber, runFraming);
        } else {
          trackOpenProtocolUnit(event, runFraming);
        }
        subscriber.next(event as unknown as BaseEvent);
      }
    }

    return false;
  }
}

/**
 * A streamed tool message keeps its error in metadata, which the transcript
 * schema drops. Moving it back to `error` lets live tool messages read like
 * hydrated ones, so a denied or failed call shows its error rather than the
 * model-facing content.
 */
export function withToolErrorFromMetadata(message: unknown): unknown {
  if (
    typeof message !== "object" ||
    message === null ||
    !("role" in message) ||
    message.role !== "tool" ||
    ("error" in message && message.error !== undefined) ||
    !("metadata" in message) ||
    typeof message.metadata !== "object" ||
    message.metadata === null
  ) {
    return message;
  }

  const error: unknown = (message.metadata as Record<string, unknown>)[
    IN_APP_AGENT_TOOL_ERROR_METADATA_KEY
  ];
  return typeof error === "string" ? { ...message, error } : message;
}

function toAgentMessages(messages: AgUiMessage[]): Message[] {
  // The native Message type omits legacy binary shapes in historical rows,
  // including id-only attachments unsupported by its compatibility middleware.
  // Preserve the validated transcript bytes here; Halo only creates text input.
  return messages.map((message) =>
    AgUiMessageSchema.parse(message),
  ) as Message[];
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Assistant watch connection failed";
}

function getLastUserMessageContent(
  messages: readonly Message[],
): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];

    if (message?.role === "user" && typeof message.content === "string") {
      return message.content;
    }
  }

  return undefined;
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();

    if (
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
    ) {
      return body.error;
    }
  } catch {
    // Fall through to the generic message below.
  }

  return "Halo is unavailable right now";
}
