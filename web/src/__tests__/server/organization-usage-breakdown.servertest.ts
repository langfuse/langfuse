import { randomUUID } from "crypto";
import { prisma, type Role } from "@langfuse/shared/src/db";
import {
  type BillableEventType,
  clickhouseClient,
  createObservation,
  createObservationsCh,
  createScoresCh,
  createTrace,
  createTraceScore,
  createTracesCh,
  getBillableUnitCountsByProjectInWindow,
  getBillableUnitCountsForAllProjectsInRange,
} from "@langfuse/shared/src/server";
import type { Session } from "next-auth";
import { CACHED_CYCLE_USAGE_MAX_AGE_MS } from "@/src/ee/features/billing/server/cachedCycleUsage";
import { type ChbApiClient } from "@/src/ee/features/billing/server/chb/chbApiClient";
import { ChbBillingService } from "@/src/ee/features/billing/server/chb/chbBillingService";
import { createBillingServiceFromContext } from "@/src/ee/features/billing/server/stripe/stripeBillingService";
import { getOrgUsageBreakdown } from "@/src/features/organization-usage/server/usageBreakdown";
import { appRouter } from "@/src/server/api/root";
import {
  createInnerTRPCContext,
  type OrgAuthedContext,
} from "@/src/server/api/trpc";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const createOrgWithProjects = async (
  projects: { name: string; deleted?: boolean }[],
) => {
  const org = await prisma.organization.create({
    data: { id: randomUUID(), name: randomUUID() },
  });
  const created = await Promise.all(
    projects.map((project) =>
      prisma.project.create({
        data: {
          id: randomUUID(),
          name: project.name,
          orgId: org.id,
          deletedAt: project.deleted ? new Date() : null,
        },
      }),
    ),
  );
  return { orgId: org.id, projectIds: created.map((project) => project.id) };
};

const callerWithOrgRole = (orgId: string, role: Role) => {
  const session: Session = createSession({
    user: { canCreateOrganizations: false },
    organizations: [{ id: orgId, role, name: "Org", plan: "oss" }],
    environment: { selfHostedInstancePlan: "oss" },
  });
  const ctx = createInnerTRPCContext({ session, headers: {} });
  return appRouter.createCaller({ ...ctx, prisma });
};

/** Inserts ledger rows directly, to place them at chosen ingestion times. */
const insertBillableEvents = (
  rows: Array<{
    projectId: string;
    eventType: BillableEventType;
    eventId: string;
    at: string;
  }>,
) =>
  clickhouseClient().insert({
    table: "billable_events",
    format: "JSONEachRow",
    values: rows.map((row) => ({
      ingested_at: row.at.slice(0, 19).replace("T", " "),
      project_id: row.projectId,
      event_type: row.eventType,
      event_id: row.eventId,
      event_time: row.at.slice(0, 19).replace("T", " "),
      event_bytes: 0,
    })),
  });

const sortRows = <
  T extends { bucket: string; projectId: string; unitType: string },
>(
  rows: T[],
) =>
  [...rows].sort(
    (a, b) =>
      a.bucket.localeCompare(b.bucket) ||
      a.projectId.localeCompare(b.projectId) ||
      a.unitType.localeCompare(b.unitType),
  );

