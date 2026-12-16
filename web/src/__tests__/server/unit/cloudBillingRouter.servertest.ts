import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveBillingService: vi.fn(),
  throwIfNoEntitlement: vi.fn(),
  throwIfNoOrganizationAccess: vi.fn(),
  auditLog: vi.fn(),
  isCloudBillingEnabled: vi.fn(() => true),
  captureBillingEvent: vi.fn(),
  invalidateCachedOrgApiKeys: vi.fn(),
  getBillableUnitCountsByProjectAndBucket: vi.fn(),
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    invalidateCachedOrgApiKeys: mocks.invalidateCachedOrgApiKeys,
    getBillableUnitCountsByProjectAndBucket:
      mocks.getBillableUnitCountsByProjectAndBucket,
  };
});

vi.mock(
  "@/src/ee/features/billing/server/billingEvents",
  async (importOriginal) => {
    const actual = (await importOriginal()) as Record<string, unknown>;
    return { ...actual, captureBillingEvent: mocks.captureBillingEvent };
  },
);

vi.mock("@/src/ee/features/billing/server/resolveBillingService", () => ({
  resolveBillingService: mocks.resolveBillingService,
}));

vi.mock(
  "@/src/features/entitlements/server/hasEntitlement",
  async (importOriginal) => {
    const actual = (await importOriginal()) as Record<string, unknown>;
    return {
      ...actual,
      throwIfNoEntitlement: mocks.throwIfNoEntitlement,
    };
  },
);

vi.mock("@/src/features/rbac/utils/checkOrganizationAccess", () => ({
  throwIfNoOrganizationAccess: mocks.throwIfNoOrganizationAccess,
}));

vi.mock("@/src/features/audit-logs/auditLog", () => ({
  auditLog: mocks.auditLog,
}));

vi.mock("@/src/ee/features/billing/utils/isCloudBillingEnabled", () => ({
  isCloudBillingEnabled: mocks.isCloudBillingEnabled,
}));

import { cloudBillingRouter } from "@/src/ee/features/billing/server/cloudBillingRouter";
import { SurveyName } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { stripeProducts } from "@/src/ee/features/billing/utils/stripeCatalogue";

/** Metadata payloads passed to `logger.error`, where the labels land. */
const loggedErrors = () =>
  vi
    .mocked(logger.error)
    .mock.calls.map((call) => (call as unknown[])[1] as unknown);

const ORG_ID = "org-1";

const caller = (
  surveyCreate = vi.fn().mockResolvedValue({ id: "survey-1" }),
) => {
  const session = createSession({
    user: { email: "demo@langfuse.com" },
    organizations: [{ id: ORG_ID, role: "OWNER", name: "Org" }],
  });

  return cloudBillingRouter.createCaller({
    session,
    headers: {},
    prisma: { survey: { create: surveyCreate } } as never,
  } as never);
};

/** Minimal stand-in for the resolved provider service. */
const serviceMock = () => ({
  createCheckoutSession: vi.fn().mockResolvedValue("https://checkout.example"),
  getCustomerPortalUrl: vi.fn(),
  getInvoices: vi.fn(),
  changePlan: vi.fn(),
  cancel: vi.fn(),
  reactivate: vi.fn(),
  clearPlanSwitchSchedule: vi.fn(),
  getSubscriptionInfo: vi.fn().mockResolvedValue({ billingPeriod: null }),
});

const productIdOf = (plan: string) =>
  stripeProducts.find((product) => product.mappedPlan === plan)
    ?.stripeProductId ?? "";

