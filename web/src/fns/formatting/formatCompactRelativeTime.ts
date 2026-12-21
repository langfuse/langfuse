import { formatCompactRelativeTime as formatCompactRelativeTimeAt } from "@/src/fns/formatting/formatCompactRelativeTime.pure";

export const formatCompactRelativeTime = (
  timestamp: Date,
  now: number = Date.now(),
): string => formatCompactRelativeTimeAt(timestamp, now);
