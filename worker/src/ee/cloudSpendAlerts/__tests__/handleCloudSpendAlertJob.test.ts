import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "bullmq";

const {
  mockOrganizationFindFirst,
  mockMembershipFindMany,
  mockSpendAlertUpdate,
  mockSpendAlertUpdateMany,
  mockEnv,
  mockLoggerInfo,
  mockLoggerWarn,
  mockLoggerError,
  mockLoggerDebug,
  mockRecordIncrement,
  mockTraceException,
  mockSendCloudSpendAlertEmail,
  mockQueryBills,
  mockGetChbApiClient,
} = vi.hoisted(() => ({
  mockOrganizationFindFirst: vi.fn(),
  mockMembershipFindMany: vi.fn(),
  mockSpendAlertUpdate: vi.fn(),
  mockSpendAlertUpdateMany: vi.fn(),
  mockEnv: {
    STRIPE_SECRET_KEY: "sk_test",
    LANGFUSE_CLOUD_BILLING_CHB_CUTOFF_DATE: null,
    EMAIL_FROM_ADDRESS: "alerts@langfuse.com",
    SMTP_CONNECTION_URL: "smtp://localhost:1025",
    NEXTAUTH_URL: "http://localhost:3000",
    LANGFUSE_MIGRATION_V4_WRITE_MODE: "events_only",
    LANGFUSE_CLOUD_UNIT_ALERTS_ENABLED: "false",
  },
  mockLoggerInfo: vi.fn(),
  mockLoggerWarn: vi.fn(),
  mockLoggerError: vi.fn(),
  mockLoggerDebug: vi.fn(),
  mockRecordIncrement: vi.fn(),
  mockTraceException: vi.fn(),
  mockSendCloudSpendAlertEmail: vi.fn(),
  mockQueryBills: vi.fn(),
  mockGetChbApiClient: vi.fn(),
}));

/**
 * The real `getBillingProvider`, not a stub: which provider a cloudConfig
 * resolves to is exactly what decides whether the job previews a Stripe
 * invoice or reads CHB's accrued usage, so stubbing it would test nothing.
 */
vi.mock("@langfuse/shared", async () => {
  const { getBillingProvider } =
    await import("../../../../../packages/shared/src/interfaces/billingProvider");
  return {
    getBillingProvider,
    parseDbOrg: (org: unknown) => org,
    Role: {
      ADMIN: "ADMIN",
      OWNER: "OWNER",
    },
  };
});

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    organization: {
      findFirst: mockOrganizationFindFirst,
    },
    organizationMembership: {
      findMany: mockMembershipFindMany,
    },
    cloudSpendAlert: {
      update: mockSpendAlertUpdate,
      updateMany: mockSpendAlertUpdateMany,
    },
  },
}));

/**
 * Only the side-effecting exports (logging, metrics, email) are replaced. The
 * CHB helpers stay real: `chbBillUsageAmountUSD` and `chbBillPlanAmountUSD`
 * encode the major-unit/USD-only contract these cases exist to pin, and `ChbApiError` is what the job's status
 * branching uses `instanceof` against.
 */
vi.mock("@langfuse/shared/src/server", async () => {
  const { getBillingCycleStart, getBillingCycleEnd } =
    await import("../../../../../packages/shared/src/server/utils/billingCycleHelpers");
  return {
    getBillingCycleStart,
    getBillingCycleEnd,
    logger: {
      info: mockLoggerInfo,
      warn: mockLoggerWarn,
      error: mockLoggerError,
      debug: mockLoggerDebug,
    },
    recordIncrement: mockRecordIncrement,
    traceException: mockTraceException,
    sendCloudSpendAlertEmail: mockSendCloudSpendAlertEmail,
  };
});

vi.mock("../chbApiClient", () => ({
  getChbApiClient: mockGetChbApiClient,
}));

vi.mock("../../../env", () => ({
  env: mockEnv,
}));

import { ChbApiError } from "@langfuse/shared/src/server/ee/clickhouseBilling";

import { handleCloudSpendAlertJob } from "../handleCloudSpendAlertJob";

