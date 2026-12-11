import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { type TopicRowBadge } from "./topic-status-badges";

type TopicSummaryBadgeProps = {
  badge: TopicRowBadge;
  size?: "sm" | "md" | "default";
  shouldWrap?: boolean;
};

/**
 * Renders a single Topics non-summary status badge or categorical label badge
 * with a concise hover tooltip naming its origin (Model decision, Langfuse system,
 * or Category label) and showing the full untruncated label text.
 */
export function TopicSummaryBadge({
  badge,
  size = "sm",
  shouldWrap = false,
}: TopicSummaryBadgeProps) {
  if (badge.kind === "category") {
    return (
      <CustomTooltip
        width="compact"
        padding="uniform"
        content={
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-foreground font-bold break-words">
              {badge.text}
            </span>
            <span className="bg-muted text-foreground-secondary rounded-sm px-1.5 py-0.5 font-mono text-[11px]">
              Category label
            </span>
          </div>
        }
      >
        {({ getTriggerProps }) => (
          <span
            {...getTriggerProps()}
            className="inline-flex max-w-full min-w-0 cursor-help"
          >
            <Badge
              text={badge.text}
              color={badge.color}
              size={size}
              shouldWrap={shouldWrap}
              title=""
            />
          </span>
        )}
      </CustomTooltip>
    );
  }

  const { meta } = badge;
  const OriginIcon = meta.icon;

  return (
    <CustomTooltip
      width="compact"
      padding="uniform"
      content={
        <div className="flex flex-col gap-1 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-foreground inline-flex items-center gap-1.5 font-bold">
              <OriginIcon aria-hidden size="sm" />
              {meta.label}
            </span>
            <span className="bg-muted text-foreground-secondary rounded-sm px-1.5 py-0.5 font-mono text-[11px]">
              {meta.originLabel}
            </span>
          </div>
          <p className="text-muted-foreground leading-snug text-pretty">
            {meta.description}
          </p>
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="inline-flex max-w-full min-w-0 cursor-help"
        >
          <Badge
            text={meta.label}
            color={meta.color}
            size={size}
            leadingIcon={meta.icon}
            shouldWrap={shouldWrap}
            title=""
          />
        </span>
      )}
    </CustomTooltip>
  );
}
