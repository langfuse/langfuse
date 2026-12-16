import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { BadgeTooltipContent } from "@/src/components/ObservabilityEntityDetailHeader/BadgeTooltipContent";
import { type TopicRowBadge } from "./topic-status-badges";

type TopicSummaryBadgeProps = {
  badge: TopicRowBadge;
  size?: "sm" | "md" | "default";
  shouldWrap?: boolean;
};

/**
 * Renders a single Topics non-summary status badge or categorical label badge
 * with a concise hover tooltip showing the full untruncated label and, for
 * status badges, a short description.
 */
export function TopicSummaryBadge({
  badge,
  size = "sm",
  shouldWrap = false,
}: TopicSummaryBadgeProps) {
  const title = badge.kind === "category" ? badge.text : badge.meta.label;
  const color = badge.kind === "category" ? badge.color : badge.meta.color;
  const leadingIcon = badge.kind === "category" ? undefined : badge.meta.icon;
  const description =
    badge.kind === "category" ? undefined : badge.meta.description;

  return (
    <CustomTooltip
      width="compact"
      padding="uniform"
      content={
        <BadgeTooltipContent
          title={title}
          leadingIcon={leadingIcon}
          description={description}
        />
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="inline-flex max-w-full min-w-0 cursor-help"
        >
          <Badge
            text={title}
            color={color}
            size={size}
            leadingIcon={leadingIcon}
            shouldWrap={shouldWrap}
            title=""
          />
        </span>
      )}
    </CustomTooltip>
  );
}
