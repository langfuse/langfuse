import { describe, it, expect, beforeEach, vi } from "vitest";
import { type Mock } from "vitest";

// Hoist environment variable setting to ensure it happens before module initialization
vi.hoisted(() => {
  process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED = "true";
});

// Mock prisma
vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    organization: {
      update: vi.fn(),
    },
    organizationMembership: {
      findMany: vi.fn(),
    },
    apiKey: {
      findMany: vi.fn(),
    },
  },
}));

import { processThresholds } from "../ee/usageThresholds/thresholdProcessing";
import { prisma } from "@langfuse/shared/src/db";
import { type ParsedOrganization } from "@langfuse/shared";

const mockOrgUpdate = prisma.organization.update as Mock;
const mockOrgMembershipFindMany = prisma.organizationMembership
  .findMany as Mock;
const mockApiKeyFindMany = prisma.apiKey.findMany as Mock;

// Mock organization helper
const createMockOrg = (
  overrides: Partial<ParsedOrganization> = {},
): ParsedOrganization => ({
  id: "org-1",
  name: "Test Org",
  cloudConfig: null,
  metadata: null,
  cloudBillingCycleAnchor: new Date("2024-01-15T00:00:00Z"),
  cloudBillingCycleUpdatedAt: null,
  cloudCurrentCycleUsage: null,
  cloudFreeTierUsageThresholdState: null,
  cloudMonthlyIngestionLimit: null,
  cloudMonthlyIngestionLimitState: null,
  aiFeaturesEnabled: false,
  aiTelemetryEnabled: false,
  createdAt: new Date("2024-01-01T00:00:00Z"),
  updatedAt: new Date("2024-01-01T00:00:00Z"),
  ...overrides,
});

