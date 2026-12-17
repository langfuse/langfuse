import { Pencil, X } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

/** A follow-up typed while Halo was answering. Browser-only until it is sent. */
export type InAppAgentQueuedMessage = {
  id: string;
  content: string;
};

/** Follow-ups waiting above the composer; render only with at least one. */
export function InAppAgentQueuedMessages({
  messages,
  isPaused,
  onEdit,
  onRemove,
}: {
  messages: readonly InAppAgentQueuedMessage[];
  /** The turn before them did not succeed, so they wait for the next one. */
  isPaused: boolean;
  onEdit: (message: InAppAgentQueuedMessage) => void;
  onRemove: (messageId: string) => void;
}) {
  return (
    <section
      aria-label="Queued messages"
      // Inset so it tucks behind the composer's top edge.
      className="border-border-contrast bg-muted/50 mx-3 flex flex-col rounded-t-xl border border-b-0 px-2 pt-1.5 pb-2"
    >
      <p className="text-muted-foreground px-1.5 pb-0.5 text-xs">
        {isPaused
          ? "Queued for after your next message"
          : "Queued for when Halo finishes"}
      </p>
      <ol>
        {messages.map((message) => (
          <li
            key={message.id}
            className="hover:bg-muted flex items-center gap-1 rounded-md py-0.5 pr-0.5 pl-1.5"
          >
            <p
              className="min-w-0 flex-1 truncate text-sm"
              title={message.content}
            >
              {message.content}
            </p>
            <IconButton
              icon={Pencil}
              label="Edit queued message"
              size="sm"
              onClick={() => {
                onEdit(message);
              }}
            />
            <IconButton
              icon={X}
              label="Remove queued message"
              size="sm"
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
