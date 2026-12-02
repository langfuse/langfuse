import { describe, expect, it } from "vitest";

import { pickEffectiveGroupSpendLimit } from "./pickEffectiveGroupSpendLimit";

describe("pickEffectiveGroupSpendLimit", () => {
  it("returns null for an empty list", () => {
    expect(pickEffectiveGroupSpendLimit([])).toBeNull();
  });

  it("picks the higher allowance within the same interval", () => {
    const picked = pickEffectiveGroupSpendLimit([
      { id: "g-small", interval: "MONTHLY", limitUsd: 50 },
      { id: "g-large", interval: "MONTHLY", limitUsd: 300 },
    ]);
    expect(picked?.id).toBe("g-large");
  });

  it("compares across intervals by 30-day equivalent allowance and prefers burst flexibility on ties", () => {
    // $20/day = $600/30d > $300/month
    expect(
      pickEffectiveGroupSpendLimit([
        { id: "g-monthly", interval: "MONTHLY", limitUsd: 300 },
        { id: "g-daily", interval: "DAILY", limitUsd: 20 },
      ])?.id,
    ).toBe("g-daily");

    // $10/day = $300/30d == $300/month -> MONTHLY allows bursting in a single day
    expect(
      pickEffectiveGroupSpendLimit([
        { id: "g-daily", interval: "DAILY", limitUsd: 10 },
        { id: "g-monthly", interval: "MONTHLY", limitUsd: 300 },
      ])?.id,
    ).toBe("g-monthly");

    // $100/month == $100 total -> recurring MONTHLY beats lifetime TOTAL
    expect(
      pickEffectiveGroupSpendLimit([
        { id: "g-total", interval: "TOTAL", limitUsd: 100 },
        { id: "g-monthly", interval: "MONTHLY", limitUsd: 100 },
      ])?.id,
    ).toBe("g-monthly");
  });

  it("breaks exact ties deterministically by smallest id regardless of input order", () => {
    const a = { id: "grp-a", interval: "MONTHLY" as const, limitUsd: 100 };
    const b = { id: "grp-b", interval: "MONTHLY" as const, limitUsd: 100 };
    expect(pickEffectiveGroupSpendLimit([a, b])?.id).toBe("grp-a");
    expect(pickEffectiveGroupSpendLimit([b, a])?.id).toBe("grp-a");
  });
});
