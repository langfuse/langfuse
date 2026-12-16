import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { EditorFieldRow } from "./EditorFieldRow";
import { type MultiQueryPlan } from "./multiQueryModel";
import {
  isFixedTimeBucket,
  MAX_FIXED_TIME_BUCKETS,
  TIME_BUCKET_ADJECTIVES,
  TIME_BUCKET_LABELS,
  type FixedTimeBucket,
} from "./timeBuckets";

const OPTIONS: { value: "auto" | FixedTimeBucket; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "hour", label: TIME_BUCKET_LABELS.hour },
  { value: "day", label: TIME_BUCKET_LABELS.day },
  { value: "week", label: TIME_BUCKET_LABELS.week },
  { value: "month", label: TIME_BUCKET_LABELS.month },
];

function intervalNote(
  timeBuckets: MultiQueryTab["display"]["timeBuckets"],
  coarsened: MultiQueryPlan["coarsenedTimeBuckets"],
) {
  if (coarsened)
    return `Shown by ${coarsened.applied} for this range (over ${MAX_FIXED_TIME_BUCKETS} ${TIME_BUCKET_ADJECTIVES[coarsened.requested]} buckets)`;
  if (isFixedTimeBucket(timeBuckets)) return "Fixed for every range";
  return "Follows the time range";
}

/** The bucket size of a time-series chart. Auto derives it from the time range. */
export function MultiQueryTimeBuckets({
  tab,
  onChange,
  coarsened,
  track,
}: {
  tab: MultiQueryTab;
  onChange: (tab: MultiQueryTab) => void;
  coarsened: MultiQueryPlan["coarsenedTimeBuckets"];
  track: (action: string) => void;
}) {
  const { timeBuckets } = tab.display;
  return (
    <EditorFieldRow label="Interval">
      <div className="w-28 shrink-0">
        <SelectInput
          aria-label="Time interval"
          placeholder="Choose interval"
          value={isFixedTimeBucket(timeBuckets) ? timeBuckets : "auto"}
          options={OPTIONS}
          onValueChange={(value) => {
            onChange({
              ...tab,
              display: {
                ...tab.display,
                timeBuckets: value === "auto" ? undefined : value,
              },
            });
            track("multi_query_time_buckets_changed");
          }}
        />
      </div>
      <span className="text-muted-foreground text-xs">
        {intervalNote(timeBuckets, coarsened)}
      </span>
    </EditorFieldRow>
  );
}
