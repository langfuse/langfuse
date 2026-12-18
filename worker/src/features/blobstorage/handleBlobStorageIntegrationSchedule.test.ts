import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  findMany,
  findUnique,
  findUniqueOrganization,
  updateMany,
  addBulk,
  recordDistribution,
  recordIncrement,
  notifyBlobStorageExportFailed,
  getOrganizationPlanServerSide,
} = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  findUniqueOrganization: vi.fn(),
  updateMany: vi.fn(),
  addBulk: vi.fn(),
  recordDistribution: vi.fn(),
  recordIncrement: vi.fn(),
  notifyBlobStorageExportFailed: vi.fn(),
  getOrganizationPlanServerSide: vi.fn(),
}));

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    blobStorageIntegration: { findMany, updateMany },
    project: { findUnique },
    organization: { findUnique: findUniqueOrganization },
  },
}));

vi.mock("./terminalExportError", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./terminalExportError")>()),
  notifyBlobStorageExportFailed,
}));

vi.mock("@langfuse/shared/src/server", () => ({
  BlobStorageIntegrationProcessingQueue: {
    getInstance: () => ({ addBulk, clean: vi.fn() }),
  },
  QueueJobs: {
    BlobStorageIntegrationProcessingJob: "job",
    BlobStorageIntegrationOrgProcessingJob: "org-job",
  },
  BLOB_STORAGE_SCHEDULER_INTERVAL_MINUTES: 20,
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  recordDistribution,
  recordIncrement,
  getOrganizationPlanServerSide,
}));

import { handleBlobStorageIntegrationSchedule } from "./handleBlobStorageIntegrationSchedule";
import {
  AUDIT_LOG_EXPORT_PLAN_DISABLED_ERROR,
  PLAN_DISABLED_ERROR,
} from "./planDisable";
import { EXPORT_STALENESS_METRIC } from "../../services/exportStalenessMetric";
import { BLOB_INTEGRATION_DISABLED_METRIC } from "./isCustomerFaultError";

const withCloudConfig = (cloudConfig: unknown) => ({
  project: { organization: { cloudConfig } },
});

