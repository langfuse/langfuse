const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const SLACK_MILLISECONDS = 60 * 60 * 1000;

/** How many days back a range starting at `from` reaches, with an hour of slack so a preset picked a while ago keeps its length. */
export function requestedHistoryDays(from: Date, now: Date): number {
  const elapsed = now.getTime() - from.getTime() - SLACK_MILLISECONDS;
  return Math.max(0, Math.ceil(elapsed / MILLISECONDS_PER_DAY));
}
