import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";

type LockPopoverProps = {
  /** What the popover shows, usually a LockMessage. */
  message: ReactElement;
  /** The locked control. */
  children: ReactNode;
  /** Called once, after the message first stays open long enough to read. */
  onAfterRead: () => void;
};

/**
 * How long the message stays open before it counts as read.
 * @internal
 */
export const READ_DELAY_MS = 500;

/** How long the message stays after the pointer leaves; a read waits it out, so a brief hover doesn't count. */
const CLOSE_DELAY_MS = 300;

/** Shows a lock's message beside a locked control, on hover, keyboard focus or a click or tap. */
export function LockPopover({
  message,
  children,
  onAfterRead,
}: LockPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  // The reporter that was last called: a new one (the lock's state changed, say from a role lock to a plan lock)
  // counts its first read too.
  const lastReporter = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!isOpen || lastReporter.current === onAfterRead) return;
    const timer = setTimeout(() => {
      lastReporter.current = onAfterRead;
      onAfterRead();
    }, READ_DELAY_MS + CLOSE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isOpen, onAfterRead]);
  return (
    <ControlledHoverCard
      open={isOpen}
      onOpenChange={setIsOpen}
      openDelay={200}
      closeDelay={CLOSE_DELAY_MS}
      content={message}
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps({ onClick: () => setIsOpen(true) })}
          tabIndex={0}
          className="inline-flex"
        >
          {/* A disabled control swallows clicks, so the wrapper takes them. */}
          <span className="pointer-events-none inline-flex">{children}</span>
        </span>
      )}
    </ControlledHoverCard>
  );
}