describe("processThresholds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOrgUpdate.mockResolvedValue({} as any);
    // Mock empty admin list - emails won't be sent but threshold logic will execute
    mockOrgMembershipFindMany.mockResolvedValue([]);
    // Mock API key lookup for cache invalidation - return empty list
    mockApiKeyFindMany.mockResolvedValue([]);
  });

  describe("threshold detection", () => {
    it("detects first notification threshold crossing (50k)", async () => {
      const org = createMockOrg({ cloudCurrentCycleUsage: 0 });

      const result = await processThresholds(org, 50_000);

      // Verify updateData contains WARNING state (even though no emails sent due to empty admin list)
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 50_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: "WARNING",
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });
    });

    it("detects blocking threshold crossing (250k)", async () => {
      const org = createMockOrg({ cloudCurrentCycleUsage: 150_000 });

      const result = await processThresholds(org, 250_000);

      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 250_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: "BLOCKED",
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: true, // Blocking state changed
      });
    });

    it("does not trigger when usage below threshold", async () => {
      const org = createMockOrg({ cloudCurrentCycleUsage: 0 });

      const result = await processThresholds(org, 40_000);

      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 40_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: null,
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });
    });

    it("does not trigger when already past threshold", async () => {
      const org = createMockOrg({
        cloudCurrentCycleUsage: 60_000,
        cloudFreeTierUsageThresholdState: "WARNING", // Already in WARNING state
      });

      const result = await processThresholds(org, 70_000);

      // State-based: Should maintain WARNING state (above 50k threshold)
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 70_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: "WARNING",
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });
    });
  });

  describe("idempotency", () => {
    it("does not re-trigger blocking for same usage level", async () => {
      const org = createMockOrg({
        cloudCurrentCycleUsage: 250_000,
        cloudFreeTierUsageThresholdState: "BLOCKED", // Already in BLOCKED state
      });

      // Already blocked at 250k, now at 260k
      const result = await processThresholds(org, 260_000);

      // State-based: Should maintain BLOCKED state, not send email (no state transition)
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 260_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: "BLOCKED",
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });
    });
  });

  describe("null/undefined lastUsage", () => {
    it("treats null cloudCurrentCycleUsage as 0", async () => {
      const org = createMockOrg({ cloudCurrentCycleUsage: null });

      const result = await processThresholds(org, 50_000);

      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 50_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: "WARNING",
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });
    });

    it("treats undefined cloudCurrentCycleUsage as 0", async () => {
      const org = createMockOrg({ cloudCurrentCycleUsage: undefined as any });

      const result = await processThresholds(org, 50_000);

      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 50_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: "WARNING",
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });
    });
  });

  describe("database updates", () => {
    it("updates cloudCurrentCycleUsage and cloudBillingCycleUpdatedAt", async () => {
      const org = createMockOrg({ cloudCurrentCycleUsage: 0 });
      const beforeTime = new Date();

      const result = await processThresholds(org, 30_000);

      const afterTime = new Date();

      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 30_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: null,
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });

      const updatedAt = result.updateData.cloudBillingCycleUpdatedAt;

      expect(updatedAt.getTime()).toBeGreaterThanOrEqual(beforeTime.getTime());
      expect(updatedAt.getTime()).toBeLessThanOrEqual(afterTime.getTime());
    });
  });

  describe("enforcement feature flag", () => {
    it("tracks usage but does not enforce when LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED is false", async () => {
      // Temporarily set enforcement to disabled
      const originalEnv =
        process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED;
      process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED =
        "false";

      // Need to reload the module to pick up the new env var
      vi.resetModules();
      const { processThresholds: processThresholdsDisabled } =
        await import("../ee/usageThresholds/thresholdProcessing");

      const org = createMockOrg({ cloudCurrentCycleUsage: 0 });

      const result = await processThresholdsDisabled(org, 250_000);

      // Should track usage but not set state
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 250_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: null,
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });

      // Should return ENFORCEMENT_DISABLED
      expect(result.actionTaken).toBe("ENFORCEMENT_DISABLED");
      expect(result.emailSent).toBe(false);
      expect(result.emailFailed).toBe(false);

      // Restore original env
      process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED =
        originalEnv;
      vi.resetModules();
    });

    it("clears state when enforcement is disabled and org was previously blocked", async () => {
      // Temporarily set enforcement to disabled
      const originalEnv =
        process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED;
      process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED =
        "false";

      // Need to reload the module to pick up the new env var
      vi.resetModules();
      const { processThresholds: processThresholdsDisabled } =
        await import("../ee/usageThresholds/thresholdProcessing");

      const org = createMockOrg({
        cloudCurrentCycleUsage: 250_000,
        cloudFreeTierUsageThresholdState: "BLOCKED",
      });

      const result = await processThresholdsDisabled(org, 260_000);

      // Should clear the state when enforcement is disabled
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 260_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: null,
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: false,
      });

      // Restore original env
      process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED =
        originalEnv;
      vi.resetModules();
    });

    it("enforces thresholds when LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED is true", async () => {
      // This is the default for all other tests, but let's be explicit
      const originalEnv =
        process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED;
      process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED =
        "true";

      vi.resetModules();
      const { processThresholds: processThresholdsEnabled } =
        await import("../ee/usageThresholds/thresholdProcessing");

      const org = createMockOrg({ cloudCurrentCycleUsage: 0 });

      const result = await processThresholdsEnabled(org, 250_000);

      // Should enforce and block
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 250_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: "BLOCKED",
        cloudMonthlyIngestionLimitState: null,
        shouldInvalidateCache: true,
      });

      expect(result.actionTaken).toBe("BLOCKED");

      // Restore original env
      process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED =
        originalEnv;
      vi.resetModules();
    });

    it("skips enforcement for paid plan orgs regardless of enforcement flag", async () => {
      // Set enforcement to enabled
      const originalEnv =
        process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED;
      process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED =
        "true";

      vi.resetModules();
      const { processThresholds: processThresholdsEnabled } =
        await import("../ee/usageThresholds/thresholdProcessing");

      const org = createMockOrg({
        cloudCurrentCycleUsage: 0,
        cloudConfig: {
          stripe: {
            customerId: "cus_123",
            activeSubscriptionId: "sub_123",
            isLegacySubscription: false,
          },
        },
      });

      const result = await processThresholdsEnabled(org, 250_000);

      // Should not enforce for paid plan
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 250_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: null,
        cloudMonthlyIngestionLimitState: null,
        expectedCloudMonthlyIngestionLimit: null,
        shouldInvalidateCache: false,
      });

      expect(result.actionTaken).toBe("PAID_PLAN");
      expect(result.emailSent).toBe(false);

      // Restore original env
      process.env.LANGFUSE_FREE_TIER_USAGE_THRESHOLD_ENFORCEMENT_ENABLED =
        originalEnv;
      vi.resetModules();
    });
  });

  describe("manual plan overrides", () => {
    it("skips enforcement for orgs with manual plan override (Hobby)", async () => {
      const org = createMockOrg({
        cloudCurrentCycleUsage: 0,
        cloudConfig: {
          plan: "Hobby",
        },
      });

      const result = await processThresholds(org, 250_000);

      // Should not enforce for manual plan override
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 250_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: null,
        cloudMonthlyIngestionLimitState: null,
        expectedCloudMonthlyIngestionLimit: null,
        shouldInvalidateCache: false,
      });

      expect(result.actionTaken).toBe("PAID_PLAN");
      expect(result.emailSent).toBe(false);
      expect(result.emailFailed).toBe(false);
    });

    it("clears blocking state when org transitions to manual plan override", async () => {
      const org = createMockOrg({
        cloudCurrentCycleUsage: 250_000,
        cloudFreeTierUsageThresholdState: "BLOCKED",
        cloudConfig: {
          plan: "Team",
        },
      });

      const result = await processThresholds(org, 260_000);

      // Should clear the blocking state and invalidate cache
      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 260_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: null,
        cloudMonthlyIngestionLimitState: null,
        expectedCloudMonthlyIngestionLimit: null,
        shouldInvalidateCache: true,
      });

      expect(result.actionTaken).toBe("PAID_PLAN");
      expect(result.emailSent).toBe(false);
    });
  });

  describe("CHB-billed orgs", () => {
    it("skips enforcement for orgs with a CHB attached plan (paid gate covers clickhouse.attachedPlanId)", async () => {
      const org = createMockOrg({
        cloudCurrentCycleUsage: 0,
        cloudConfig: {
          clickhouse: {
            organizationId: "0d5e6f7a-1b2c-4d3e-8f9a-0b1c2d3e4f5a",
            attachedPlanId: "ap_123",
            planCode: "core",
          },
        },
      });

      const result = await processThresholds(org, 250_000);

      expect(result.updateData).toEqual({
        orgId: "org-1",
        cloudCurrentCycleUsage: 250_000,
        cloudBillingCycleUpdatedAt: expect.any(Date),
        cloudFreeTierUsageThresholdState: null,
        cloudMonthlyIngestionLimitState: null,
        expectedCloudMonthlyIngestionLimit: null,
        shouldInvalidateCache: false,
      });

      expect(result.actionTaken).toBe("PAID_PLAN");
      expect(result.emailSent).toBe(false);
    });
  });

  describe("enterprise trial", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const trialOrg = (endsInDays: number) =>
      createMockOrg({
        cloudConfig: {
          enterpriseTrial: {
            startedAt: new Date(Date.now() - DAY_MS).toISOString(),
            endsAt: new Date(Date.now() + endsInDays * DAY_MS).toISOString(),
          },
        },
      });

    it.each([
      // Free-tier thresholds already give WARNING and BLOCKED at 200k and
      // 250k, so only usage below 200k tells the two policies apart.
      ["active trial just below its warning threshold", 1, 199_999, null],
      ["expired trial at the same usage", -1, 199_999, "WARNING"],
    ])(
      "enforces the trial's own cap: %s",
      async (_case, endsInDays, usage, expectedState) => {
        const result = await processThresholds(trialOrg(endsInDays), usage);

        expect(result.updateData.cloudFreeTierUsageThresholdState).toBe(
          expectedState,
        );
      },
    );
  });

  describe("opt-in monthly ingestion cap (paid orgs)", () => {
    const paidOrg = (overrides: Partial<ParsedOrganization> = {}) =>
      createMockOrg({
        cloudConfig: {
          stripe: {
            customerId: "cus_123",
            activeSubscriptionId: "sub_123",
            isLegacySubscription: false,
          },
        },
        ...overrides,
      });

    it("leaves state null when paid org has no cap configured", async () => {
      const org = paidOrg({ cloudMonthlyIngestionLimit: null });

      const result = await processThresholds(org, 10_000_000);

      expect(result.updateData.cloudMonthlyIngestionLimitState).toBeNull();
      expect(result.updateData.shouldInvalidateCache).toBe(false);
      expect(result.actionTaken).toBe("PAID_PLAN");
    });

    it("sets WARNING at 80% of configured monthly cap", async () => {
      const org = paidOrg({
        cloudMonthlyIngestionLimit: 1_000_000,
        cloudMonthlyIngestionLimitState: null,
      });

      const result = await processThresholds(org, 800_000);

      expect(result.updateData.cloudMonthlyIngestionLimitState).toBe("WARNING");
      expect(result.updateData.shouldInvalidateCache).toBe(false);
    });

    it("does not block at 100% when LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED is false", async () => {
      const originalEnv =
        process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED;
      process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED = "false";
      vi.resetModules();

      try {
        const { processThresholds: processThresholdsDisabled } =
          await import("../ee/usageThresholds/thresholdProcessing");
        const org = paidOrg({
          cloudMonthlyIngestionLimit: 1_000_000,
          cloudMonthlyIngestionLimitState: null,
        });

        const result = await processThresholdsDisabled(org, 1_000_000);

        expect(result.updateData.cloudMonthlyIngestionLimitState).toBe(
          "WARNING",
        );
        expect(result.updateData.shouldInvalidateCache).toBe(false);
      } finally {
        process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED =
          originalEnv;
        vi.resetModules();
      }
    });

    it("sets BLOCKED and invalidates cache at 100% when LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED is true", async () => {
      const originalEnv =
        process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED;
      process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED = "true";
      vi.resetModules();

      try {
        const { processThresholds: processThresholdsEnabled } =
          await import("../ee/usageThresholds/thresholdProcessing");
        const org = paidOrg({
          cloudMonthlyIngestionLimit: 1_000_000,
          cloudMonthlyIngestionLimitState: "WARNING",
        });

        const result = await processThresholdsEnabled(org, 1_000_000);

        expect(result.updateData.cloudMonthlyIngestionLimitState).toBe(
          "BLOCKED",
        );
        expect(result.updateData.shouldInvalidateCache).toBe(true);
      } finally {
        process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED =
          originalEnv;
        vi.resetModules();
      }
    });

    it("unblocks and invalidates cache when billing cycle resets below 80%", async () => {
      const originalEnv =
        process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED;
      process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED = "true";
      vi.resetModules();

      try {
        const { processThresholds: processThresholdsEnabled } =
          await import("../ee/usageThresholds/thresholdProcessing");
        const org = paidOrg({
          cloudMonthlyIngestionLimit: 1_000_000,
          cloudMonthlyIngestionLimitState: "BLOCKED",
        });

        const result = await processThresholdsEnabled(org, 10_000);

        expect(result.updateData.cloudMonthlyIngestionLimitState).toBeNull();
        expect(result.updateData.shouldInvalidateCache).toBe(true);
      } finally {
        process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED =
          originalEnv;
        vi.resetModules();
      }
    });

    it("unblocks and invalidates cache if enforcement flag is disabled while org was BLOCKED", async () => {
      const originalEnv =
        process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED;
      process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED = "false";
      vi.resetModules();

      try {
        const { processThresholds: processThresholdsDisabled } =
          await import("../ee/usageThresholds/thresholdProcessing");
        const org = paidOrg({
          cloudMonthlyIngestionLimit: 1_000_000,
          cloudMonthlyIngestionLimitState: "BLOCKED",
        });

        const result = await processThresholdsDisabled(org, 1_100_000);

        expect(result.updateData.cloudMonthlyIngestionLimitState).toBe(
          "WARNING",
        );
        expect(result.updateData.shouldInvalidateCache).toBe(true);
      } finally {
        process.env.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED =
          originalEnv;
        vi.resetModules();
      }
    });
  });
});
