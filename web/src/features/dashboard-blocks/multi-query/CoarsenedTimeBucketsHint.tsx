import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { coarsenedTimeBucketsMessage } from "./timeBuckets";

/** Shown on a chart whose fixed bucket size was coarsened for the range. */
export function CoarsenedTimeBucketsHint({
  coarsened,
}: {
  coarsened: Parameters<typeof coarsenedTimeBucketsMessage>[0];
}) {
  return (
    <CustomTooltip
      content={
        <div className="max-w-xs">{coarsenedTimeBucketsMessage(coarsened)}</div>
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="text-muted-foreground decoration-muted-foreground/50 shrink-0 cursor-help text-xs whitespace-nowrap underline decoration-dotted underline-offset-2"
        >
          By {coarsened.applied}
        </span>
      )}
    </CustomTooltip>
  );
}
