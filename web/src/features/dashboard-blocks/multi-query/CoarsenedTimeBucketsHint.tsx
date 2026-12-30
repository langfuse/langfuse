import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { type FixedTimeBucket } from "./timeBuckets";

/** Shown on a chart whose fixed bucket size was coarsened for the range. */
export function CoarsenedTimeBucketsHint({
  coarsened,
}: {
  coarsened: { requested: FixedTimeBucket; applied: FixedTimeBucket };
}) {
  return (
    <CustomTooltip
      content={<span>Range too long to show by {coarsened.requested}</span>}
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="text-muted-foreground decoration-muted-foreground/50 shrink-0 cursor-help text-xs whitespace-nowrap underline decoration-dotted underline-offset-2"
        >
          Shown by {coarsened.applied}
        </span>
      )}
    </CustomTooltip>
  );
}
