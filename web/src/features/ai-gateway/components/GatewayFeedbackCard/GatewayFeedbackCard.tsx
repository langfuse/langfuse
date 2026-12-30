import { X } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { GatewayBookCallLink } from "@/src/features/ai-gateway/components/GatewayBookCallLink/GatewayBookCallLink";

export type GatewayFeedbackCardProps = {
  onDismiss: () => void;
} & (
  | {
      mode: "feedback-form";
      onShareFeedback: () => void;
      bookingUrl?: never;
      onBookCallClick?: never;
    }
  | {
      mode: "book-call";
      bookingUrl?: string;
      onBookCallClick?: () => void;
      onShareFeedback?: never;
    }
);

export function GatewayFeedbackCard(props: GatewayFeedbackCardProps) {
  return (
    <Card>
      <div className="flex flex-col gap-2.5 p-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-foreground text-sm leading-snug font-bold">
              Missing a gateway feature?
            </p>
            <IconButton
              icon={X}
              label="Dismiss"
              size="xs"
              variant="plain"
              onClick={props.onDismiss}
            />
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">
            Talk to Tobias and it goes straight into our next release.
          </p>
        </div>
        {props.mode === "feedback-form" ? (
          <Button
            variant="primary"
            shouldFill
            text="Share feedback"
            onClick={props.onShareFeedback}
          />
        ) : (
          <GatewayBookCallLink
            shouldFill
            href={props.bookingUrl}
            onClick={props.onBookCallClick}
          />
        )}
      </div>
    </Card>
  );
}
