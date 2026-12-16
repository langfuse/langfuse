import { describe, expect, it } from "vitest";
import {
  includedUnitsForPlan,
  projectBillingPeriodUsage,
  resolveBillingProjectionVisibility,
  usageOverageUsd,
} from "./usageProjection";

describe("usageProjection", () => {
  const periodStart = new Date("2026-04-01T00:00:00.000Z");
  const periodEnd = new Date("2026-05-01T00:00:00.000Z");

  it("returns 50k included units for Hobby and 100k for paid plans", () => {
    expect(includedUnitsForPlan("cloud:hobby")).toBe(50_000);
    expect(includedUnitsForPlan("cloud:core")).toBe(100_000);
    expect(includedUnitsForPlan("cloud:pro")).toBe(100_000);
  });

  it("computes $8 per 100k units above included units", () => {
    expect(usageOverageUsd(100_000, 100_000)).toBe(0);
    expect(usageOverageUsd(350_000, 100_000)).toBe(20);
  });

  it("projects period-end units and overage and clamps at period end", () => {
    expect(
      projectBillingPeriodUsage({
        cycleUnitsSoFar: 20_000,
        last24hUnits: 20_000,
        periodStart,
        periodEnd,
        now: new Date("2026-04-02T00:00:00.000Z"),
        includedUnits: 100_000,
      }),
    ).toEqual({ projectedUnits: 600_000, projectedUsageUsd: 40 });

    expect(
      projectBillingPeriodUsage({
        cycleUnitsSoFar: 250_000,
        last24hUnits: 10_000,
        periodStart,
        periodEnd,
        now: new Date("2026-05-01T00:00:00.000Z"),
        includedUnits: 100_000,
      }),
    ).toEqual({ projectedUnits: 250_000, projectedUsageUsd: 12 });
  });

  it("returns null during the first 24h of a period or with no usage", () => {
    expect(
      projectBillingPeriodUsage({
        cycleUnitsSoFar: 50_000,
        last24hUnits: 50_000,
        periodStart,
        periodEnd,
        now: new Date("2026-04-01T23:59:59.000Z"),
        includedUnits: 100_000,
      }),
    ).toBeNull();

    expect(
      projectBillingPeriodUsage({
        cycleUnitsSoFar: 0,
        last24hUnits: 0,
        periodStart,
        periodEnd,
        now: new Date("2026-04-10T00:00:00.000Z"),
        includedUnits: 100_000,
      }),
    ).toBeNull();
  });

  it("shows ≈$ and units for paid self-serve orgs, units only for manual plans, and hides all others", () => {
    const stripePaid = {
      stripe: {
        customerId: "cus_1",
        activeSubscriptionId: "sub_1",
        activeProductId: "prod_core",
        activeUsageProductId: "prod_usage",
        isLegacySubscription: false,
      },
    };
    const chbPaid = {
      clickhouse: {
        organizationId: "11111111-1111-4111-8111-111111111111",
        attachedPlanId: "ap_1",
        planCode: "LANGFUSE_PRO" as const,
      },
    };

    expect(
      resolveBillingProjectionVisibility({
        isCloud: true,
        isFlagEnabled: true,
        plan: "cloud:core",
        cloudConfig: stripePaid,
      }),
    ).toEqual({ includeUsd: true });
    expect(
      resolveBillingProjectionVisibility({
        isCloud: true,
        isFlagEnabled: true,
        plan: "cloud:pro",
        cloudConfig: chbPaid,
      }),
    ).toEqual({ includeUsd: true });
    expect(
      resolveBillingProjectionVisibility({
        isCloud: true,
        isFlagEnabled: true,
        plan: "cloud:enterprise",
        cloudConfig: { plan: "Enterprise" },
      }),
    ).toEqual({ includeUsd: false });
    expect(
      resolveBillingProjectionVisibility({
        isCloud: true,
        isFlagEnabled: false,
        plan: "cloud:core",
        cloudConfig: stripePaid,
      }),
    ).toBeNull();
    expect(
      resolveBillingProjectionVisibility({
        isCloud: true,
        isFlagEnabled: true,
        plan: "cloud:hobby",
        cloudConfig: null,
      }),
    ).toBeNull();
    expect(
      resolveBillingProjectionVisibility({
        isCloud: true,
        isFlagEnabled: true,
        plan: "cloud:pro",
        cloudConfig: {
          stripe: { ...stripePaid.stripe, isLegacySubscription: true },
        },
      }),
    ).toBeNull();
  });
});
