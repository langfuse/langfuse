import { cva, type VariantProps } from "class-variance-authority";
import { CircleAlert, RotateCw } from "@langfuse/icons";

import { Button } from "../Button/Button.pure";

const DEFAULT_MESSAGE = "Couldn't load data";

const containerVariants = cva("max-w-full min-w-0 flex-wrap items-center", {
  variants: {
    size: {
      default:
        "bg-surface-section flex w-full justify-between gap-x-3 gap-y-2 rounded-md px-3 py-2.5 text-sm",
      sm: "inline-flex gap-x-2 gap-y-1 text-xs",
    },
  },
  defaultVariants: {
    size: "default",
  },
});

const contentVariants = cva("flex max-w-full min-w-0 items-start", {
  variants: {
    size: {
      default: "flex-1 basis-40 gap-2",
      sm: "gap-1.5",
    },
  },
  defaultVariants: {
    size: "default",
  },
});

const messageVariants = cva("wrap-break-word", {
  variants: {
    size: {
      default: "text-foreground",
      sm: "text-foreground-secondary",
    },
    hasDescription: {
      true: "font-bold",
      false: "",
    },
  },
  defaultVariants: {
    size: "default",
    hasDescription: false,
  },
});

type InlineErrorStateSize = NonNullable<
  VariantProps<typeof containerVariants>["size"]
>;

type InlineErrorStateRetryProps =
  | {
      /** Renders a Retry button when provided. */
      onRetry: () => void;
      /** Shows a pending spinner on the Retry button and disables it. */
      isRetrying?: boolean;
    }
  | {
      onRetry?: never;
      isRetrying?: never;
    };

type InlineErrorStateProps = {
  /** Short, neutral sentence-case message. Defaults to "Couldn't load data". */
  message?: string;
  /** Optional one-line supporting context shown below the message. */
  description?: string;
  /** "sm" fits table cells and dropdowns; "default" fits cards and panels. */
  size?: InlineErrorStateSize;
} & InlineErrorStateRetryProps;

/**
 * Compact neutral inline error state for background and secondary query failures
 * (table cells, dropdowns, metrics, sub-panels, dashboard tiles).
 */
export function InlineErrorState({
  message = DEFAULT_MESSAGE,
  description,
  size = "default",
  onRetry,
  isRetrying = false,
}: InlineErrorStateProps) {
  return (
    <div role="status" className={containerVariants({ size })}>
      <div className={contentVariants({ size })}>
        {/* One line tall so the icon centers on the first line of the message. */}
        <span className="flex h-lh shrink-0 items-center">
          <CircleAlert
            size={size === "sm" ? "sm" : "base"}
            color="default"
            aria-hidden="true"
          />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p
            className={messageVariants({
              size,
              hasDescription: Boolean(description),
            })}
          >
            {message}
          </p>
          {description ? (
            <p className="text-muted-foreground text-xs wrap-break-word">
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {onRetry ? (
        <div className="shrink-0">
          <Button
            variant="outline"
            size="sm"
            icon={RotateCw}
            text="Retry"
            loading={isRetrying}
            onClick={onRetry}
          />
        </div>
      ) : null}
    </div>
  );
}
