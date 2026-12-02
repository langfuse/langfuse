import type { GatewaySpendLimitInterval } from "@langfuse/shared/src/db";

const MONTHLY_EQUIVALENT_MULTIPLIER: Record<GatewaySpendLimitInterval, number> =
  {
    DAILY: 30,
    WEEKLY: 30 / 7,
    MONTHLY: 1,
    TOTAL: 1,
  };

/** Higher value means more burst flexibility at the same normalized allowance. */
const INTERVAL_PERMISSIVENESS_RANK: Record<GatewaySpendLimitInterval, number> =
  {
    MONTHLY: 3,
    WEEKLY: 2,
    DAILY: 1,
    TOTAL: 0,
  };

type GroupSpendLimitCandidate = {
  id: string;
  interval: GatewaySpendLimitInterval;
  limitUsd: number | { toNumber(): number };
};

/**
 * Picks the winning per-member budget when a user belongs to multiple groups
 * with budgets. The most permissive allowance wins so membership in a broad
 * group (e.g. All-Employees) never lowers a specialized group's allowance.
 */
export function pickEffectiveGroupSpendLimit<
  T extends GroupSpendLimitCandidate,
>(limits: readonly T[]): T | null {
  if (limits.length === 0) return null;

  let best = limits[0]!;
  for (let index = 1; index < limits.length; index++) {
    const candidate = limits[index]!;
    if (comparePermissiveness(candidate, best) > 0) {
      best = candidate;
    }
  }
  return best;
}

function comparePermissiveness(
  a: GroupSpendLimitCandidate,
  b: GroupSpendLimitCandidate,
): number {
  const allowanceDiff = normalizedAllowance(a) - normalizedAllowance(b);
  if (allowanceDiff !== 0) return allowanceDiff;

  const rankDiff =
    INTERVAL_PERMISSIVENESS_RANK[a.interval] -
    INTERVAL_PERMISSIVENESS_RANK[b.interval];
  if (rankDiff !== 0) return rankDiff;

  // Deterministic tie-break so identical group budgets never flap across queries.
  if (a.id < b.id) return 1;
  if (a.id > b.id) return -1;
  return 0;
}

function normalizedAllowance(limit: GroupSpendLimitCandidate): number {
  const usd =
    typeof limit.limitUsd === "number"
      ? limit.limitUsd
      : limit.limitUsd.toNumber();
  return usd * MONTHLY_EQUIVALENT_MULTIPLIER[limit.interval];
}
