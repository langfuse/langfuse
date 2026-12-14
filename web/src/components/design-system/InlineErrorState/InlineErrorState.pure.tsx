import { clsx } from "clsx";
import { CircleAlert, RotateCw } from "@langfuse/icons";

import { Button } from "../Button/Button.pure";

const DEFAULT_MESSAGE = "Couldn't load data";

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
} & InlineErrorStateRetryProps;

/**
 * Compact neutral inline error state for tight surfaces such as table cells,
 * dropdowns, and inline metric slots.
 */
export function InlineErrorState({
  message = DEFAULT_MESSAGE,
  description,
  onRetry,
  isRetrying = false,
}: InlineErrorStateProps) {
  return (
    <div
      role="status"
      className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs"
    >
      <div className="flex max-w-full min-w-0 items-start gap-1.5">
        {/* One line tall so the icon centers on the first line of the message. */}
        <span className="flex h-lh shrink-0 items-center">
          <CircleAlert size="sm" color="default" aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p
            className={clsx(
              "text-foreground-secondary wrap-break-word",
              description && "font-bold",
            )}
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
