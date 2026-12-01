import { RefreshCw } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { Progress } from "@/src/components/design-system/Progress/Progress";

type TopicFacetBackfillProgressProps = {
  facetNames: readonly string[];
  mapCount: number;
  phase: "selecting" | "summarizing" | "fitting";
  done: number;
  total: number;
  /** Expected end of summarizing, in epoch milliseconds. */
  deadlineAt: number;
  now: number;
};

const label = (facetNames: readonly string[]) =>
  facetNames.length === 1 ? facetNames[0] : `${facetNames.length} facets`;

/** Header action while a built-in facet backfill runs; hover shows its progress. */
export function TopicFacetBackfillProgress({
  facetNames,
  mapCount,
  phase,
  done,
  total,
  deadlineAt,
  now,
}: TopicFacetBackfillProgressProps) {
  const minutesLeft = Math.max(1, Math.round((deadlineAt - now) / 60_000));
  const summary = {
    selecting: "Picking traces",
    summarizing: `${done.toLocaleString()} of ${total.toLocaleString()}`,
    fitting: "Rebuilding maps",
  }[phase];
  return (
    <HoverCard
      openDelay={0}
      closeDelay={150}
      content={
        <div className="flex w-80 flex-col gap-2 p-3 text-sm">
          <span className="font-bold">Updating {label(facetNames)}</span>
          <span className="text-muted-foreground text-xs">
            Re-summarizing up to {total.toLocaleString()} recent traces across{" "}
            {mapCount === 1 ? "1 live map" : `${mapCount} live maps`}, spread
            over 60 minutes so your model provider is not flooded.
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
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <span {...getTriggerProps()} className="inline-flex">
          <Button
            text={`Updating ${label(facetNames)} · ${summary}`}
            icon={RefreshCw}
            variant="outline"
            size="sm"
          />
        </span>
      )}
    </HoverCard>
  );
}