describe("handleBlobStorageIntegrationSchedule", () => {
  const now = new Date("2026-09-28T12:00:00.000Z");

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now });
    // Self-hosted: every plan includes scheduled exports.
    getOrganizationPlanServerSide.mockReturnValue("oss");
    // The disable path re-reads the organization; by default its plan is
    // unchanged since the tick's snapshot.
    findUnique.mockImplementation(
      async ({ where }: { where: { id: string } }) => {
        const rows: { projectId: string; project: unknown }[] =
          await findMany.mock.results[0].value;
        return rows.find((row) => row.projectId === where.id)?.project;
      },
    );
  });

  it("emits staleness for every enabled integration but enqueues only due ones", async () => {
    findMany.mockResolvedValue([
      {
        id: "integration-due",
        projectId: "due",
        exportFrequency: "every_20_minutes",
        lastSyncAt: new Date("2026-09-28T11:20:00.000Z"),
        nextSyncAt: new Date("2026-09-28T11:59:00.000Z"),
        backfill: false,
        ...withCloudConfig(null),
      },
      {
        // Stalled: watermark is a day old but nextSyncAt says not due.
        id: "integration-stalled",
        projectId: "stalled",
        exportFrequency: "hourly",
        lastSyncAt: new Date("2026-09-27T12:00:00.000Z"),
        nextSyncAt: new Date("2026-09-28T13:00:00.000Z"),
        backfill: true,
        ...withCloudConfig(null),
      },
      {
        id: "integration-never-synced",
        projectId: "never-synced",
        exportFrequency: "daily",
        lastSyncAt: null,
        nextSyncAt: null,
        backfill: true,
        ...withCloudConfig(null),
      },
    ]);

    await handleBlobStorageIntegrationSchedule();

    expect(recordDistribution.mock.calls).toEqual([
      [
        EXPORT_STALENESS_METRIC,
        40 * 60,
        {
          integration: "blob_storage",
          window: "20m",
          backfill: "false",
          unit: "seconds",
        },
      ],
      [
        EXPORT_STALENESS_METRIC,
        24 * 60 * 60,
        {
          integration: "blob_storage",
          window: "1h",
          backfill: "true",
          unit: "seconds",
        },
      ],
    ]);
    const enqueued = addBulk.mock.calls[0][0].map(
      (job: { data: { payload: { projectId: string } } }) =>
        job.data.payload.projectId,
    );
    expect(enqueued).toEqual(["due", "never-synced"]);
    // The jobId dedupes a window against a catch-up job for the same window.
    expect(
      addBulk.mock.calls[0][0].map((job: { opts: unknown }) => job.opts),
    ).toEqual([
      { jobId: "due-2026-09-28T11:20:00.000Z", removeOnFail: true },
      { jobId: "never-synced-", removeOnFail: true },
    ]);
  });

  it("enqueues an export due at this run despite a slightly slow clock, but not one due at the next run", async () => {
    // The 12:00 run reads a clock 30 s behind.
    vi.setSystemTime(new Date("2026-09-28T11:59:30.000Z"));
    findMany.mockResolvedValue([
      {
        projectId: "due-now",
        exportFrequency: "hourly",
        lastSyncAt: new Date("2026-09-28T10:40:00.000Z"),
        nextSyncAt: new Date("2026-09-28T12:00:00.000Z"),
        backfill: false,
        ...withCloudConfig(null),
      },
      {
        projectId: "due-next-run",
        exportFrequency: "hourly",
        lastSyncAt: new Date("2026-09-28T11:00:00.000Z"),
        nextSyncAt: new Date("2026-09-28T12:20:00.000Z"),
        backfill: false,
        ...withCloudConfig(null),
      },
    ]);

    await handleBlobStorageIntegrationSchedule();

    const enqueued = addBulk.mock.calls[0][0].map(
      (job: { data: { payload: { projectId: string } } }) =>
        job.data.payload.projectId,
    );
    expect(enqueued).toEqual(["due-now"]);
  });

  it("emits staleness even when nothing is due", async () => {
    findMany.mockResolvedValue([
      {
        id: "integration-stalled",
        projectId: "stalled",
        exportFrequency: "monthly",
        lastSyncAt: new Date("2026-09-28T10:00:00.000Z"),
        nextSyncAt: new Date("2026-09-28T13:00:00.000Z"),
        backfill: false,
        ...withCloudConfig(null),
      },
    ]);

    await handleBlobStorageIntegrationSchedule();

    expect(recordDistribution).toHaveBeenCalledWith(
      EXPORT_STALENESS_METRIC,
      2 * 60 * 60,
      {
        integration: "blob_storage",
        window: "unknown",
        backfill: "false",
        unit: "seconds",
      },
    );
    expect(addBulk).not.toHaveBeenCalled();
  });

  describe("on Cloud", () => {
    beforeEach(() => {
      getOrganizationPlanServerSide.mockImplementation(
        (cloudConfig?: { plan?: string }) =>
          cloudConfig?.plan === "Team" ? "cloud:team" : "cloud:pro",
      );
    });

    it("disables integrations whose plan lost scheduled exports instead of enqueueing them", async () => {
      const due = {
        exportFrequency: "hourly",
        lastSyncAt: new Date("2026-09-28T10:00:00.000Z"),
        nextSyncAt: new Date("2026-09-28T11:00:00.000Z"),
        backfill: false,
      };
      findMany.mockResolvedValue([
        {
          ...due,
          id: "integration-team",
          projectId: "team",
          ...withCloudConfig({ plan: "Team" }),
        },
        {
          ...due,
          id: "integration-pro",
          projectId: "pro",
          ...withCloudConfig({ plan: "Pro" }),
        },
      ]);
      updateMany.mockResolvedValue({ count: 1 });

      await handleBlobStorageIntegrationSchedule();

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: "integration-pro", enabled: true },
        data: {
          enabled: false,
          lastError: PLAN_DISABLED_ERROR,
          lastErrorAt: now,
        },
      });
      expect(recordIncrement).toHaveBeenCalledWith(
        BLOB_INTEGRATION_DISABLED_METRIC,
        1,
        { reason: "plan" },
      );
      expect(notifyBlobStorageExportFailed).toHaveBeenCalledWith(
        { integrationId: "integration-pro", projectId: "pro" },
        { disabledMessage: expect.any(Function) },
      );
      expect(recordDistribution).toHaveBeenCalledTimes(1);
      const enqueued = addBulk.mock.calls[0][0].map(
        (job: { data: { payload: { projectId: string } } }) =>
          job.data.payload.projectId,
      );
      expect(enqueued).toEqual(["team"]);
    });

    it.each([
      {
        label: "a ClickHouse Billing plan code it does not recognize",
        cloudConfig: {
          clickhouse: {
            organizationId: "0d5e6f7a-1b2c-4d3e-8f9a-0b1c2d3e4f5a",
            planCode: "scale",
          },
        },
      },
      {
        label: "an attached ClickHouse Billing plan without a plan code",
        cloudConfig: {
          clickhouse: {
            organizationId: "0d5e6f7a-1b2c-4d3e-8f9a-0b1c2d3e4f5a",
            attachedPlanId: "plan_1",
          },
        },
      },
      {
        label: "a Stripe product id missing from the product map",
        cloudConfig: {
          stripe: { customerId: "cus_1", activeProductId: "prod_unknown" },
        },
      },
    ])("keeps exporting for $label", async ({ cloudConfig }) => {
      findMany.mockResolvedValue([
        {
          id: "integration-unknown-plan",
          projectId: "unknown-plan",
          exportFrequency: "hourly",
          lastSyncAt: null,
          nextSyncAt: null,
          backfill: false,
          ...withCloudConfig(cloudConfig),
        },
      ]);

      await handleBlobStorageIntegrationSchedule();

      expect(updateMany).not.toHaveBeenCalled();
      expect(addBulk).toHaveBeenCalledTimes(1);
    });

    it("disables a ClickHouse Billing org whose plan was cancelled", async () => {
      findMany.mockResolvedValue([
        {
          id: "integration-chb-cancelled",
          projectId: "chb-cancelled",
          exportFrequency: "hourly",
          lastSyncAt: null,
          nextSyncAt: null,
          backfill: false,
          ...withCloudConfig({
            clickhouse: {
              organizationId: "0d5e6f7a-1b2c-4d3e-8f9a-0b1c2d3e4f5a",
            },
          }),
        },
      ]);
      updateMany.mockResolvedValue({ count: 1 });

      await handleBlobStorageIntegrationSchedule();

      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "integration-chb-cancelled", enabled: true },
        }),
      );
      expect(addBulk).not.toHaveBeenCalled();
    });

    it("enqueues an organization's audit log export only with audit logs in its plan", async () => {
      const due = {
        exportFrequency: "hourly",
        lastSyncAt: new Date("2026-09-28T10:00:00.000Z"),
        nextSyncAt: new Date("2026-09-28T11:00:00.000Z"),
        backfill: false,
      };
      // Team includes scheduled exports but not audit logs.
      getOrganizationPlanServerSide.mockImplementation(
        (cloudConfig?: { plan?: string }) =>
          cloudConfig?.plan === "Enterprise"
            ? "cloud:enterprise"
            : "cloud:team",
      );
      const orgRows = [
        {
          ...due,
          id: "bsi-ent",
          orgId: "ent",
          org: { cloudConfig: { plan: "Enterprise" } },
        },
        {
          ...due,
          id: "bsi-team",
          orgId: "team-org",
          org: { cloudConfig: { plan: "Team" } },
        },
      ];
      findMany.mockImplementation(
        async ({ where }: { where: { scope: string } }) =>
          where.scope === "ORGANIZATION"
            ? orgRows
            : [
                {
                  ...due,
                  id: "team",
                  projectId: "team",
                  ...withCloudConfig({ plan: "Team" }),
                },
              ],
      );
      findUniqueOrganization.mockResolvedValue({
        cloudConfig: { plan: "Team" },
      });
      updateMany.mockResolvedValue({ count: 1 });

      await handleBlobStorageIntegrationSchedule();

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: "bsi-team", enabled: true },
        data: {
          enabled: false,
          lastError: AUDIT_LOG_EXPORT_PLAN_DISABLED_ERROR,
          lastErrorAt: now,
        },
      });
      expect(notifyBlobStorageExportFailed).toHaveBeenCalledWith(
        { integrationId: "bsi-team", orgId: "team-org" },
        { disabledMessage: expect.any(Function) },
      );
      const enqueued = addBulk.mock.calls[0][0].map(
        (job: { name: string; data: { payload: unknown } }) => [
          job.name,
          job.data.payload,
        ],
      );
      expect(enqueued).toEqual([
        ["job", { projectId: "team" }],
        ["org-job", { orgId: "ent" }],
      ]);
    });

    it("keeps an integration whose organization upgraded after the tick read its plan", async () => {
      findMany.mockResolvedValue([
        {
          id: "integration-upgraded",
          projectId: "upgraded",
          exportFrequency: "hourly",
          lastSyncAt: null,
          nextSyncAt: null,
          backfill: false,
          ...withCloudConfig({ plan: "Pro" }),
        },
      ]);
      findUnique.mockResolvedValue(withCloudConfig({ plan: "Team" }).project);

      await handleBlobStorageIntegrationSchedule();

      expect(updateMany).not.toHaveBeenCalled();
      expect(notifyBlobStorageExportFailed).not.toHaveBeenCalled();
    });

    it("does not notify when another tick already disabled the integration", async () => {
      findMany.mockResolvedValue([
        {
          id: "integration-hobby",
          projectId: "hobby",
          exportFrequency: "hourly",
          lastSyncAt: null,
          nextSyncAt: null,
          backfill: false,
          ...withCloudConfig(null),
        },
      ]);
      updateMany.mockResolvedValue({ count: 0 });

      await handleBlobStorageIntegrationSchedule();

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(recordIncrement).not.toHaveBeenCalled();
      expect(notifyBlobStorageExportFailed).not.toHaveBeenCalled();
      expect(addBulk).not.toHaveBeenCalled();
    });
  });
});
