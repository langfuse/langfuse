/** A billing date as people read it: "December 26, 2026". */
export function formatBillingDate(date: Date): string {
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/** A billing date with its time of day and the viewer's time zone: "December 26, 2026 at 3:00 PM GMT+1". */
export function formatBillingDateTime(date: Date): string {
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/**
 * Cycle bounds and subscription periods are UTC instants, often midnight.
 * Format the UTC calendar day so a viewer west of UTC does not see the
 * previous evening's date.
 */
const formatUtcBillingDate = (
  date: Date,
  options: Intl.DateTimeFormatOptions,
): string => date.toLocaleDateString("en-US", { ...options, timeZone: "UTC" });

/** A billing period, naming the year once when both ends share it. */
export function formatBillingPeriod(start: Date, end: Date): string {
  const isSameYear = start.getUTCFullYear() === end.getUTCFullYear();
  const from = isSameYear
    ? formatUtcBillingDate(start, { month: "long", day: "numeric" })
    : formatUtcBillingDate(start, {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
  return `${from} to ${formatUtcBillingDate(end, {
    year: "numeric",
    month: "long",
    day: "numeric",
  })}`;
}

/** A billing date short enough for a badge: "Dec 26". */
export function formatBillingDay(date: Date): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}
