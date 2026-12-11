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
    <div className="ph-no-capture flex flex-col gap-1 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-foreground inline-flex items-center gap-1.5 font-bold break-words">
          {LeadingIcon && <LeadingIcon aria-hidden size="sm" />}
          {title}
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