describe("getOrgUsageBreakdown", () => {
  it("counts billable units of the org's live projects by created_at in legacy mode", async () => {
    const {
      orgId,
      projectIds: [alpha, beta, deleted],
    } = await createOrgWithProjects([
      { name: "alpha" },
      { name: "beta" },
      { name: "gone", deleted: true },
    ]);
    const {
      projectIds: [otherOrgProject],
    } = await createOrgWithProjects([{ name: "other" }]);

    await createTracesCh([
      // Billed when ingested, not when the trace happened
      createTrace({
        project_id: alpha,
        timestamp: new Date("2026-07-01T10:00:00Z"),
        created_at: new Date("2026-08-03T10:00:00Z"),
      }),
      // `to` is exclusive
      createTrace({
        project_id: alpha,
        created_at: new Date("2026-08-06T00:00:00Z"),
      }),
      createTrace({
        project_id: deleted,
        created_at: new Date("2026-08-03T10:00:00Z"),
      }),
      createTrace({
        project_id: otherOrgProject,
        created_at: new Date("2026-08-03T10:00:00Z"),
      }),
    ]);
    await createObservationsCh([
      createObservation({
        project_id: alpha,
        created_at: new Date("2026-08-04T01:00:00Z"),
      }),
      createObservation({
        project_id: alpha,
        created_at: new Date("2026-08-04T23:59:00Z"),
      }),
    ]);
    await createScoresCh([
      createTraceScore({
        project_id: beta,
        created_at: new Date("2026-08-04T12:00:00Z"),
      }),
      createTraceScore({
        project_id: beta,
        data_type: "CORRECTION",
        created_at: new Date("2026-08-04T12:00:00Z"),
      }),
    ]);

    const result = await getOrgUsageBreakdown({
      prisma,
      orgId,
      from: new Date("2026-08-03T00:00:00Z"),
      to: new Date("2026-08-06T00:00:00Z"),
      writeMode: "legacy",
    });

    expect(result.granularity).toBe("day");
    expect(result.usageRecordedFrom).toBeNull();
    expect(result.buckets).toEqual([
      "2026-08-03T00:00:00.000Z",
      "2026-08-04T00:00:00.000Z",
      "2026-08-05T00:00:00.000Z",
    ]);
    expect(result.projects).toEqual([
      { id: alpha, name: "alpha" },
      { id: beta, name: "beta" },
    ]);
    expect(sortRows(result.rows)).toEqual(
      sortRows([
        {
          bucket: "2026-08-03T00:00:00.000Z",
          projectId: alpha,
          unitType: "traces",
          count: 1,
        },
        {
          bucket: "2026-08-04T00:00:00.000Z",
          projectId: alpha,
          unitType: "observations",
          count: 2,
        },
        {
          bucket: "2026-08-04T00:00:00.000Z",
          projectId: beta,
          unitType: "scores",
          count: 1,
        },
      ]),
    );
  });

  it("reads the billable_events ledger once the events tables are written", async () => {
    const {
      orgId,
      projectIds: [alpha, deleted],
    } = await createOrgWithProjects([
      { name: "alpha" },
      { name: "gone", deleted: true },
    ]);
    const {
      projectIds: [otherOrgProject],
    } = await createOrgWithProjects([{ name: "other" }]);

    await insertBillableEvents([
      // Ingested twice in one bucket, so counted once
      {
        projectId: alpha,
        eventType: "trace",
        eventId: "t-1",
        at: "2026-08-03T10:00:00Z",
      },
      {
        projectId: alpha,
        eventType: "trace",
        eventId: "t-1",
        at: "2026-08-03T11:00:00Z",
      },
      {
        projectId: alpha,
        eventType: "observation",
        eventId: "o-1",
        at: "2026-08-04T01:00:00Z",
      },
      {
        projectId: alpha,
        eventType: "topic_facet_summary",
        eventId: "f-1",
        at: "2026-08-04T02:00:00Z",
      },
      {
        projectId: deleted,
        eventType: "score",
        eventId: "s-1",
        at: "2026-08-04T12:00:00Z",
      },
      {
        projectId: otherOrgProject,
        eventType: "score",
        eventId: "s-2",
        at: "2026-08-04T12:00:00Z",
      },
    ]);
    // Deletes and retention do not lower billed usage, so the legacy tables
    // are not read.
    await createTracesCh([
      createTrace({
        project_id: alpha,
        created_at: new Date("2026-08-05T10:00:00Z"),
      }),
    ]);

    for (const writeMode of ["dual", "events_only"] as const) {
      const result = await getOrgUsageBreakdown({
        prisma,
        orgId,
        from: new Date("2026-08-03T00:00:00Z"),
        to: new Date("2026-08-06T00:00:00Z"),
        writeMode,
      });

      expect(sortRows(result.rows)).toEqual(
        sortRows([
          {
            bucket: "2026-08-03T00:00:00.000Z",
            projectId: alpha,
            unitType: "traces",
            count: 1,
          },
          {
            bucket: "2026-08-04T00:00:00.000Z",
            projectId: alpha,
            unitType: "observations",
            count: 1,
          },
          {
            bucket: "2026-08-04T00:00:00.000Z",
            projectId: alpha,
            unitType: "topicFacetSummaries",
            count: 1,
          },
        ]),
      );
      expect(
        new Date(result.usageRecordedFrom ?? "").getTime(),
      ).toBeLessThanOrEqual(new Date("2026-08-03T10:00:00Z").getTime());
    }
  });

  it("puts ClickHouse week buckets on the generated Monday axis", async () => {
    const {
      orgId,
      projectIds: [projectId],
    } = await createOrgWithProjects([{ name: "weekly" }]);

    await createTracesCh([
      // Wednesday
      createTrace({
        project_id: projectId,
        created_at: new Date("2026-06-10T15:00:00Z"),
      }),
    ]);

    const result = await getOrgUsageBreakdown({
      prisma,
      orgId,
      from: new Date("2026-05-01T00:00:00Z"),
      to: new Date("2026-07-15T00:00:00Z"),
      writeMode: "legacy",
    });

    expect(result.granularity).toBe("week");
    expect(result.buckets[0]).toBe("2026-04-27T00:00:00.000Z");
    expect(result.rows).toEqual([
      {
        bucket: "2026-06-08T00:00:00.000Z",
        projectId,
        unitType: "traces",
        count: 1,
      },
    ]);
    expect(result.buckets).toContain(result.rows[0].bucket);
  });
});

