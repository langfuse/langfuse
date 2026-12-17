import { cva } from "class-variance-authority";
import { X } from "@langfuse/icons";
import { useRef } from "react";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";

const launchStatusVariants = cva(
  "bg-light-blue text-foreground inline-flex max-w-full items-center gap-2 rounded-md px-2.5 text-xs",
  {
    variants: {
      size: {
        default: "min-h-8 py-1.5",
        sm: "min-h-7 py-1",
      },
    },
    defaultVariants: {
      size: "default",
    },
  },
);

type ExperimentLaunchStatusProps = {
  label: string;
  href?: string;
  linkText?: string;
  size?: "default" | "sm";
  onDismiss: () => void;
  onPauseReset?: () => void;
  onResumeReset?: () => void;
};

export function ExperimentLaunchStatus({
  label,
  href,
  linkText = "View",
  size = "default",
  onDismiss,
  onPauseReset,
  onResumeReset,
}: ExperimentLaunchStatusProps) {
  const isPointerOverRef = useRef(false);
  const isChildFocusedRef = useRef(false);

  return (
    <div
      role="status"
      className={launchStatusVariants({ size })}
      onMouseEnter={() => {
        isPointerOverRef.current = true;
        onPauseReset?.();
      }}
      onMouseLeave={() => {
        if (!isPointerOverRef.current) return;
        isPointerOverRef.current = false;
        if (!isChildFocusedRef.current) {
          onResumeReset?.();
        }
      }}
      onFocus={(event) => {
        if (event.target !== event.currentTarget) {
          isChildFocusedRef.current = true;
          onPauseReset?.();
        }
      }}
      onBlur={(event) => {
        if (!isChildFocusedRef.current) return;
        const nextFocused = event.relatedTarget;
        const staysOnChild =
          nextFocused instanceof Node &&
          nextFocused !== event.currentTarget &&
          event.currentTarget.contains(nextFocused);
        if (!staysOnChild) {
          isChildFocusedRef.current = false;
          if (!isPointerOverRef.current) {
            onResumeReset?.();
          }
        }
      }}
    >
      <Spinner size="xs" variant="muted" />
      <span className="whitespace-nowrap">{label}</span>
      {href ? <InlineButton text={linkText} href={href} /> : null}
      <IconButton
        icon={X}
        label="Dismiss"
        size="xs"
        variant="plain"
        onClick={onDismiss}
      />
    </div>
  );
}
