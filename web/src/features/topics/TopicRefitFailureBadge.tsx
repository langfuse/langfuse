import { TriangleAlert } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { formatCompactRelativeTime } from "@/src/utils/dates";
import { type TopicFacetRefitFailure } from "./topic-maps";

/** Restrained warning badge with details when a facet's latest refit failed. */
export function TopicRefitFailureBadge({
  failure,
  lastRefitAt,
  now,
}: {
  failure: TopicFacetRefitFailure;
  lastRefitAt: string | null;
  now: number;
}) {
  const failedAgo = formatCompactRelativeTime(new Date(failure.failedAt), now);
  const updatedAgo = lastRefitAt
    ? formatCompactRelativeTime(new Date(lastRefitAt), now)
    : null;
  return (
    <HoverCard
      openDelay={0}
      closeDelay={150}
      content={
        <div className="flex w-80 flex-col gap-1.5 p-3 text-sm">
          <span className="font-bold">Last update failed</span>
          <p className="text-muted-foreground text-xs">
            {updatedAgo
              ? `Showing topics from ${updatedAgo}. The latest update failed ${failedAgo}.`
              : `The latest update failed ${failedAgo}.`}
          </p>
          {failure.error && (
            <p className="text-muted-foreground line-clamp-4 text-xs break-words">
              {failure.error}
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            The next scheduled update will retry automatically.
          </p>
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps({ tabIndex: 0 })}
          className="inline-flex cursor-default"
        >
          <Badge
            color="warning"
            size="sm"
            leadingIcon={TriangleAlert}
            text="Last update failed"
          />
        </span>
      )}
    </HoverCard>
  );
}
