import { describe, expect, it } from "vitest";
import {
  computeBaselineDailyAvg,
  evaluateUsageSpike,
  showsDollarEstimates,
  SPIKE_FROZEN_BASELINE_MS,
  usageOverageUsd,
} from "../ee/cloudUsageSpikeAlerts/detectUsageSpikes";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_MS = Date.UTC(2026, 11, 16, 20, 0, 0);
const TODAY_START_MS = Date.UTC(2026, 11, 16);
const BASELINE_START_MS = TODAY_START_MS - 7 * DAY_MS;
const flatBaseline = { baselineDailyAvg: 10_000, baselineDays: 7 };

describe("evaluateUsageSpike", () => {
  it("fires only when the 24-hour total clears both the floor and the multiple", () => {
    const decide = (rollingUnits: number, baselineDailyAvg: number) =>
      evaluateUsageSpike({
        rollingUnits,
        baseline: { baselineDailyAvg, baselineDays: 7 },
        state: null,
        nowMs: NOW_MS,
      }).exceeds;

    expect(decide(50_000, 10_000)).toBe(false);
    expect(decide(150_000, 10_000)).toBe(true);
    expect(decide(150_000, 60_000)).toBe(false);
  });

  it("fires a new org with no baseline once usage clears the floor", () => {
    const decision = evaluateUsageSpike({
      rollingUnits: 120_000,
      baseline: { baselineDailyAvg: 0, baselineDays: 0 },
      state: null,
      nowMs: NOW_MS,
    });

    expect(decision.exceeds).toBe(true);
    expect(decision.nextState?.frozenBaselineDailyAvg).toBe(0);
  });

  it("keeps the pre-spike baseline during a spike and clears it once usage falls back", () => {
    const firstHour = evaluateUsageSpike({
      rollingUnits: 150_000,
      baseline: flatBaseline,
      state: null,
      nowMs: NOW_MS,
    });
    expect(firstHour.exceeds).toBe(true);
    const state = firstHour.nextState;
    expect(state).not.toBeNull();

    // Two spike days later the 7-day average has absorbed the spike and reads
    // 80k/day. Unfrozen, 150k would not clear 3x that average.
    const laterNow = NOW_MS + 2 * DAY_MS;
    const inflatedBaseline = { baselineDailyAvg: 80_000, baselineDays: 7 };
    expect(
      evaluateUsageSpike({
        rollingUnits: 150_000,
        baseline: inflatedBaseline,
        state: null,
        nowMs: laterNow,
      }).exceeds,
    ).toBe(false);

    const stillSpiking = evaluateUsageSpike({
      rollingUnits: 150_000,
      baseline: inflatedBaseline,
      state,
      nowMs: laterNow,
    });
    expect(stillSpiking.exceeds).toBe(true);
    expect(stillSpiking.frozen).toBe(true);
    expect(stillSpiking.baselineDailyAvg).toBe(10_000);

    const recovered = evaluateUsageSpike({
      rollingUnits: 20_000,
      baseline: inflatedBaseline,
      state,
      nowMs: laterNow,
    });
    expect(recovered.exceeds).toBe(false);
    expect(recovered.nextState).toBeNull();

    const afterFreezeExpires = evaluateUsageSpike({
      rollingUnits: 150_000,
      baseline: inflatedBaseline,
      state,
      nowMs: state!.firedAtMs + SPIKE_FROZEN_BASELINE_MS + 1,
    });
    expect(afterFreezeExpires.frozen).toBe(false);
    expect(afterFreezeExpires.exceeds).toBe(false);
  });
});

describe("computeBaselineDailyAvg", () => {
  it("averages only the days the ledger and the org have observed", () => {
    // The org was created part way through Dec 13, so that day is not observed
    // in full and must not count, even though it carries usage.
    const dailyUnits = {
      "2026-12-13": 1_000_000,
      "2026-12-14": 100_000,
      "2026-12-15": 100_000,
    };
    const baseline = computeBaselineDailyAvg({
      dailyUnits,
      todayStartMs: TODAY_START_MS,
      baselineStartMs: BASELINE_START_MS,
      ledgerStartMs: Date.UTC(2026, 0, 1),
      orgCreatedAtMs: Date.UTC(2026, 11, 13, 9, 30),
    });

    expect(baseline).toEqual({ baselineDailyAvg: 100_000, baselineDays: 2 });
  });
});

describe("usageOverageUsd", () => {
  it("charges $8 per 100k units above the included units", () => {
    expect(usageOverageUsd(150_000, 100_000)).toBe(4);
    expect(usageOverageUsd(80_000, 100_000)).toBe(0);
  });
});

describe("showsDollarEstimates", () => {
  it("hides dollar estimates for manually billed orgs only", () => {
    expect(showsDollarEstimates({ plan: "Enterprise" })).toBe(false);
    expect(showsDollarEstimates({ plan: "Team" })).toBe(false);
    expect(showsDollarEstimates(null)).toBe(true);
    expect(showsDollarEstimates({})).toBe(true);
  });
});
