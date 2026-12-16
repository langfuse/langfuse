import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { type TopicRowBadge } from "./topic-status-badges";

type TopicSummaryBadgeProps = {
  badge: TopicRowBadge;
  size?: "sm" | "default";
  shouldWrap?: boolean;
};

/** The portaled tooltip needs its own replay mask for customer labels. */
export function TopicSummaryBadge({
  badge: { text, color, leadingIcon: Icon, description },
  size = "sm",
  shouldWrap = false,
}: TopicSummaryBadgeProps) {
  return (
    <CustomTooltip
      width="compact"
      padding="uniform"
      content={
        <div className="ph-no-capture flex min-w-0 flex-col gap-1 text-xs">
          <span className="text-foreground flex max-w-full min-w-0 items-center gap-1.5 font-bold">
            {Icon && <Icon aria-hidden size="sm" />}
            <span className="min-w-0 wrap-anywhere">{text}</span>
          </span>
          {description && (
            <p className="text-muted-foreground leading-snug text-pretty">
              {description}
            </p>
          )}
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="inline-flex max-w-full min-w-0 cursor-help"
        >
          <Badge
            text={text}
            color={color}
            size={size}
            leadingIcon={Icon}
            shouldWrap={shouldWrap}
            title=""
          />
        </span>
      )}
    </CustomTooltip>
  );
}
