import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { type MultiQueryPlan } from "./multiQueryModel";
import { MAX_FIXED_TIME_BUCKETS, TIME_BUCKET_ADJECTIVES } from "./timeBuckets";

/** Shown on a chart whose fixed bucket size was coarsened for the range. */
export function CoarsenedTimeBucketsHint({
  coarsened: { requested, applied },
}: {
  coarsened: NonNullable<MultiQueryPlan["coarsenedTimeBuckets"]>;
}) {
  return (
    <CustomTooltip
      content={
        <div className="max-w-xs">
          This chart is set to {TIME_BUCKET_ADJECTIVES[requested]} buckets,
          which would exceed {MAX_FIXED_TIME_BUCKETS} points for this time
          range, so it shows {TIME_BUCKET_ADJECTIVES[applied]} buckets.
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="text-muted-foreground decoration-muted-foreground/50 shrink-0 cursor-help text-xs whitespace-nowrap underline decoration-dotted underline-offset-2"
        >
          By {applied}
        </span>
      )}
    </CustomTooltip>
  );
}
