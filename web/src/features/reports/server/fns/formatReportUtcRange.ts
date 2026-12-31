function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatUtcDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())} ${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())} UTC`;
}

export function formatReportUtcRange(timeRange: {
  fromTimestamp: string;
  toTimestamp: string;
}): string {
  return `${formatUtcDateTime(timeRange.fromTimestamp)} – ${formatUtcDateTime(timeRange.toTimestamp)}`;
}
