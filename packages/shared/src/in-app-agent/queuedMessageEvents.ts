import { EventType } from "@ag-ui/core";
import { z } from "zod";

import {
  AgUiContextSchema,
  type AgUiCustomEvent,
  type AgUiEvent,
} from "./schema";

/**
 * Follow-ups queued behind an active run live in the append-only event stream.
 * Transcript and replay builders skip custom events, so a queued message only
 * becomes part of the conversation once a run starts with it.
 */
export const IN_APP_AGENT_QUEUED_MESSAGE_EVENT_NAME = "langfuse_queued_message";

export const IN_APP_AGENT_QUEUED_MESSAGE_REMOVED_EVENT_NAME =
  "langfuse_queued_message_removed";

const InAppAgentQueuedMessageSchema = z.object({
  /** Also the user message id of the run it becomes. */
  id: z.string().min(1),
  content: z.string().min(1),
  /** Context sanitized when the message was queued. */
  context: z.array(AgUiContextSchema),
});

export type InAppAgentQueuedMessage = z.infer<
  typeof InAppAgentQueuedMessageSchema
>;

const RemovedQueuedMessageSchema = z.object({ id: z.string().min(1) });

const RunStartedMessagesSchema = z.object({
  input: z.object({ messages: z.array(z.object({ id: z.string() })) }),
});

export function buildInAppAgentQueuedMessageEvent(
  message: InAppAgentQueuedMessage,
): AgUiCustomEvent {
  return {
    type: EventType.CUSTOM,
    name: IN_APP_AGENT_QUEUED_MESSAGE_EVENT_NAME,
    value: message,
  };
}

export function buildInAppAgentQueuedMessageRemovedEvent(
  messageId: string,
): AgUiCustomEvent {
  return {
    type: EventType.CUSTOM,
    name: IN_APP_AGENT_QUEUED_MESSAGE_REMOVED_EVENT_NAME,
    value: { id: messageId },
  };
}

/**
 * Follow-ups still waiting, oldest first: queued, not removed, and not yet
 * the user message of a started run.
 */
export function getPendingInAppAgentQueuedMessages(
  events: Iterable<AgUiEvent>,
): InAppAgentQueuedMessage[] {
  const pending = new Map<string, InAppAgentQueuedMessage>();

  for (const event of events) {
    if (event.type === EventType.RUN_STARTED) {
      const started = RunStartedMessagesSchema.safeParse(event);
      for (const message of started.success
        ? started.data.input.messages
        : []) {
        pending.delete(message.id);
      }
      continue;
    }
    if (event.type !== EventType.CUSTOM) {
      continue;
    }
    if (event.name === IN_APP_AGENT_QUEUED_MESSAGE_EVENT_NAME) {
      const queued = InAppAgentQueuedMessageSchema.safeParse(event.value);
      if (queued.success) {
        pending.set(queued.data.id, queued.data);
      }
    } else if (event.name === IN_APP_AGENT_QUEUED_MESSAGE_REMOVED_EVENT_NAME) {
      const removed = RemovedQueuedMessageSchema.safeParse(event.value);
      if (removed.success) {
        pending.delete(removed.data.id);
      }
    }
  }

  return [...pending.values()];
}
