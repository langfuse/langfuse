import { type ReactNode, useState } from "react";

import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { type AiFeaturesEntryPoint } from "@/src/features/ai-features/components/EnableAiFeaturesDialog";
import { EnableAiFeaturesDialogController } from "@/src/features/ai-features/components/EnableAiFeaturesDialogController";
import { cn } from "@/src/utils/tailwind";

/**
 * Wraps an AI control that is shown disabled while the organization has AI
 * features off. Hovering or focusing it says why and offers the dialog that
 * turns them on.
 */
export function AiFeaturesOffHint({
  organizationId,
  entryPoint,
  requirement,
  label,
  layout = "inline",
  info,
  children,
}: {
  organizationId: string | undefined;
  entryPoint: AiFeaturesEntryPoint;
  /** One sentence naming what needs AI features; shown in the dialog. */
  requirement?: string;
  /** Accessible name of the wrapped control. */
  label: string;
  /** "block" fills the row; "inline" hugs the control. */
  layout?: "inline" | "block";
  /** Extra hint shown behind an info icon. */
  info?: { label: string; content: string };
  /** The disabled control. It takes no pointer events itself. */
  children: ReactNode;
}) {
  const [isCardOpen, setIsCardOpen] = useState(false);

  return (
    <EnableAiFeaturesDialogController
      organizationId={organizationId}
      requirement={requirement}
    >
      {({ openDialog }) => (
        <ControlledHoverCard
          open={isCardOpen}
          onOpenChange={(nextOpen) => setIsCardOpen(nextOpen)}
          placement="bottom-start"
          content={
            <div className="text-muted-foreground flex max-w-lg flex-wrap items-center gap-x-1.5 gap-y-0.5 px-3 py-2 text-xs">
              <span>AI features are disabled for this organization.</span>
              <InlineButton
                text="Enable AI features"
                onClick={() => {
                  // The card would otherwise stay on top of the dialog while the pointer rests in it.
                  setIsCardOpen(false);
                  openDialog(entryPoint);
                }}
              />
              {info ? (
                <InfoHint label={info.label} content={info.content} />
              ) : null}
            </div>
          }
        >
          {({ getTriggerProps }) => (
            <span
              {...getTriggerProps({ tabIndex: 0 })}
              role="group"
              aria-label={label}
              className={cn(
                "ring-offset-background focus-visible:ring-ring cursor-not-allowed items-center gap-1 rounded-md focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
                layout === "block" ? "flex" : "inline-flex",
              )}
            >
              {/* Pointer events land on the trigger, so a disabled control still opens the card. */}
              <span className="pointer-events-none contents">{children}</span>
            </span>
          )}
        </ControlledHoverCard>
      )}
    </EnableAiFeaturesDialogController>
  );
}
