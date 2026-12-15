import { Calendar } from "@langfuse/icons";

import { GATEWAY_FEEDBACK_BOOKING_URL } from "@/src/features/ai-gateway/constants/gatewayFeedback";
import { cn } from "@/src/utils/tailwind";

// Swap to ArrowUpRight if external-link convention takes precedence over the mockup's calendar icon.
const BookCallIcon = Calendar;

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
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
      className={cn(
        "bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-foreground/20 inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:outline-hidden",
        shouldFill && "w-full",
      )}
    >
      <BookCallIcon size="base" color="inherit" aria-hidden />
      Book a call
    </a>
  );
}