const createJob = (orgId = "org-1") =>
  ({
    data: { orgId },
  }) as Job<{ orgId: string }>;

const createOrg = (
  cloudConfig: Record<string, unknown>,
  alertOverrides: Partial<{
    id: string;
    title: string;
    threshold: string;
    triggeredAt: Date | null;
  }> = {},
) => ({
  id: "org-1",
  name: "Test Org",
  cloudConfig,
  cloudSpendAlerts: [
    {
      id: alertOverrides.id ?? "alert-1",
      title: alertOverrides.title ?? "Default Spend alert ($200)",
      threshold: { toString: () => alertOverrides.threshold ?? "200" },
      triggeredAt:
        alertOverrides.triggeredAt === undefined
          ? null
          : alertOverrides.triggeredAt,
    },
  ],
});

const CH_ORG_ID = "6dd6ab1d-9e8d-4c1a-8b4f-9a3d1e2c4b5a";

/** A CHB cloudConfig: attached plan present, no Stripe state at all. */
const chbCloudConfig = () => ({
  clickhouse: {
    organizationId: CH_ORG_ID,
    attachedPlanId: "ap_1",
    planCode: "LANGFUSE_CORE",
  },
});

/**
 * A `POST /bills/query` result holding the org's one open bill. Without a
 * `plan`, the bill carries no standing charge, which CHB reports by leaving the
 * field out.
 */
const openBill = (
  amount: number | null,
  currency: string | null = "USD",
  startDate: string | null = "2026-09-01T00:00:00.000Z",
  plan?: { amount: number | null; currency: string | null },
) => [
  {
    id: "bill_1",
    organizationId: CH_ORG_ID,
    startDate,
    endDate: "2026-10-01T00:00:00.000Z",
    usage: { amount, currency, asOf: "2026-09-29T12:00:00.000Z" },
    ...(plan && {
      plan: {
        ...plan,
        // Billed in advance: the fee on this bill covers the next period.
        startDate: "2026-10-01T00:00:00.000Z",
        endDate: "2026-11-01T00:00:00.000Z",
      },
    }),
  },
];

const skipReasons = () =>
  mockRecordIncrement.mock.calls
    .filter(
      (call) =>
        call[0] ===
        "langfuse.queue.cloud_spend_alert_queue.skipped_orgs_missing_billing_config",
    )
    .map((call) => (call[2] as { reason: string }).reason);

