import { useState } from "react";
import { Check, ChevronRight, CircleAlert } from "@langfuse/icons";
import type { InAppAgentTaskNotification } from "@langfuse/shared/in-app-agent";

import { getInAppAgentTaskLabel } from "@/src/features/in-app-agent/lib/backgroundTaskLabels";
import { cn } from "@/src/utils/tailwind";

const STATUS_TEXT: Record<InAppAgentTaskNotification["status"], string> = {
  completed: "finished",
  failed: "failed",
  cancelled: "was cancelled",
  expired: "stopped reporting",
};

/**
 * The message a finished task sends to its conversation, shown as a card
 * instead of a user bubble because Halo, not the user, wrote it.
 */
export function InAppAgentTaskNotificationCard({
  notification,
}: {
  notification: InAppAgentTaskNotification;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const isSuccess = notification.status === "completed";
  const title = `${getInAppAgentTaskLabel(notification.toolName)} ${STATUS_TEXT[notification.status]}`;

  return (
    <div className="border-border text-muted-foreground rounded-lg border px-3 py-2 text-sm">
      <button
        type="button"
        aria-expanded={isOpen}
        className="focus-visible:ring-ring flex w-full items-center gap-1.5 text-left outline-none focus-visible:ring-2"
        onClick={() => {
          setIsOpen((open) => !open);
        }}
      >
        {isSuccess ? (
          <Check size="sm" color="muted" aria-hidden />
        ) : (
          <CircleAlert size="sm" color="destructive" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate" title={title}>
          {title}
        </span>
        <ChevronRight
          aria-hidden="true"
          size="sm"
          color="tertiary"
          __rawClassName={cn("transition-transform", isOpen && "rotate-90")}
        />
      </button>
      {isOpen ? (
        <pre className="ph-no-capture mt-2 max-h-64 overflow-auto text-xs whitespace-pre-wrap">
          {notification.body}
        </pre>
      ) : null}
    </div>
  );
}
