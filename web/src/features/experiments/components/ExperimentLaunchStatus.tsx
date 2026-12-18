import { cva } from "class-variance-authority";
import { Check, X } from "@langfuse/icons";
import { type Ref, useRef } from "react";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";

const launchStatusVariants = cva(
  "bg-light-blue text-foreground focus-visible:ring-foreground/20 inline-flex max-w-full min-w-0 items-center rounded-md text-xs focus:outline-hidden focus-visible:ring-3",
  {
    variants: {
      size: {
        default: "min-h-8 gap-2 px-2.5 py-1.5",
        sm: "min-h-7 gap-1.5 px-2 py-0.5",
      },
    },
    defaultVariants: {
      size: "default",
    },
  },
);

type ExperimentLaunchStatusProps = {
  ref?: Ref<HTMLDivElement>;
  label: string;
  title?: string;
  href?: string;
  linkText?: string;
  isPending?: boolean;
  size?: "default" | "sm";
  onDismiss: () => void;
  onPauseReset?: () => void;
  onResumeReset?: () => void;
};

export function ExperimentLaunchStatus({
  ref,
  label,
  title,
  href,
  linkText = "View experiment",
  isPending = true,
  size = "default",
  onDismiss,
  onPauseReset,
  onResumeReset,
}: ExperimentLaunchStatusProps) {
  const isPointerOverRef = useRef(false);
  const isChildFocusedRef = useRef(false);
  const hasExpandedLabel = Boolean(title && title !== label);

  return (
    <div
      ref={ref}
      role="status"
      aria-label={hasExpandedLabel ? title : undefined}
      tabIndex={-1}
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
      <span className="inline-flex shrink-0 items-center">
        {isPending ? (
          <Spinner size="xs" variant="muted" />
        ) : (
          <Check size="sm" color="muted" aria-hidden />
        )}
      </span>
      <span className="min-w-0 truncate" title={title ?? label}>
        {hasExpandedLabel ? (
          <>
            <span aria-hidden="true">{label}</span>
            <span className="sr-only">{title}</span>
          </>
        ) : (
          label
        )}
      </span>
      {href ? (
        <span className="inline-flex shrink-0 items-center">
          <InlineButton text={linkText} href={href} />
        </span>
      ) : null}
      <span className="inline-flex shrink-0 items-center">
        <IconButton
          icon={X}
          label="Dismiss"
          size="xs"
          variant="plain"
          onClick={onDismiss}
        />
      </span>
    </div>
  );
}
