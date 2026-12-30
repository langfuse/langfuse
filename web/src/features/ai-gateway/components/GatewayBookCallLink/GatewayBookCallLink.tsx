import { Calendar } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { GATEWAY_FEEDBACK_BOOKING_URL } from "@/src/features/ai-gateway/constants/gatewayFeedback";

export type GatewayBookCallLinkProps = {
  href?: string;
  shouldFill?: boolean;
  onClick?: () => void;
};

export function GatewayBookCallLink({
  href = GATEWAY_FEEDBACK_BOOKING_URL,
  shouldFill = false,
  onClick,
}: GatewayBookCallLinkProps) {
  return (
    <Button
      variant="primary"
      href={href}
      icon={Calendar}
      text="Book a call"
      shouldFill={shouldFill}
      onAnalyticsEvent={onClick}
    />
  );
}
