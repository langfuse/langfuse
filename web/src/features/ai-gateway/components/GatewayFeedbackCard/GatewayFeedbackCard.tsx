import { X } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

export type GatewayFeedbackCardProps = {
  onDismiss: () => void;
  onShareFeedback: () => void;
};

export function GatewayFeedbackCard({
  onDismiss,
  onShareFeedback,
}: GatewayFeedbackCardProps) {
  return (
    <Card>
      <div className="flex flex-col gap-2.5 p-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-foreground text-sm leading-snug font-bold">
              Missing something?
            </p>
            <IconButton
              icon={X}
              label="Dismiss"
              size="xs"
              variant="plain"
              onClick={onDismiss}
            />
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">
            Talk to Tobias and it goes straight into our next release.
          </p>
        </div>
        <Button
          variant="primary"
          shouldFill
          text="Share feedback"
          onClick={onShareFeedback}
        />
      </div>
    </Card>
  );
}
