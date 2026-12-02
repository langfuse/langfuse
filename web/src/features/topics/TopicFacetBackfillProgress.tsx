import { RefreshCw, TriangleAlert } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { Progress } from "@/src/components/design-system/Progress/Progress";

type TopicFacetBackfillProgressProps = {
  facetNames: readonly string[];
  mapCount: number;
  phase: "selecting" | "summarizing" | "fitting" | "done" | "failed";
  done: number;
  total: number;
  /** Expected end of summarizing, in epoch milliseconds. */
  deadlineAt: number;
  /** Why the backfill failed, or which maps could not be rebuilt. */
  error: string | null;
  now: number;
};

const label = (facetNames: readonly string[]) =>
  facetNames.length === 1 ? facetNames[0] : `${facetNames.length} facets`;

/** Header action for a built-in facet backfill: progress while it runs, the error once it failed. */
export function TopicFacetBackfillProgress({
  facetNames,
  mapCount,
  phase,
  done,
  total,
  deadlineAt,
  error,
  now,
}: TopicFacetBackfillProgressProps) {
  const finished = phase === "done" || phase === "failed";
  const minutesLeft = Math.max(1, Math.round((deadlineAt - now) / 60_000));
  const text = {
    selecting: `Updating ${label(facetNames)} · Picking traces`,
    summarizing: `Updating ${label(facetNames)} · ${done.toLocaleString()} of ${total.toLocaleString()}`,
    fitting: `Updating ${label(facetNames)} · Rebuilding maps`,
    done: `${label(facetNames)} updated with errors`,
    failed: `${label(facetNames)} update failed`,
  }[phase];
  return (
    <HoverCard
      openDelay={0}
      closeDelay={150}
      content={
        <div className="flex w-80 flex-col gap-2 p-3 text-sm">
          <span className="font-bold">{text}</span>
          {finished ? (
            <span className="text-muted-foreground text-xs">
              {error} New traces use the new version; the maps rebuild at the
              next nightly refit once enough new summaries exist.
            </span>
          ) : (
            <>
              <span className="text-muted-foreground text-xs">
                Re-summarizing up to {total.toLocaleString()} recent traces
                across {mapCount === 1 ? "1 live map" : `${mapCount} live maps`}
                , spread over 60 minutes so your model provider is not flooded.
              </span>
              <Progress value={total > 0 ? (done / total) * 100 : 0} />
              <dl className="text-muted-foreground grid grid-cols-2 gap-y-1 text-xs">
                <dt>Summarized</dt>
                <dd className="text-foreground text-right tabular-nums">
                  {done.toLocaleString()} of {total.toLocaleString()}
                </dd>
                {phase !== "fitting" && (
                  <>
                    <dt>Time left</dt>
                    <dd className="text-foreground text-right">
                      about {minutesLeft} min
                    </dd>
                  </>
                )}
              </dl>
              <span className="text-muted-foreground text-xs">
                New traces already use the new version. Maps keep their current
                topics until the backfill finishes, then rebuild.
              </span>
            </>
          )}
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <span {...getTriggerProps()} className="inline-flex">
          <Button
            text={text}
            icon={finished ? TriangleAlert : RefreshCw}
            variant="outline"
            size="sm"
          />
        </span>
      )}
    </HoverCard>
  );
}
