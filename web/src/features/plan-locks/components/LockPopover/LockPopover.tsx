import { type ReactElement, type ReactNode, useState } from "react";

import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";

type LockPopoverProps = {
  /** What the popover shows, usually a LockMessage. */
  message: ReactElement;
  /** The locked control. */
  children: ReactNode;
};

/** Shows a lock's message beside a locked control, on hover, keyboard focus or a click or tap. */
export function LockPopover({ message, children }: LockPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <ControlledHoverCard
      open={isOpen}
      onOpenChange={setIsOpen}
      openDelay={200}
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
