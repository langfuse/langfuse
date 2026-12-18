import type { Prisma } from "../../db";

// Refits finish in minutes; a run open this long lost its job and no longer blocks starting another.
export const STALE_OPEN_RUN_MS = 2 * 60 * 60_000;

/** Open runs still in flight: pending since the cutoff, or running and started since it. */
export function liveOpenRunWhere(
  now: Date,
): Prisma.TopicClusteringRunWhereInput {
  const cutoff = new Date(now.getTime() - STALE_OPEN_RUN_MS);
  return {
    OR: [
      { status: "pending", createdAt: { gte: cutoff } },
      {
        status: "running",
        OR: [{ startedAt: null }, { startedAt: { gte: cutoff } }],
      },
    ],
  };
}

/** Open runs that lost their job: the complement of `liveOpenRunWhere` among open runs. */
export function staleOpenRunWhere(
  now: Date,
): Prisma.TopicClusteringRunWhereInput {
  const cutoff = new Date(now.getTime() - STALE_OPEN_RUN_MS);
  return {
    OR: [
      { status: "pending", createdAt: { lt: cutoff } },
      { status: "running", startedAt: { lt: cutoff } },
    ],
  };
}
