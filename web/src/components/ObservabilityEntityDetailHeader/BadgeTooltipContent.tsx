import { type IconComponent } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";

type BadgeTooltipContentProps = {
  title: string;
  originLabel: string;
  leadingIcon?: IconComponent;
  description?: string;
};

/**
 * Shared body for status and category badge hover tooltips. Carries
 * `ph-no-capture` on its root because portaled tooltips render outside the
 * trigger's DOM subtree and may display customer label or topic text.
 */
export function BadgeTooltipContent({
  title,
  originLabel,
  leadingIcon: LeadingIcon,
  description,
}: BadgeTooltipContentProps) {
  return (
    <div className="ph-no-capture flex min-w-0 flex-col gap-1 text-xs">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="text-foreground flex max-w-full min-w-0 items-center gap-1.5 font-bold">
          {LeadingIcon && (
            <span className="inline-flex shrink-0">
              <LeadingIcon aria-hidden size="sm" />
            </span>
          )}
          <span className="min-w-0 wrap-anywhere">{title}</span>
        </span>
        <Badge text={originLabel} color="filled" size="sm" />
      </div>
      {description && (
        <p className="text-muted-foreground leading-snug text-pretty">
          {description}
        </p>
      )}
    </div>
  );
}
