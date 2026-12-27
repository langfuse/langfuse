/**
 * A billing date as people read it: "December 26, 2026". The day is the
 * viewer's local day unless `timeZone` is given; pass "UTC" to match a time
 * shown with `formatBillingDateTime`.
 */
export function formatBillingDate(
  date: Date,
  options?: { timeZone?: "UTC" },
): string {
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: options?.timeZone,
  });
}

/** A billing date with its time of day in UTC, so everyone in an organization reads the same moment: "December 26, 2026 at 3:00 PM UTC". */
export function formatBillingDateTime(date: Date): string {
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

/** A billing period, naming the year once when both ends share it. */
export function formatBillingPeriod(start: Date, end: Date): string {
  const isSameYear = start.getFullYear() === end.getFullYear();
  const from = isSameYear
    ? start.toLocaleDateString("en-US", { month: "long", day: "numeric" })
    : formatBillingDate(start);
  return `${from} to ${formatBillingDate(end)}`;
}

/** A billing date short enough for a badge: "Dec 26". */
export function formatBillingDay(date: Date): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}