const sumCounts = (rows: Array<{ count: number }>) =>
  rows.reduce((sum, row) => sum + row.count, 0);

describe("billing period totals", () => {
  it("matches the daily chart sum and treats coarser or invoice totals as approximate", async () => {
    const {
      orgId,
      projectIds: [live, deleted],
    } = await createOrgWithProjects([
      { name: "live" },
      { name: "gone", deleted: true },
    ]);

    // One id twice in a day counts once. The same id on two days counts in
    // each daily bucket and once in the week that contains both.
    await insertBillableEvents([
      {
        projectId: live,
        eventType: "trace",
        eventId: "t-1",
        at: "2026-06-10T10:00:00Z",
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "t-1",
        at: "2026-06-10T11:00:00Z",
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "t-2",
        at: "2026-06-10T23:00:00Z",
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "t-2",
        at: "2026-06-11T01:00:00Z",
      },
      {
        projectId: deleted,
        eventType: "score",
        eventId: "t-3",
        at: "2026-06-10T12:00:00Z",
      },
    ]);

    const from = new Date("2026-05-01T00:00:00Z");
    const to = new Date("2026-08-01T00:00:00Z");
    const breakdown = await getOrgUsageBreakdown({
      prisma,
      orgId,
      from,
      to,
      writeMode: "events_only",
    });

    // Headline for the cached cycle and for ClickHouse Billing: sum of
    // per-day uniqCombined counts on live projects. Soft-deleted projects are
    // omitted, same as the chart. Empty days add nothing.
    const liveProjectIds = new Set(
      breakdown.projects.map((project) => project.id),
    );
    let headline = 0;
    for (const day of ["2026-06-10", "2026-06-11"]) {
      const dayStart = new Date(`${day}T00:00:00.000Z`);
      const dayEnd = new Date(dayStart);
      dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);
      const counts = await getBillableUnitCountsForAllProjectsInRange({
        from: dayStart,
        to: dayEnd,
      });
      headline += sumCounts(
        counts.filter((row) => liveProjectIds.has(row.projectId)),
      );
    }

    expect(breakdown.granularity).toBe("week");
    expect(breakdown.projects.map((project) => project.id)).toEqual([live]);
    expect(headline).toBe(3);

    const daily = await getOrgUsageBreakdown({
      prisma,
      orgId,
      from,
      to,
      granularity: "day",
      writeMode: "events_only",
    });
    expect(daily.granularity).toBe("day");
    expect(sumCounts(daily.rows)).toBe(headline);
    expect(daily.dayTotal).toBe(headline);
    // The number shown for the billing period stays on daily buckets, even
    // when the bars switch to weeks past 62 days.
    expect(breakdown.dayTotal).toBe(headline);
    // Summing weekly uniqCombined counts the id that spans two days once.
    expect(sumCounts(breakdown.rows)).toBe(2);

    // Stripe's preview-invoice quantity is uniqExact over the period (and
    // drops ids seen in the 24 hours before it). It is not the daily sum:
    // t-2 is one invoice unit and two daily units. uniqCombined matches
    // uniqExact for these small counts, so the gap is the window, not the
    // estimator.
    const invoiceStyle = sumCounts(
      await getBillableUnitCountsByProjectInWindow({
        windowFrom: from,
        windowTo: to,
        projectId: live,
      }),
    );
    expect(invoiceStyle).toBe(2);
    expect(invoiceStyle).toBeLessThan(headline);
  });

  it("matches headline getUsage to the daily chart sum for an unsubscribed org when cache is missing or stale", async () => {
    const now = new Date();
    const cycleStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 3),
    );
    const day1 = new Date(cycleStart.getTime() + 24 * 60 * 60 * 1000);
    const day2 = new Date(cycleStart.getTime() + 2 * 24 * 60 * 60 * 1000);

    const {
      orgId,
      projectIds: [live, deleted],
    } = await createOrgWithProjects([
      { name: "unsub-live" },
      { name: "unsub-gone", deleted: true },
    ]);
    await prisma.organization.update({
      where: { id: orgId },
      data: {
        cloudBillingCycleAnchor: cycleStart,
        cloudCurrentCycleUsage: null,
        cloudBillingCycleUpdatedAt: null,
      },
    });

    await insertBillableEvents([
      {
        projectId: live,
        eventType: "trace",
        eventId: "u-1",
        at: new Date(day1.getTime() + 10 * 60 * 60 * 1000).toISOString(),
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "u-1",
        at: new Date(day1.getTime() + 11 * 60 * 60 * 1000).toISOString(),
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "u-2",
        at: new Date(day1.getTime() + 23 * 60 * 60 * 1000).toISOString(),
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "u-2",
        at: new Date(day2.getTime() + 1 * 60 * 60 * 1000).toISOString(),
      },
      {
        projectId: deleted,
        eventType: "score",
        eventId: "u-3",
        at: new Date(day1.getTime() + 12 * 60 * 60 * 1000).toISOString(),
      },
    ]);

    const ctx = {
      ...createInnerTRPCContext({
        session: createSession({
          organizations: [{ id: orgId, role: "OWNER", name: "Org" }],
        }),
        headers: {},
      }),
      prisma,
    } as unknown as OrgAuthedContext;
    const service = createBillingServiceFromContext(ctx);

    const headline = await service.getUsage(orgId);
    const chart = await getOrgUsageBreakdown({
      prisma,
      orgId,
      from: headline.billingPeriod.start,
      to: headline.billingPeriod.end,
      granularity: "day",
    });

    expect(headline.usageCount).toBe(3);
    expect(headline.usageCount).toBe(chart.dayTotal);
    expect(headline.usageCount).toBe(sumCounts(chart.rows));

    // A stale cached 0 (older than CACHED_CYCLE_USAGE_MAX_AGE_MS) must not
    // mask live usage.
    await prisma.organization.update({
      where: { id: orgId },
      data: {
        cloudCurrentCycleUsage: 0,
        cloudBillingCycleUpdatedAt: new Date(
          Date.now() - CACHED_CYCLE_USAGE_MAX_AGE_MS - 60_000,
        ),
      },
    });
    const staleHeadline = await service.getUsage(orgId);
    expect(staleHeadline.usageCount).toBe(chart.dayTotal);
  });

  it("matches headline getUsage to the daily chart sum for a subscribed org", async () => {
    const now = new Date();
    const periodStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 4),
    );
    const periodEnd = new Date(
      periodStart.getTime() + 30 * 24 * 60 * 60 * 1000,
    );
    const day1 = new Date(periodStart.getTime() + 24 * 60 * 60 * 1000);
    const day2 = new Date(periodStart.getTime() + 2 * 24 * 60 * 60 * 1000);

    const {
      orgId,
      projectIds: [live, deleted],
    } = await createOrgWithProjects([
      { name: "sub-live" },
      { name: "sub-gone", deleted: true },
    ]);
    await prisma.organization.update({
      where: { id: orgId },
      data: {
        cloudConfig: {
          clickhouse: {
            organizationId: randomUUID(),
            attachedPlanId: "plan-test",
          },
        },
      },
    });

    await insertBillableEvents([
      {
        projectId: live,
        eventType: "trace",
        eventId: "s-1",
        at: new Date(day1.getTime() + 10 * 60 * 60 * 1000).toISOString(),
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "s-1",
        at: new Date(day1.getTime() + 11 * 60 * 60 * 1000).toISOString(),
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "s-2",
        at: new Date(day1.getTime() + 23 * 60 * 60 * 1000).toISOString(),
      },
      {
        projectId: live,
        eventType: "trace",
        eventId: "s-2",
        at: new Date(day2.getTime() + 1 * 60 * 60 * 1000).toISOString(),
      },
      {
        projectId: deleted,
        eventType: "score",
        eventId: "s-3",
        at: new Date(day1.getTime() + 12 * 60 * 60 * 1000).toISOString(),
      },
    ]);

    const ctx = {
      ...createInnerTRPCContext({
        session: createSession({
          organizations: [{ id: orgId, role: "OWNER", name: "Org" }],
        }),
        headers: {},
      }),
      prisma,
    } as unknown as OrgAuthedContext;
    const chbClientStub = {
      getAttachedPlan: async () => ({
        id: "plan-test",
        planCode: "pro",
        status: "ACTIVE",
        period: {
          startDate: periodStart.toISOString(),
          endDate: periodEnd.toISOString(),
        },
      }),
    } as unknown as ChbApiClient;
    const service = new ChbBillingService(chbClientStub, ctx);

    const headline = await service.getUsage(orgId);
    const chart = await getOrgUsageBreakdown({
      prisma,
      orgId,
      from: headline.billingPeriod.start,
      to: headline.billingPeriod.end,
      granularity: "day",
    });

    expect(headline.usageCount).toBe(3);
    expect(headline.usageCount).toBe(chart.dayTotal);
    expect(headline.usageCount).toBe(sumCounts(chart.rows));
  });
});

describe("organizationUsage.breakdown", () => {
  // No entitlement gates this endpoint, so the org role is the only thing
  // keeping members from seeing usage of projects they cannot access.
  it("is readable by org admins but not by members", async () => {
    const { orgId } = await createOrgWithProjects([{ name: "admin-check" }]);
    const input = {
      orgId,
      from: new Date("2026-08-01T00:00:00Z"),
      to: new Date("2026-08-02T00:00:00Z"),
    };

    await expect(
      callerWithOrgRole(orgId, "ADMIN").organizationUsage.breakdown(input),
    ).resolves.toMatchObject({ granularity: "hour" });
    await expect(
      callerWithOrgRole(orgId, "MEMBER").organizationUsage.breakdown(input),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
