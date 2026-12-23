import { useState } from "react";
import { ChevronRight, X } from "@langfuse/icons";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { cn } from "@/src/utils/tailwind";
import { parseInAppAgentTaskNotification } from "@langfuse/shared/in-app-agent";
import { getInAppAgentTaskLabel } from "@/src/features/in-app-agent/lib/backgroundTaskLabels";

/** A follow-up queued while Halo was answering, not yet sent. */
export type InAppAgentQueuedMessage = {
  id: string;
  content: string;
};

/**
 * Follow-ups waiting above the composer; render only with at least one. Two or
 * more collapse behind their count until opened.
 */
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
  const [isOpen, setIsOpen] = useState(false);
  const isCollapsible = messages.length > 1;
  const subject = isCollapsible
    ? `${messages.length} messages queued`
    : "Queued";
  const label = `${subject} for ${isPaused ? "after your next message" : "when Halo finishes"}`;

  return (
    <section aria-label="Queued messages" className="ph-no-capture pb-2">
      {isCollapsible ? (
        <button
          type="button"
          aria-expanded={isOpen}
          className="text-muted-foreground focus-visible:ring-ring flex items-center gap-1 pb-0.5 text-xs outline-none focus-visible:ring-2"
          onClick={() => {
            setIsOpen((open) => !open);
          }}
        >
          <ChevronRight
            aria-hidden="true"
            size="sm"
            color="tertiary"
            __rawClassName={cn("transition-transform", isOpen && "rotate-90")}
          />
          {label}
        </button>
      ) : (
        <p className="text-muted-foreground pb-0.5 text-xs">{label}</p>
      )}
      {!isCollapsible || isOpen ? (
        <ol>
          {messages.map((message) => (
            <li key={message.id} className="flex items-center gap-1">
              <p
                className="text-muted-foreground min-w-0 flex-1 truncate text-sm"
                title={message.content}
              >
                {getQueuedMessageText(message.content)}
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
      ) : null}
    </section>
  );
}

/** A task's report reads as what it is; the user's own messages as typed. */
function getQueuedMessageText(content: string) {
  const notification = parseInAppAgentTaskNotification(content);
  return notification
    ? `Result of ${getInAppAgentTaskLabel(notification.toolName).toLowerCase()}`
    : content;
}
