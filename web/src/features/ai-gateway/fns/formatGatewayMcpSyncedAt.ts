import { formatDistanceToNowStrict } from "date-fns";

const JUST_NOW_THRESHOLD_MS = 45_000;

export function formatGatewayMcpSyncedAt(
  syncedAt: string | null,
  now: Date = new Date(),
): string | null {
  if (!syncedAt) return null;
  const parsed = new Date(syncedAt);
  if (Number.isNaN(parsed.getTime())) return null;

  const elapsedMs = now.getTime() - parsed.getTime();
  if (elapsedMs < JUST_NOW_THRESHOLD_MS) {
    return "Synced just now";
  }

  return `Synced ${formatDistanceToNowStrict(parsed, { addSuffix: true })}`;
}