describe("handleCloudSpendAlertJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMembershipFindMany.mockResolvedValue([
      { user: { email: "owner@example.com" } },
    ]);
    mockSpendAlertUpdate.mockResolvedValue({});
    mockGetChbApiClient.mockReturnValue({
      queryBills: mockQueryBills,
    });
  });

  it("skips with a healthy span when the Stripe customer id is missing", async () => {
    mockOrganizationFindFirst.mockResolvedValue(
      createOrg({
        plan: "cloud:core",
        stripe: {},
      }),
    );

    await expect(
      handleCloudSpendAlertJob(createJob()),
    ).resolves.toBeUndefined();

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "[CLOUD SPEND ALERTS] Stripe customer id not found for org org-1",
    );
    expect(mockTraceException).not.toHaveBeenCalled();
    expect(mockLoggerError).not.toHaveBeenCalled();
    expect(mockRecordIncrement).toHaveBeenCalledWith(
      "langfuse.queue.cloud_spend_alert_queue.skipped_orgs_missing_billing_config",
      1,
      {
        unit: "organizations",
        reason: "missing_stripe_customer_id",
      },
    );
  });

  it("skips with a healthy span when the Stripe subscription id is missing", async () => {
    mockOrganizationFindFirst.mockResolvedValue(
      createOrg({
        plan: "cloud:core",
        stripe: {
          customerId: "cus_test",
        },
      }),
    );

    await expect(
      handleCloudSpendAlertJob(createJob()),
    ).resolves.toBeUndefined();

    expect(mockLoggerWarn).toHaveBeenCalledWith(
      "[CLOUD SPEND ALERTS] Stripe subscription id not found for org org-1",
    );
    expect(mockTraceException).not.toHaveBeenCalled();
    expect(mockLoggerError).not.toHaveBeenCalled();
    expect(mockRecordIncrement).toHaveBeenCalledWith(
      "langfuse.queue.cloud_spend_alert_queue.skipped_orgs_missing_billing_config",
      1,
      {
        unit: "organizations",
        reason: "missing_stripe_subscription_id",
      },
    );
  });

  describe("ClickHouse-billed organizations", () => {
    it("never reaches for Stripe state", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockResolvedValue(openBill(10));

      await handleCloudSpendAlertJob(createJob());

      // The Stripe branch's skip reasons are what a CHB org used to collect.
      expect(skipReasons()).toEqual([]);
      expect(mockQueryBills).toHaveBeenCalledWith({
        chOrganizationIds: [CH_ORG_ID],
      });
    });

    /**
     * CHB reports the accrued amount in major-unit USD (1250.68 means
     * $1,250.68). Reading it as minor units would put every threshold 100x out
     * of reach.
     */
    it("compares the accrued amount against the threshold as whole USD", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockResolvedValue(openBill(250.75));

      await handleCloudSpendAlertJob(createJob());

      expect(mockSendCloudSpendAlertEmail).toHaveBeenCalledTimes(1);
      expect(mockSendCloudSpendAlertEmail.mock.calls[0]![0]).toMatchObject({
        currentSpend: 250.75,
        threshold: 200,
        recipients: ["owner@example.com"],
      });
      expect(mockSpendAlertUpdate).toHaveBeenCalledWith({
        where: { id: "alert-1" },
        data: { triggeredAt: expect.any(Date) },
      });
    });

    /**
     * The alert is set against the upcoming invoice, base fee included, the
     * same total Stripe's preview invoice reports.
     */
    it("counts the plan fee toward the threshold", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockResolvedValue(
        openBill(150.5, "USD", undefined, { amount: 59, currency: "USD" }),
      );

      await handleCloudSpendAlertJob(createJob());

      expect(mockSendCloudSpendAlertEmail).toHaveBeenCalledTimes(1);
      expect(mockSendCloudSpendAlertEmail.mock.calls[0]![0]).toMatchObject({
        currentSpend: 209.5,
        threshold: 200,
      });
    });

    /**
     * Comparing usage alone would report less than the org owes and alert
     * late, so a plan fee CHB cannot express in USD skips the org instead.
     */
    it("skips when CHB reports a plan fee it cannot express in USD", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockResolvedValue(
        openBill(250, "USD", undefined, { amount: 59, currency: "EUR" }),
      );

      await handleCloudSpendAlertJob(createJob());

      expect(mockSendCloudSpendAlertEmail).not.toHaveBeenCalled();
      expect(skipReasons()).toContain("missing_chb_plan_amount");
    });

    it("does not alert below the threshold", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockResolvedValue(openBill(199.99));

      await handleCloudSpendAlertJob(createJob());

      expect(mockSendCloudSpendAlertEmail).not.toHaveBeenCalled();
      expect(mockSpendAlertUpdate).not.toHaveBeenCalled();
    });

    it("alerts once per billing period", async () => {
      mockOrganizationFindFirst.mockResolvedValue(
        createOrg(chbCloudConfig(), {
          // Already fired inside the period the open bill reports.
          triggeredAt: new Date("2026-09-10T00:00:00.000Z"),
        }),
      );
      mockQueryBills.mockResolvedValue(openBill(250));

      await handleCloudSpendAlertJob(createJob());

      expect(mockSendCloudSpendAlertEmail).not.toHaveBeenCalled();
      expect(mockSpendAlertUpdate).not.toHaveBeenCalled();
    });

    it("alerts again once the period has rolled over", async () => {
      mockOrganizationFindFirst.mockResolvedValue(
        createOrg(chbCloudConfig(), {
          // Fired in the previous period, which the bill's startDate ended.
          triggeredAt: new Date("2026-08-10T00:00:00.000Z"),
        }),
      );
      mockQueryBills.mockResolvedValue(openBill(250));

      await handleCloudSpendAlertJob(createJob());

      expect(mockSendCloudSpendAlertEmail).toHaveBeenCalledTimes(1);
    });

    it("refuses a currency other than USD rather than comparing it", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockResolvedValue(openBill(5000, "EUR"));

      await handleCloudSpendAlertJob(createJob());

      expect(mockSendCloudSpendAlertEmail).not.toHaveBeenCalled();
      expect(skipReasons()).toContain("missing_chb_usage_amount");
    });

    it("skips when CHB reports no period start to scope the alert to", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockResolvedValue(openBill(250, "USD", null));

      await handleCloudSpendAlertJob(createJob());

      expect(mockSendCloudSpendAlertEmail).not.toHaveBeenCalled();
      expect(skipReasons()).toContain("missing_chb_period_start");
    });

    it("skips an org CHB reports no open bill for, without failing", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      // CHB omits an org without an open bill instead of erroring.
      mockQueryBills.mockResolvedValue([]);

      await expect(
        handleCloudSpendAlertJob(createJob()),
      ).resolves.toBeUndefined();

      expect(mockSendCloudSpendAlertEmail).not.toHaveBeenCalled();
      expect(mockTraceException).not.toHaveBeenCalled();
      expect(skipReasons()).toContain("chb_open_bill_not_found");
    });

    /**
     * Unlike the attached-plan route, `/bills/query` has no "not found" of its
     * own: a 4xx means the request itself was refused (a route CHB has not
     * deployed, a token without access), which must fail visibly.
     */
    it("fails on a CHB 4xx without spending the retry budget", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockRejectedValue(new ChbApiError("not found", 404));

      await expect(handleCloudSpendAlertJob(createJob())).rejects.toThrow(
        "not found",
      );

      expect(mockQueryBills).toHaveBeenCalledTimes(1);
      expect(mockTraceException).toHaveBeenCalled();
    });

    it("skips an org whose attached plan was cancelled locally", async () => {
      mockOrganizationFindFirst.mockResolvedValue(
        createOrg({ clickhouse: { organizationId: CH_ORG_ID } }),
      );

      await handleCloudSpendAlertJob(createJob());

      expect(mockQueryBills).not.toHaveBeenCalled();
      expect(skipReasons()).toContain("missing_chb_attached_plan");
    });

    it("skips when CHB is not configured on this deployment", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockGetChbApiClient.mockReturnValue(null);

      await handleCloudSpendAlertJob(createJob());

      expect(skipReasons()).toContain("chb_not_configured");
      expect(mockTraceException).not.toHaveBeenCalled();
    });

    it("retries and rethrows a CHB server error", async () => {
      mockOrganizationFindFirst.mockResolvedValue(createOrg(chbCloudConfig()));
      mockQueryBills.mockRejectedValue(new ChbApiError("boom", 500));

      await expect(handleCloudSpendAlertJob(createJob())).rejects.toThrow(
        "boom",
      );

      expect(mockQueryBills).toHaveBeenCalledTimes(3);
      expect(mockTraceException).toHaveBeenCalled();
      expect(mockRecordIncrement).toHaveBeenCalledWith(
        "langfuse.queue.cloud_spend_alert_queue.skipped_orgs_with_errors",
        1,
        { unit: "organizations" },
      );
    });
  });

  describe("billable unit alerts (manual / marketplace orgs)", () => {
    const manualOrg = ({
      triggeredAt = null,
      cloudCurrentCycleUsage = 1200,
      cloudBillingCycleUpdatedAt = new Date("2026-12-16T11:00:00.000Z"),
    }: {
      triggeredAt?: Date | null;
      cloudCurrentCycleUsage?: number | null;
      cloudBillingCycleUpdatedAt?: Date | null;
    } = {}) => ({
      id: "org-aws",
      name: "Acme Marketplace",
      createdAt: new Date("2026-01-03T00:00:00.000Z"),
      cloudBillingCycleAnchor: null,
      cloudCurrentCycleUsage,
      cloudBillingCycleUpdatedAt,
      cloudConfig: { plan: "Enterprise" },
      cloudSpendAlerts: [
        {
          id: "unit-alert-1",
          title: "Monthly unit cap",
          type: "UNITS",
          threshold: { toString: () => "0" },
          thresholdUnits: BigInt(1000),
          triggeredAt,
        },
      ],
    });

    beforeEach(() => {
      mockEnv.LANGFUSE_CLOUD_UNIT_ALERTS_ENABLED = "false";
      mockSpendAlertUpdateMany.mockResolvedValue({ count: 1 });
      mockSendCloudSpendAlertEmail.mockResolvedValue(true);
    });

    it("does nothing when the feature flag is off by default", async () => {
      mockOrganizationFindFirst.mockResolvedValue(manualOrg());

      await handleCloudSpendAlertJob(
        createJob("org-aws"),
        new Date("2026-12-16T12:00:00.000Z"),
      );

      expect(mockSendCloudSpendAlertEmail).not.toHaveBeenCalled();
    });

    it("skips and logs when cached cycle usage is missing or from a previous billing cycle", async () => {
      mockEnv.LANGFUSE_CLOUD_UNIT_ALERTS_ENABLED = "true";

      mockOrganizationFindFirst.mockResolvedValue(
        manualOrg({ cloudCurrentCycleUsage: null }),
      );
      await handleCloudSpendAlertJob(
        createJob("org-aws"),
        new Date("2026-12-16T12:00:00.000Z"),
      );

      mockOrganizationFindFirst.mockResolvedValue(
        manualOrg({
          cloudBillingCycleUpdatedAt: new Date("2026-12-02T23:00:00.000Z"),
        }),
      );
      await handleCloudSpendAlertJob(
        createJob("org-aws"),
        new Date("2026-12-16T12:00:00.000Z"),
      );

      expect(mockSendCloudSpendAlertEmail).not.toHaveBeenCalled();
      expect(mockSpendAlertUpdateMany).not.toHaveBeenCalled();
      expect(mockLoggerInfo).toHaveBeenCalledWith(
        expect.stringContaining("Skipping unit alerts for org org-aws"),
      );
    });

    it("fires when cloudCurrentCycleUsage >= thresholdUnits and dedups within the period", async () => {
      mockEnv.LANGFUSE_CLOUD_UNIT_ALERTS_ENABLED = "true";
      mockOrganizationFindFirst.mockResolvedValue(manualOrg());

      await handleCloudSpendAlertJob(
        createJob("org-aws"),
        new Date("2026-12-16T12:00:00.000Z"),
      );

      expect(mockSendCloudSpendAlertEmail).toHaveBeenCalledTimes(1);
      expect(mockSendCloudSpendAlertEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          orgId: "org-aws",
          alertType: "UNITS",
          currentSpend: 1200,
          threshold: 1000,
          periodLabel: "Dec 3 – Jan 2, UTC",
        }),
      );

      // Re-run in the same period after triggeredAt was recorded: must not re-send.
      mockOrganizationFindFirst.mockResolvedValue(
        manualOrg({ triggeredAt: new Date("2026-12-16T12:00:00.000Z") }),
      );
      await handleCloudSpendAlertJob(
        createJob("org-aws"),
        new Date("2026-12-16T13:00:00.000Z"),
      );

      expect(mockSendCloudSpendAlertEmail).toHaveBeenCalledTimes(1);
    });

    it("rolls back the period claim if sending email returns false", async () => {
      mockEnv.LANGFUSE_CLOUD_UNIT_ALERTS_ENABLED = "true";
      mockOrganizationFindFirst.mockResolvedValue(
        manualOrg({ cloudCurrentCycleUsage: 1500 }),
      );
      mockSendCloudSpendAlertEmail.mockResolvedValue(false);

      await handleCloudSpendAlertJob(
        createJob("org-aws"),
        new Date("2026-12-16T12:00:00.000Z"),
      );

      expect(mockSpendAlertUpdateMany).toHaveBeenCalledTimes(1);
      expect(mockSpendAlertUpdate).toHaveBeenCalledWith({
        where: { id: "unit-alert-1" },
        data: { triggeredAt: null },
      });
    });
  });
});
