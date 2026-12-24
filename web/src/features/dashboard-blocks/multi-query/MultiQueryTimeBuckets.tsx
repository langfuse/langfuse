import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import {
  isFixedTimeBucket,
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

/** The bucket size of a time-series chart. Auto derives it from the time range. */
export function MultiQueryTimeBuckets({
  tab,
  onChange,
  track,
}: {
  tab: MultiQueryTab;
  onChange: (tab: MultiQueryTab) => void;
  track: (action: string) => void;
}) {
  const { timeBuckets } = tab.display;
  return (
    <SelectInput
      aria-label="Interval"
      prefix={{ label: "Interval" }}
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
  );
}