describe("cloudBillingRouter provider dispatch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(logger, "error").mockImplementation((() => {}) as never);
    mocks.isCloudBillingEnabled.mockReturnValue(true);
  });

  describe("createStripeCheckoutSession", () => {
    it("forwards opId to the resolved service", async () => {
      // The CHB path keys its checkout request's idempotency key on opId, so a
      // dropped opId sends a concurrent retry to CHB unkeyed: two CH
      // organizations get created, one loses the atomic claim, and the user
      // sees a spurious CONFLICT while a CH organization is orphaned.
      const service = serviceMock();
      mocks.resolveBillingService.mockResolvedValue({
        billingProvider: "clickhouse",
        service,
      });

      await caller().createStripeCheckoutSession({
        orgId: ORG_ID,
        stripeProductId: "prod_core",
        opId: "op-1",
      });

      expect(service.createCheckoutSession).toHaveBeenCalledWith(
        ORG_ID,
        "prod_core",
        "op-1",
      );
    });
  });

  describe("provider-agnostic error labels", () => {
    // `withErrorHandling` masks every 5xx message before it reaches the client,
    // so the label is an on-call surface, not a user-facing one: it lands in the
    // middleware's `logger.error` payload. ChbApiError extends Error, not
    // TRPCError, so a CHB REST failure does reach that wrapper.
    it.each([
      ["getInvoices" as const, "getInvoices" as const],
      ["getStripeCustomerPortalUrl" as const, "getCustomerPortalUrl" as const],
    ])(
      "labels a CHB failure in %s as ClickHouse Billing",
      async (procedure, method) => {
        const service = serviceMock();
        service[method].mockRejectedValue(new Error("CHB request failed"));
        mocks.resolveBillingService.mockResolvedValue({
          billingProvider: "clickhouse",
          service,
        });

        await expect(caller()[procedure]({ orgId: ORG_ID })).rejects.toThrow();

        expect(loggedErrors()).toEqual(
          expect.arrayContaining([
            // The procedure's own log line names the provider that failed.
            expect.objectContaining({ billingProvider: "clickhouse" }),
            expect.objectContaining({
              error: expect.objectContaining({
                message: "ClickHouse Billing error: CHB request failed",
              }),
            }),
          ]),
        );
      },
    );

    it("still labels a Stripe failure as Stripe", async () => {
      const service = serviceMock();
      service.getInvoices.mockRejectedValue(new Error("upstream unavailable"));
      mocks.resolveBillingService.mockResolvedValue({
        billingProvider: "stripe",
        service,
      });

      await expect(caller().getInvoices({ orgId: ORG_ID })).rejects.toThrow();

      expect(loggedErrors()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            error: expect.objectContaining({
              message: "Stripe error: upstream unavailable",
            }),
          }),
        ]),
      );
    });
  });

  describe("billing events", () => {
    const resolveTo = (billingProvider: "stripe" | "clickhouse") => {
      const service = serviceMock();
      mocks.resolveBillingService.mockResolvedValue({
        billingProvider,
        service,
      });
      return service;
    };
    const who = (billingProvider: "stripe" | "clickhouse") =>
      expect.objectContaining({
        userId: expect.any(String),
        organizationId: ORG_ID,
        billingProvider,
      });

    it("credits a checkout and a plan change to the lock that opened the picker", async () => {
      resolveTo("stripe");
      const api = caller();
      const entry = { source: "lock", lockId: "admin-api" } as const;

      await api.createStripeCheckoutSession({
        orgId: ORG_ID,
        stripeProductId: productIdOf("cloud:core"),
        entry,
      });
      await api.changeStripeSubscriptionProduct({
        orgId: ORG_ID,
        stripeProductId: productIdOf("cloud:pro"),
        entry,
      });

      expect(mocks.captureBillingEvent.mock.calls).toEqual([
        [
          who("stripe"),
          "billing:checkout_started",
          { targetPlan: "cloud:core", ...entry },
        ],
        [
          who("stripe"),
          "billing:plan_change_requested",
          {
            targetPlan: "cloud:pro",
            direction: "upgrade",
            ...entry,
          },
        ],
      ]);
    });

    it("refuses a lock id it doesn't know", async () => {
      resolveTo("stripe");
      await expect(
        caller().createStripeCheckoutSession({
          orgId: ORG_ID,
          stripeProductId: productIdOf("cloud:core"),
          entry: { source: "lock", lockId: "toString" as never },
        }),
      ).rejects.toThrow();
    });

    it.each(["stripe", "clickhouse"] as const)(
      "captures each billing action once on %s",
      async (billingProvider) => {
        resolveTo(billingProvider);
        const api = caller();

        await api.createStripeCheckoutSession({
          orgId: ORG_ID,
          stripeProductId: productIdOf("cloud:core"),
        });
        await api.changeStripeSubscriptionProduct({
          orgId: ORG_ID,
          stripeProductId: productIdOf("cloud:pro"),
        });
        await api.clearPlanSwitchSchedule({ orgId: ORG_ID });
        await api.cancelStripeSubscription({
          orgId: ORG_ID,
          feedback: { reason: "too_expensive", note: "Too much for us" },
          placement: { reasonPosition: 2, reasonOrder: "other,too_expensive" },
        });
        await api.reactivateStripeSubscription({ orgId: ORG_ID });

        expect(mocks.captureBillingEvent.mock.calls).toEqual([
          [
            who(billingProvider),
            "billing:checkout_started",
            { targetPlan: "cloud:core", source: null, lockId: null },
          ],
          [
            who(billingProvider),
            "billing:plan_change_requested",
            {
              targetPlan: "cloud:pro",
              direction: "upgrade",
              source: null,
              lockId: null,
            },
          ],
          [who(billingProvider), "billing:plan_change_reverted", {}],
          [
            who(billingProvider),
            "billing:cancellation_scheduled",
            { reason: "too_expensive", reasonPosition: 2, hasNote: true },
          ],
          [who(billingProvider), "billing:cancellation_reverted", {}],
        ]);
      },
    );

    it("captures nothing when the billing provider rejects the action", async () => {
      const service = resolveTo("stripe");
      service.cancel.mockRejectedValue(new Error("upstream unavailable"));

      await expect(
        caller().cancelStripeSubscription({ orgId: ORG_ID }),
      ).rejects.toThrow();

      expect(mocks.captureBillingEvent).not.toHaveBeenCalled();
    });
  });

  describe("cancellation reason", () => {
    const feedback = {
      reason: "self_hosting",
      note: "Data must stay in our VPC",
    } as const;
    const placement = {
      reasonPosition: 3,
      reasonOrder: "not_using,too_expensive,self_hosting,other",
    };
    const cancelWith = (
      service: ReturnType<typeof serviceMock>,
      surveyCreate = vi.fn().mockResolvedValue({ id: "survey-1" }),
    ) => {
      mocks.resolveBillingService.mockResolvedValue({
        billingProvider: "stripe",
        service,
      });
      return {
        surveyCreate,
        result: caller(surveyCreate).cancelStripeSubscription({
          orgId: ORG_ID,
          opId: "op-1",
          feedback,
          placement,
        }),
      };
    };

    it("passes the reason to the billing service and stores it with the period end", async () => {
      const service = serviceMock();
      service.getSubscriptionInfo.mockResolvedValue({
        billingPeriod: { end: "2026-12-26T00:00:00.000Z" },
      });

      const { surveyCreate, result } = cancelWith(service);
      await expect(result).resolves.toEqual({ ok: true });

      expect(service.cancel).toHaveBeenCalledWith(ORG_ID, "op-1", feedback);
      expect(surveyCreate).toHaveBeenCalledTimes(1);
      expect(surveyCreate).toHaveBeenCalledWith({
        data: {
          surveyName: SurveyName.ORG_CANCELLATION,
          response: {
            ...feedback,
            plan: expect.any(String),
            billingProvider: "stripe",
            ...placement,
            periodEnd: "2026-12-26T00:00:00.000Z",
          },
          userId: expect.any(String),
          userEmail: "demo@langfuse.com",
          orgId: ORG_ID,
        },
      });
    });

    it("stores the reason without a period end when the period lookup fails", async () => {
      const service = serviceMock();
      service.getSubscriptionInfo.mockRejectedValue(
        new Error("upstream unavailable"),
      );

      const { surveyCreate, result } = cancelWith(service);
      await expect(result).resolves.toEqual({ ok: true });

      expect(surveyCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          response: expect.objectContaining({
            reason: "self_hosting",
            periodEnd: null,
          }),
        }),
      });
    });

    it("still cancels when the reason cannot be stored", async () => {
      const { result } = cancelWith(
        serviceMock(),
        vi.fn().mockRejectedValue(new Error("database unavailable")),
      );

      await expect(result).resolves.toEqual({ ok: true });
    });

    it("rejects a reason order that holds anything but reason ids", async () => {
      mocks.resolveBillingService.mockResolvedValue({
        billingProvider: "stripe",
        service: serviceMock(),
      });

      await expect(
        caller().cancelStripeSubscription({
          orgId: ORG_ID,
          feedback,
          placement: {
            reasonPosition: 1,
            reasonOrder: "self_hosting,free text",
          },
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });
  });

  describe("monthly ingestion limit", () => {
    const paidOrgRow = (overrides: Record<string, unknown> = {}) => ({
      id: ORG_ID,
      name: "Org",
      cloudConfig: {
        stripe: {
          customerId: "cus_123",
          activeSubscriptionId: "sub_123",
          isLegacySubscription: false,
        },
      },
      cloudBillingCycleAnchor: new Date("2026-01-01T00:00:00.000Z"),
      cloudCurrentCycleUsage: 100_000,
      cloudFreeTierUsageThresholdState: null,
      cloudMonthlyIngestionLimit: null,
      cloudMonthlyIngestionLimitState: null,
      projects: [],
      ...overrides,
    });

    const limitCaller = ({
      findUnique = vi.fn().mockResolvedValue(paidOrgRow()),
      update = vi.fn(),
    }: {
      findUnique?: ReturnType<typeof vi.fn>;
      update?: ReturnType<typeof vi.fn>;
    } = {}) => {
      const session = createSession({
        user: { email: "demo@langfuse.com" },
        organizations: [{ id: ORG_ID, role: "OWNER", name: "Org" }],
      });

      return cloudBillingRouter.createCaller({
        session,
        headers: {},
        prisma: {
          organization: { findUnique, update },
        } as never,
      } as never);
    };

    const withKillSwitch = async (
      value: "true" | "false",
      run: () => Promise<void>,
    ) => {
      const { env } = await import("@/src/env.mjs");
      const mutableEnv = env as {
        LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED: "true" | "false";
      };
      const original =
        mutableEnv.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED;
      mutableEnv.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED = value;
      try {
        await run();
      } finally {
        mutableEnv.LANGFUSE_CLOUD_INGESTION_LIMIT_ENFORCEMENT_ENABLED =
          original;
      }
    };

    it("rejects when kill switch is off, rejects free-tier orgs, and reads live billable-unit usage", async () => {
      await withKillSwitch("false", async () => {
        expect(
          await limitCaller().getMonthlyIngestionLimit({ orgId: ORG_ID }),
        ).toBeNull();
        await expect(
          limitCaller().setMonthlyIngestionLimit({
            orgId: ORG_ID,
            monthlyIngestionLimit: 500_000,
          }),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      });

      await withKillSwitch("true", async () => {
        mocks.getBillableUnitCountsByProjectAndBucket.mockResolvedValueOnce([
          { projectId: "proj-1", eventType: "trace", count: 1_200 },
          { projectId: "proj-1", eventType: "observation", count: 3_800 },
        ]);
        const liveUsageOrg = vi.fn().mockResolvedValue(
          paidOrgRow({
            cloudCurrentCycleUsage: null,
            projects: [{ id: "proj-1" }],
          }),
        );
        const result = await limitCaller({
          findUnique: liveUsageOrg,
        }).getMonthlyIngestionLimit({ orgId: ORG_ID });
        expect(result?.currentCycleUsage).toBe(5_000);
        expect(result?.canSetLimit).toBe(true);

        const freeTier = vi.fn().mockResolvedValue(
          paidOrgRow({
            cloudConfig: null,
          }),
        );
        await expect(
          limitCaller({
            findUnique: freeTier,
          }).setMonthlyIngestionLimit({
            orgId: ORG_ID,
            monthlyIngestionLimit: 500_000,
          }),
        ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

        expect(mocks.throwIfNoOrganizationAccess).toHaveBeenCalledWith(
          expect.objectContaining({
            organizationId: ORG_ID,
            scope: "langfuseCloudBilling:CRUD",
          }),
        );
      });
    });

    it("sets BLOCKED, audit-logs, and invalidates API key cache when lowered at or below usage", async () => {
      await withKillSwitch("true", async () => {
        const update = vi.fn().mockResolvedValue({
          cloudMonthlyIngestionLimit: 50_000,
          cloudMonthlyIngestionLimitState: "BLOCKED",
          cloudCurrentCycleUsage: 100_000,
        });

        const result = await limitCaller({ update }).setMonthlyIngestionLimit({
          orgId: ORG_ID,
          monthlyIngestionLimit: 50_000,
        });

        expect(update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: ORG_ID },
            data: {
              cloudMonthlyIngestionLimit: 50_000,
              cloudMonthlyIngestionLimitState: "BLOCKED",
              cloudCurrentCycleUsage: 100_000,
            },
          }),
        );
        expect(mocks.auditLog).toHaveBeenCalledWith(
          expect.objectContaining({
            orgId: ORG_ID,
            resourceType: "organization",
            resourceId: ORG_ID,
            action: "update",
          }),
        );
        expect(mocks.invalidateCachedOrgApiKeys).toHaveBeenCalledWith(ORG_ID);
        expect(result.monthlyIngestionLimitState).toBe("BLOCKED");
      });
    });

    it("clears BLOCKED state and invalidates API key cache immediately when limit is removed", async () => {
      await withKillSwitch("true", async () => {
        const findUnique = vi.fn().mockResolvedValue(
          paidOrgRow({
            cloudMonthlyIngestionLimit: 50_000,
            cloudMonthlyIngestionLimitState: "BLOCKED",
          }),
        );
        const update = vi.fn().mockResolvedValue({
          cloudMonthlyIngestionLimit: null,
          cloudMonthlyIngestionLimitState: null,
          cloudCurrentCycleUsage: 100_000,
        });

        const result = await limitCaller({
          findUnique,
          update,
        }).setMonthlyIngestionLimit({
          orgId: ORG_ID,
          monthlyIngestionLimit: null,
        });

        expect(update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: {
              cloudMonthlyIngestionLimit: null,
              cloudMonthlyIngestionLimitState: null,
              cloudCurrentCycleUsage: 100_000,
            },
          }),
        );
        expect(mocks.invalidateCachedOrgApiKeys).toHaveBeenCalledWith(ORG_ID);
        expect(result.monthlyIngestionLimit).toBeNull();
        expect(result.monthlyIngestionLimitState).toBeNull();
      });
    });
  });
});
