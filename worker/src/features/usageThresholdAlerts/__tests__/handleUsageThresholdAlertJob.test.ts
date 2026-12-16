import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "bullmq";

const {
  mockOrganizationFindFirst,
  mockMembershipFindMany,
  mockAlertUpdateMany,
  mockAlertUpdate,
  mockGetBillableUnitCountsByProjectAndBucket,
  mockGetProjectAdminEmails,
  mockSendUsageThresholdAlertEmail,
  mockLoggerInfo,
  mockLoggerWarn,
  mockLoggerError,
  mockLoggerDebug,
  mockRecordIncrement,
  mockTraceException,
} = vi.hoisted(() => ({
  mockOrganizationFindFirst: vi.fn(),
  mockMembershipFindMany: vi.fn(),
  mockAlertUpdateMany: vi.fn(),
  mockAlertUpdate: vi.fn(),
  mockGetBillableUnitCountsByProjectAndBucket: vi.fn(),
  mockGetProjectAdminEmails: vi.fn(),
  mockSendUsageThresholdAlertEmail: vi.fn(),
  mockLoggerInfo: vi.fn(),
  mockLoggerWarn: vi.fn(),
  mockLoggerError: vi.fn(),
  mockLoggerDebug: vi.fn(),
  mockRecordIncrement: vi.fn(),
  mockTraceException: vi.fn(),
}));

vi.mock("@langfuse/shared", async () => {
  const { hasEntitlementBasedOnPlan } =
    await import("../../../../../packages/shared/src/features/entitlements/entitlements");
  return {
    hasEntitlementBasedOnPlan,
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
    usageThresholdAlert: {
      updateMany: mockAlertUpdateMany,
      update: mockAlertUpdate,
    },
  },
}));

vi.mock("@langfuse/shared/src/server", async () => {
  const {
    getUsageThresholdPeriodWindow,
    isUsageThresholdAlertTriggeredInPeriod,
  } =
    await import("../../../../../packages/shared/src/server/utils/usageThresholdPeriod");
  return {
    getUsageThresholdPeriodWindow,
    isUsageThresholdAlertTriggeredInPeriod,
    getBillableUnitCountsByProjectAndBucket:
      mockGetBillableUnitCountsByProjectAndBucket,
    getProjectAdminEmails: mockGetProjectAdminEmails,
    getOrganizationPlanServerSide: (cloudConfig?: { plan?: string }) => {
      if (cloudConfig?.plan === "Hobby") return "cloud:hobby";
      if (cloudConfig?.plan === "Enterprise") return "cloud:enterprise";
      return "oss";
    },
    sendUsageThresholdAlertEmail: mockSendUsageThresholdAlertEmail,
    logger: {
      info: mockLoggerInfo,
      warn: mockLoggerWarn,
      error: mockLoggerError,
      debug: mockLoggerDebug,
    },
    recordIncrement: mockRecordIncrement,
    traceException: mockTraceException,
  };
});

vi.mock("../../../env", () => ({
  env: {
    LANGFUSE_MIGRATION_V4_WRITE_MODE: "events_only",
    EMAIL_FROM_ADDRESS: "alerts@langfuse.com",
    SMTP_CONNECTION_URL: "smtp://localhost:1025",
    NEXTAUTH_URL: "http://localhost:3000",
  },
}));

import { handleUsageThresholdAlertJob } from "../handleUsageThresholdAlertJob";

const makeJob = (orgId: string) =>
  ({ data: { orgId } }) as Job<{ orgId: string }>;

describe("handleUsageThresholdAlertJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAlertUpdateMany.mockResolvedValue({ count: 1 });
    mockSendUsageThresholdAlertEmail.mockResolvedValue(undefined);
  });

  it("triggers an org-level billing-month alert for an AWS Marketplace / non-Stripe org with per-project breakdown", async () => {
    const now = new Date("2026-12-16T14:25:00.000Z");
    mockOrganizationFindFirst.mockResolvedValue({
      id: "org-aws",
      name: "Acme AWS",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      cloudBillingCycleAnchor: new Date("2026-01-10T00:00:00.000Z"),
      // No Stripe config at all — works purely from billable_events
      cloudConfig: { plan: "Enterprise" },
      projects: [
        { id: "proj-a", name: "Prod API" },
        { id: "proj-b", name: "Staging" },
      ],
      usageThresholdAlerts: [
        {
          id: "alert-1",
          orgId: "org-aws",
          projectId: null,
          title: "Monthly org budget",
          threshold: BigInt(1000),
          period: "BILLING_MONTH",
          triggeredAt: null,
          lastTriggeredPeriodStart: null,
        },
      ],
    });
    mockGetBillableUnitCountsByProjectAndBucket.mockResolvedValue([
      {
        bucket: new Date("2026-12-11T00:00:00.000Z"),
        projectId: "proj-a",
        eventType: "observation",
        count: 850,
      },
      {
        bucket: new Date("2026-12-12T00:00:00.000Z"),
        projectId: "proj-b",
        eventType: "trace",
        count: 350,
      },
    ]);
    mockMembershipFindMany.mockResolvedValue([
      { user: { email: "owner@acme.com" } },
      { user: { email: "admin@acme.com" } },
    ]);

    await handleUsageThresholdAlertJob(makeJob("org-aws"), now);

    expect(mockAlertUpdateMany).toHaveBeenCalledTimes(1);
    expect(mockSendUsageThresholdAlertEmail).toHaveBeenCalledTimes(1);
    expect(mockSendUsageThresholdAlertEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-aws",
        orgName: "Acme AWS",
        projectId: null,
        alertTitle: "Monthly org budget",
        period: "BILLING_MONTH",
        periodStart: new Date("2026-12-10T00:00:00.000Z"),
        currentUsage: 1200,
        threshold: 1000,
        recipients: ["owner@acme.com", "admin@acme.com"],
        projectBreakdown: [
          { projectId: "proj-a", projectName: "Prod API", usage: 850 },
          { projectId: "proj-b", projectName: "Staging", usage: 350 },
        ],
      }),
    );
  });

  it("is idempotent per period and does not send duplicate emails when already triggered or claimed concurrently", async () => {
    const now = new Date("2026-12-16T15:25:00.000Z");
    mockOrganizationFindFirst.mockResolvedValue({
      id: "org-1",
      name: "Acme",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      cloudBillingCycleAnchor: new Date("2026-01-10T00:00:00.000Z"),
      cloudConfig: null, // self-hosted
      projects: [{ id: "proj-a", name: "Prod" }],
      usageThresholdAlerts: [
        {
          id: "alert-already",
          orgId: "org-1",
          projectId: null,
          title: "Already sent",
          threshold: BigInt(100),
          period: "BILLING_MONTH",
          triggeredAt: new Date("2026-12-16T14:25:00.000Z"),
          lastTriggeredPeriodStart: new Date("2026-12-10T00:00:00.000Z"),
        },
        {
          id: "alert-race",
          orgId: "org-1",
          projectId: null,
          title: "Concurrent claim",
          threshold: BigInt(100),
          period: "BILLING_MONTH",
          triggeredAt: null,
          lastTriggeredPeriodStart: null,
        },
      ],
    });
    mockGetBillableUnitCountsByProjectAndBucket.mockResolvedValue([
      {
        bucket: new Date("2026-12-16T00:00:00.000Z"),
        projectId: "proj-a",
        eventType: "observation",
        count: 500,
      },
    ]);
    mockAlertUpdateMany.mockResolvedValue({ count: 0 });

    await handleUsageThresholdAlertJob(makeJob("org-1"), now);

    // alert-already skipped before claim; alert-race lost atomic claim (count: 0)
    expect(mockAlertUpdateMany).toHaveBeenCalledTimes(1);
    expect(mockSendUsageThresholdAlertEmail).not.toHaveBeenCalled();
  });

  it("triggers project-level daily alert on a new UTC day and emails project admins", async () => {
    const now = new Date("2026-12-16T10:00:00.000Z");
    mockOrganizationFindFirst.mockResolvedValue({
      id: "org-1",
      name: "Acme",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      cloudBillingCycleAnchor: null,
      cloudConfig: null,
      projects: [
        { id: "proj-a", name: "Prod" },
        { id: "proj-b", name: "Dev" },
      ],
      usageThresholdAlerts: [
        {
          id: "alert-daily",
          orgId: "org-1",
          projectId: "proj-a",
          title: "Daily Prod cap",
          threshold: BigInt(500),
          period: "DAY",
          // Triggered yesterday — should trigger again today
          triggeredAt: new Date("2026-12-15T18:00:00.000Z"),
          lastTriggeredPeriodStart: new Date("2026-12-15T00:00:00.000Z"),
        },
      ],
    });
    mockGetBillableUnitCountsByProjectAndBucket.mockResolvedValue([
      {
        bucket: new Date("2026-12-16T00:00:00.000Z"),
        projectId: "proj-a",
        eventType: "observation",
        count: 600,
      },
      {
        bucket: new Date("2026-12-16T00:00:00.000Z"),
        projectId: "proj-b",
        eventType: "observation",
        count: 1000,
      },
    ]);
    mockGetProjectAdminEmails.mockResolvedValue(["proj-admin@acme.com"]);

    await handleUsageThresholdAlertJob(makeJob("org-1"), now);

    expect(mockGetProjectAdminEmails).toHaveBeenCalledWith("proj-a");
    expect(mockSendUsageThresholdAlertEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "proj-a",
        projectName: "Prod",
        period: "DAY",
        periodStart: new Date("2026-12-16T00:00:00.000Z"),
        currentUsage: 600,
        threshold: 500,
        projectBreakdown: undefined,
        recipients: ["proj-admin@acme.com"],
      }),
    );
  });

  it("rolls back the period claim if sending email fails so retries can deliver", async () => {
    const now = new Date("2026-12-16T10:00:00.000Z");
    const prevTriggeredAt = new Date("2026-11-12T00:00:00.000Z");
    const prevPeriodStart = new Date("2026-11-01T00:00:00.000Z");
    mockOrganizationFindFirst.mockResolvedValue({
      id: "org-1",
      name: "Acme",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      cloudBillingCycleAnchor: null,
      cloudConfig: null,
      projects: [{ id: "proj-a", name: "Prod" }],
      usageThresholdAlerts: [
        {
          id: "alert-retry",
          orgId: "org-1",
          projectId: null,
          title: "Monthly cap",
          threshold: BigInt(100),
          period: "BILLING_MONTH",
          triggeredAt: prevTriggeredAt,
          lastTriggeredPeriodStart: prevPeriodStart,
        },
      ],
    });
    mockGetBillableUnitCountsByProjectAndBucket.mockResolvedValue([
      {
        bucket: new Date("2026-12-16T00:00:00.000Z"),
        projectId: "proj-a",
        eventType: "trace",
        count: 250,
      },
    ]);
    mockMembershipFindMany.mockResolvedValue([
      { user: { email: "owner@acme.com" } },
    ]);
    mockSendUsageThresholdAlertEmail.mockRejectedValue(
      new Error("SMTP timeout"),
    );

    await expect(
      handleUsageThresholdAlertJob(makeJob("org-1"), now),
    ).rejects.toThrow("SMTP timeout");

    expect(mockAlertUpdate).toHaveBeenCalledWith({
      where: { id: "alert-retry" },
      data: {
        triggeredAt: prevTriggeredAt,
        lastTriggeredPeriodStart: prevPeriodStart,
      },
    });
  });

  it("skips organizations on plans without the usage-threshold-alerts entitlement", async () => {
    mockOrganizationFindFirst.mockResolvedValue({
      id: "org-hobby",
      name: "Hobby Org",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      cloudBillingCycleAnchor: null,
      cloudConfig: { plan: "Hobby" },
      projects: [{ id: "proj-a", name: "Prod" }],
      usageThresholdAlerts: [
        {
          id: "alert-1",
          orgId: "org-hobby",
          projectId: null,
          title: "Old alert",
          threshold: BigInt(10),
          period: "BILLING_MONTH",
          triggeredAt: null,
          lastTriggeredPeriodStart: null,
        },
      ],
    });

    await handleUsageThresholdAlertJob(
      makeJob("org-hobby"),
      new Date("2026-12-16T10:00:00.000Z"),
    );

    expect(mockGetBillableUnitCountsByProjectAndBucket).not.toHaveBeenCalled();
    expect(mockSendUsageThresholdAlertEmail).not.toHaveBeenCalled();
  });
});
