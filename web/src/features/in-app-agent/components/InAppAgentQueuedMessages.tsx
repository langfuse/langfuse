import { X } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

/** A follow-up queued while Halo was answering. Browser-only until it is sent. */
export type InAppAgentQueuedMessage = {
  id: string;
  content: string;
};

/** Follow-ups waiting above the composer; render only with at least one. */
export function InAppAgentQueuedMessages({
  messages,
  isPaused,
  onRemove,
}: {
  messages: readonly InAppAgentQueuedMessage[];
  /** The turn before them did not succeed, so they wait for the next one. */
  isPaused: boolean;
  onRemove: (messageId: string) => void;
}) {
  return (
    <section aria-label="Queued messages" className="px-1 pb-2">
      <p className="text-muted-foreground pb-0.5 text-xs">
        {isPaused
          ? "Queued for after your next message"
          : "Queued for when Halo finishes"}
      </p>
      <ol>
        {messages.map((message) => (
          <li key={message.id} className="flex items-center gap-1">
            <p
              className="text-muted-foreground min-w-0 flex-1 truncate text-sm"
              title={message.content}
            >
              {message.content}
            </p>
            <IconButton
              icon={X}
              label="Remove queued message"
              size="xs"
              onClick={() => {
                onRemove(message.id);
              }}
            />
          </li>
        ))}
      </ol>
    </section>
  );
}
