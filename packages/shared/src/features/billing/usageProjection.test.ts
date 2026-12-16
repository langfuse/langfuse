import { describe, expect, it } from "vitest";
import {
  getBillingProjectionVisibility,
  includedUnitsForPlan,
  projectBillingPeriodUsage,
  usageOverageUsd,
} from "./usageProjection";

describe("usageProjection", () => {
  describe("includedUnitsForPlan", () => {
    it("returns 50k for Hobby and 100k for paid cloud plans", () => {
      expect(includedUnitsForPlan("cloud:hobby")).toBe(50_000);
      expect(includedUnitsForPlan("cloud:core")).toBe(100_000);
      expect(includedUnitsForPlan("cloud:pro")).toBe(100_000);
      expect(includedUnitsForPlan("cloud:team")).toBe(100_000);
      expect(includedUnitsForPlan("cloud:enterprise")).toBe(100_000);
    });
  });

  describe("usageOverageUsd", () => {
    it("returns 0 at or below included units", () => {
      expect(usageOverageUsd(0, 100_000)).toBe(0);
      expect(usageOverageUsd(100_000, 100_000)).toBe(0);
      expect(usageOverageUsd(50_000, 50_000)).toBe(0);
    });

    it("charges $8 per 100k units above included units", () => {
      expect(usageOverageUsd(200_000, 100_000)).toBe(8);
      expect(usageOverageUsd(350_000, 100_000)).toBe(20);
      expect(usageOverageUsd(150_000, 50_000)).toBe(8);
    });
  });

  describe("projectBillingPeriodUsage", () => {
    const periodStart = new Date("2026-04-01T00:00:00.000Z");
    const periodEnd = new Date("2026-05-01T00:00:00.000Z");

    it("returns null during the first 24h of a billing period", () => {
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
    });

    it("returns null when there is no usage", () => {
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

    it("projects units and overage USD at exactly 24h into the period", () => {
      const result = projectBillingPeriodUsage({
        cycleUnitsSoFar: 20_000,
        last24hUnits: 20_000,
        periodStart,
        periodEnd,
        now: new Date("2026-04-02T00:00:00.000Z"), // 29 days remaining
        includedUnits: 100_000,
      });

      expect(result).toEqual({
        projectedUnits: 600_000,
        projectedUsageUsd: 40, // (600k - 100k) / 100k * $8
      });
    });

    it("clamps remaining days to 0 at or after period end", () => {
      const result = projectBillingPeriodUsage({
        cycleUnitsSoFar: 250_000,
        last24hUnits: 10_000,
        periodStart,
        periodEnd,
        now: new Date("2026-05-01T00:00:00.000Z"),
        includedUnits: 100_000,
      });

      expect(result).toEqual({
        projectedUnits: 250_000,
        projectedUsageUsd: 12, // (250k - 100k) / 100k * $8
      });
    });

    it("returns $0 overage when projected units stay within included units", () => {
      const result = projectBillingPeriodUsage({
        cycleUnitsSoFar: 30_000,
        last24hUnits: 2_000,
        periodStart,
        periodEnd,
        now: new Date("2026-04-21T00:00:00.000Z"), // 10 days remaining
        includedUnits: 100_000,
      });

      expect(result).toEqual({
        projectedUnits: 50_000,
        projectedUsageUsd: 0,
      });
    });
  });

  describe("getBillingProjectionVisibility", () => {
    const stripePaidConfig = {
      stripe: {
        customerId: "cus_123",
        activeSubscriptionId: "sub_123",
        activeProductId: "prod_core",
        isLegacySubscription: false,
      },
    };

    const chbPaidConfig = {
      clickhouse: {
        organizationId: "11111111-1111-4111-8111-111111111111",
        attachedPlanId: "ap_123",
        planCode: "LANGFUSE_PRO" as const,
      },
    };

    it("is hidden when not on cloud or when the feature flag is off", () => {
      expect(
        getBillingProjectionVisibility({
          isCloud: false,
          isFlagEnabled: true,
          plan: "cloud:pro",
          cloudConfig: stripePaidConfig,
        }),
      ).toBe("hidden");

      expect(
        getBillingProjectionVisibility({
          isCloud: true,
          isFlagEnabled: false,
          plan: "cloud:pro",
          cloudConfig: stripePaidConfig,
        }),
      ).toBe("hidden");
    });

    it("is hidden for hobby, enterprise trial, and unpaid orgs", () => {
      expect(
        getBillingProjectionVisibility({
          isCloud: true,
          isFlagEnabled: true,
          plan: "cloud:hobby",
          cloudConfig: null,
        }),
      ).toBe("hidden");

      expect(
        getBillingProjectionVisibility({
          isCloud: true,
          isFlagEnabled: true,
          plan: "cloud:enterprise-trial",
          cloudConfig: null,
        }),
      ).toBe("hidden");

      expect(
        getBillingProjectionVisibility({
          isCloud: true,
          isFlagEnabled: true,
          plan: "cloud:core",
          cloudConfig: null,
        }),
      ).toBe("hidden");
    });

    it("returns full for paid self-serve Stripe and CHB orgs", () => {
      expect(
        getBillingProjectionVisibility({
          isCloud: true,
          isFlagEnabled: true,
          plan: "cloud:core",
          cloudConfig: stripePaidConfig,
        }),
      ).toBe("full");

      expect(
        getBillingProjectionVisibility({
          isCloud: true,
          isFlagEnabled: true,
          plan: "cloud:pro",
          cloudConfig: chbPaidConfig,
        }),
      ).toBe("full");
    });

    it("returns units-only for manual plan overrides (AWS Marketplace / committed contracts)", () => {
      expect(
        getBillingProjectionVisibility({
          isCloud: true,
          isFlagEnabled: true,
          plan: "cloud:enterprise",
          cloudConfig: { plan: "Enterprise" },
        }),
      ).toBe("units-only");
    });
  });
});
