import React from "react";
import { Button } from "@/src/components/ui/button";
import { SiSlack } from "@langfuse/icons/si";
import { useSlackConnect } from "@/src/features/slack/hooks/useSlackConnect";

/**
 * Props for the SlackConnectButton component
 */
interface SlackConnectButtonProps {
  /** Project ID for the Slack integration */
  projectId: string;
  /** Whether the button should be disabled */
  disabled?: boolean;
  /** Callback when connection is successful */
  onSuccess?: () => void;
  /** Callback when connection fails */
  onError?: (error: Error) => void;
}

/**
 * Simplified Slack Connect Button
 *
 * Uses direct navigation to OAuth URL instead of complex popup handling.
 * The SlackService handles the OAuth flow and redirects back to the correct page.
 */
export const SlackConnectButton: React.FC<SlackConnectButtonProps> = ({
  projectId,
  disabled = false,
  onSuccess,
  onError,
}) => {
  const { connect, isConnecting, canConnect } = useSlackConnect({
    projectId,
    onSuccess,
    onError,
  });

  return (
    <Button
      onClick={connect}
      disabled={disabled || isConnecting || !canConnect}
      variant="default"
      size="default"
      className="flex items-center gap-2"
    >
      <SiSlack size="base" />
      <span>{isConnecting ? "Connecting..." : "Connect Slack"}</span>
    </Button>
  );
};
