import { CircleAlert, Loader2 } from "@langfuse/icons";
import { type ReactNode } from "react";

import { cn } from "@/src/utils/tailwind";
import type { InAppAgentActivityState } from "@/src/features/in-app-agent/lib/inAppAgentActivity";

const ACTIVITY_LABELS = {
  approval: "Needs your approval",
  running: "Working",
  "failed-unread": "Failed",
  "done-unread": "Finished",
} as const satisfies Record<InAppAgentActivityState, string>;

export function getConversationActivityLabel(
  state: InAppAgentActivityState,
): string {
  return ACTIVITY_LABELS[state];
}

/**
 * Trailing state for one recent-conversation row. Exactly one can show, so the
 * caller's priority order is the design: needs you, then doing, then did.
 */
export function ConversationActivityIndicator({
  state,
}: {
  state: InAppAgentActivityState;
}) {
  const label = ACTIVITY_LABELS[state];

  if (state === "approval") {
    return (
      <ConversationActivityIndicatorSlot label={label}>
        <CircleAlert size="sm" __rawClassName="text-primary-accent " />
      </ConversationActivityIndicatorSlot>
    );
  }

  if (state === "running") {
    return (
      <ConversationActivityIndicatorSlot label={label}>
        <Loader2 size="sm" color="muted" __rawClassName="animate-spin" />
      </ConversationActivityIndicatorSlot>
    );
  }

  return (
    <ConversationActivityIndicatorSlot label={label}>
      <span
        className={cn(
          "size-1.5 rounded-full",
          state === "failed-unread" ? "bg-destructive" : "bg-primary-accent",
        )}
      />
    </ConversationActivityIndicatorSlot>
  );
}

/**
 * Fixed-size box: the dot is half the width of the icons, so without it the
 * column zig-zags. Named here because a bare span cannot carry a label.
 */
function ConversationActivityIndicatorSlot({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      className="flex size-3 shrink-0 items-center justify-center"
    >
      {children}
    </span>
  );
}
