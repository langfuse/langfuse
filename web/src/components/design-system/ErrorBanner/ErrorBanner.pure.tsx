import { CircleAlert, RotateCw } from "@langfuse/icons";

import { Banner } from "../Banner/Banner.pure";

const DEFAULT_MESSAGE = "Couldn't load data";

type ErrorBannerRetryProps =
  | {
      /** Renders a Retry action when provided. */
      onRetry: () => void;
      /** Disables the Retry action and shows a pending spinner. */
      isRetrying?: boolean;
    }
  | {
      onRetry?: never;
      isRetrying?: never;
    };

type ErrorBannerProps = {
  /** Short, neutral sentence-case message. Defaults to "Couldn't load data". */
  message?: string;
  /** Optional one-line supporting context shown below the message. */
  description?: string;
} & ErrorBannerRetryProps;

/**
 * Neutral block-level error banner for background and secondary query failures
 * in cards, panels, and dashboard tiles.
 */
export function ErrorBanner({
  message = DEFAULT_MESSAGE,
  description,
  onRetry,
  isRetrying = false,
}: ErrorBannerProps) {
  const actions = onRetry
    ? [
        {
          text: "Retry",
          icon: RotateCw,
          onClick: onRetry,
          isLoading: isRetrying,
        },
      ]
    : undefined;

  return (
    <Banner
      variant="neutral"
      icon={CircleAlert}
      role="status"
      title={description ? message : undefined}
      actions={actions}
    >
      {description || message}
    </Banner>
  );
}
