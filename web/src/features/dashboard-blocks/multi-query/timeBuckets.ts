import { type MultiQueryTab } from "@langfuse/shared/dashboards";

export type WidgetTimeBuckets = NonNullable<
  MultiQueryTab["display"]["timeBuckets"]
>;
export type FixedTimeBucket = Extract<
  WidgetTimeBuckets,
  "hour" | "day" | "week" | "month"
>;

/** Finest to coarsest: coarsening moves right. */
const FIXED_TIME_BUCKETS: readonly FixedTimeBucket[] = [
  "hour",
  "day",
  "week",
  "month",
];

const HOUR_MS = 60 * 60 * 1000;
const BUCKET_MS: Record<FixedTimeBucket, number> = {
  hour: HOUR_MS,
  day: 24 * HOUR_MS,
  week: 7 * 24 * HOUR_MS,
  month: 30 * 24 * HOUR_MS,
};

/**
 * The most buckets a fixed size may draw over the selected range: a year of
 * days. `auto` aims for about 50 buckets and never exceeds 120; a fixed size
 * gets more room, so hourly covers two weeks and daily a full year.
 */
const MAX_FIXED_TIME_BUCKETS = 366;

export const TIME_BUCKET_LABELS: Record<FixedTimeBucket, string> = {
  hour: "Hour",
  day: "Day",
  week: "Week",
  month: "Month",
};

const TIME_BUCKET_ADJECTIVES: Record<FixedTimeBucket, string> = {
  hour: "hourly",
  day: "daily",
  week: "weekly",
  month: "monthly",
};

export function isFixedTimeBucket(
  value: WidgetTimeBuckets | undefined,
): value is FixedTimeBucket {
  return FIXED_TIME_BUCKETS.includes(value as FixedTimeBucket);
}

/**
 * The bucket size a fixed-size chart queries over a range: the requested one,
 * or the nearest coarser one that keeps the bucket count within
 * {@link MAX_FIXED_TIME_BUCKETS}.
 */
export function applyTimeBucketLimit(
  requested: FixedTimeBucket,
  range: { from: Date; to: Date },
): FixedTimeBucket {
  const durationMs = range.to.getTime() - range.from.getTime();
  const sizes = FIXED_TIME_BUCKETS.slice(FIXED_TIME_BUCKETS.indexOf(requested));
  return (
    sizes.find(
      (size) =>
        Math.floor(durationMs / BUCKET_MS[size]) + 1 <= MAX_FIXED_TIME_BUCKETS,
    ) ?? "month"
  );
}

/** Why a chart shows a coarser bucket size than it is set to. */
export function coarsenedTimeBucketsMessage({
  requested,
  applied,
}: {
  requested: FixedTimeBucket;
  applied: FixedTimeBucket;
}): string {
  const size = TIME_BUCKET_ADJECTIVES[requested];
  return `Set to ${size} buckets, shown ${TIME_BUCKET_ADJECTIVES[applied]}: this range needs more than ${MAX_FIXED_TIME_BUCKETS} ${size} buckets.`;
}
