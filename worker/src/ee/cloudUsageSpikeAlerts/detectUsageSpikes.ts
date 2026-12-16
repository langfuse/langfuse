const DAY_MS = 24 * 60 * 60 * 1000;

const SPIKE_MULTIPLIER = 3;
const SPIKE_MIN_UNITS = 100_000;
const SPIKE_BASELINE_DAYS = 7;
export const SPIKE_FROZEN_BASELINE_MS = 7 * DAY_MS;
const SPIKE_CACHE_LOOKBACK_DAYS = 62;

const USAGE_PRICE_USD_PER_100K_UNITS = 8;
const INCLUDED_UNITS_PAID_PLAN = 100_000;
const INCLUDED_UNITS_HOBBY_PLAN = 50_000;

export type SpikeBaseline = {
  baselineDailyAvg: number;
  baselineDays: number;
};

export type UsageSpikeState = {
  firedAtMs: number;
  frozenBaselineDailyAvg: number;
  frozenBaselineDays: number;
};

const startOfUtcDayMs = (ms: number): number =>
  Math.floor(ms / DAY_MS) * DAY_MS;

export const utcDayKey = (ms: number): string =>
  new Date(ms).toISOString().slice(0, 10);

/**
 * Usage charge in USD for `units` in a billing cycle: list price per 100k
 * units above the plan's included units. Estimate only; the invoice also
 * carries the plan fee, credits and tax.
 */
export const usageOverageUsd = (units: number, includedUnits: number): number =>
  (Math.max(0, units - includedUnits) / 100_000) *
  USAGE_PRICE_USD_PER_100K_UNITS;

export const includedUnitsForPlan = (plan: string): number =>
  plan === "cloud:hobby" ? INCLUDED_UNITS_HOBBY_PLAN : INCLUDED_UNITS_PAID_PLAN;

export function computeUsageSpikeWindows(now: Date) {
  const todayStartMs = startOfUtcDayMs(now.getTime());
  return {
    todayStartMs,
    todayKey: utcDayKey(todayStartMs),
    baselineStartMs: todayStartMs - SPIKE_BASELINE_DAYS * DAY_MS,
    cacheFromMs: todayStartMs - SPIKE_CACHE_LOOKBACK_DAYS * DAY_MS,
  };
}

/**
 * Daily average over the complete UTC days before today, counting only days
 * that were observed: the ledger's first full day and the org's first full
 * day bound the window. Dividing by the full window would read a new org's
 * first days as a spike; a new org with no observed days gets a zero baseline
 * and takes the new-usage branch.
 */
export function computeBaselineDailyAvg({
  dailyUnits,
  todayStartMs,
  baselineStartMs,
  ledgerStartMs,
  orgCreatedAtMs,
}: {
  dailyUnits: Record<string, number>;
  todayStartMs: number;
  baselineStartMs: number;
  ledgerStartMs: number | null;
  orgCreatedAtMs: number;
}): SpikeBaseline {
  if (ledgerStartMs === null) return { baselineDailyAvg: 0, baselineDays: 0 };

  const firstObservedDayMs = (ms: number) =>
    ms === startOfUtcDayMs(ms) ? ms : startOfUtcDayMs(ms) + DAY_MS;
  const startMs = Math.max(
    baselineStartMs,
    firstObservedDayMs(ledgerStartMs),
    firstObservedDayMs(orgCreatedAtMs),
  );
  const baselineDays = Math.round((todayStartMs - startMs) / DAY_MS);
  if (baselineDays <= 0) return { baselineDailyAvg: 0, baselineDays: 0 };

  let total = 0;
  for (let dayMs = startMs; dayMs < todayStartMs; dayMs += DAY_MS) {
    total += dailyUnits[utcDayKey(dayMs)] ?? 0;
  }
  return { baselineDailyAvg: total / baselineDays, baselineDays };
}

export function sumDailyUnitsBetween(
  dailyUnits: Record<string, number>,
  fromMs: number,
  toMs: number,
): number {
  let total = 0;
  for (let dayMs = startOfUtcDayMs(fromMs); dayMs < toMs; dayMs += DAY_MS) {
    total += dailyUnits[utcDayKey(dayMs)] ?? 0;
  }
  return total;
}

/**
 * Decides whether the last 24 hours are a spike. Once an org fires, the
 * baseline it was measured against is frozen in `nextState` and used until the
 * state expires or the 24-hour total falls back under the threshold. Without
 * the freeze, the spike's own days raise the 7-day average within days and
 * the alert goes quiet mid-spike.
 */
export function evaluateUsageSpike({
  rollingUnits,
  baseline,
  state,
  nowMs,
}: {
  rollingUnits: number;
  baseline: SpikeBaseline;
  state: UsageSpikeState | null;
  nowMs: number;
}) {
  const activeState =
    state !== null && nowMs - state.firedAtMs < SPIKE_FROZEN_BASELINE_MS
      ? state
      : null;
  const baselineDailyAvg = activeState
    ? activeState.frozenBaselineDailyAvg
    : baseline.baselineDailyAvg;
  const baselineDays = activeState
    ? activeState.frozenBaselineDays
    : baseline.baselineDays;

  const exceeds =
    rollingUnits >= SPIKE_MIN_UNITS &&
    rollingUnits > 0 &&
    (baselineDailyAvg === 0 ||
      rollingUnits >= baselineDailyAvg * SPIKE_MULTIPLIER);

  const nextState: UsageSpikeState | null = exceeds
    ? (activeState ?? {
        firedAtMs: nowMs,
        frozenBaselineDailyAvg: baselineDailyAvg,
        frozenBaselineDays: baselineDays,
      })
    : null;

  return {
    exceeds,
    baselineDailyAvg,
    baselineDays,
    frozen: activeState !== null,
    nextState,
  };
}
