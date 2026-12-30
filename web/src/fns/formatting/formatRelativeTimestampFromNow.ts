import { formatRelativeTimestamp } from "@/src/fns/formatting/formatRelativeTimestamp.pure";

export const formatRelativeTimestampFromNow = (timestamp: Date): string =>
  formatRelativeTimestamp(timestamp, Date.now());
