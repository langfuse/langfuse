import { randomUUID } from "crypto";
import { prisma, type Role } from "@langfuse/shared/src/db";
import {
  type BillableEventType,
  clickhouseClient,
  createEvent,
  createEventsCh,
  createObservation,
  createObservationsCh,
  createScoresCh,
  createTrace,
  createTraceScore,
  createTracesCh,
  getBillableUnitCountsByProjectInWindow,
  getProjectUsageBreakdown,
} from "@langfuse/shared/src/server";
import type { Session } from "next-auth";
import { getOrgUsageBreakdown } from "@/src/features/organization-usage/server/usageBreakdown";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const createOrgAndProject = async (name = "finops-project") => {
  const org = await prisma.organization.create({
    data: { id: randomUUID(), name: randomUUID() },
  });
  const project = await prisma.project.create({
    data: { id: randomUUID(), name, orgId: org.id },
  });
  return { orgId: org.id, projectId: project.id };
};

const callerWithProjectRole = (
  orgId: string,
  projectId: string,
  role: Role,
) => {
  const session: Session = createSession({
    user: { canCreateOrganizations: false },
    organizations: [
      {
        id: orgId,
        role: "NONE",
        name: "Org",
        plan: "oss",
        projects: [{ id: projectId, name: "Project", role }],
      },
    ],
    environment: { selfHostedInstancePlan: "oss" },
  });
  const ctx = createInnerTRPCContext({ session, headers: {} });
  return appRouter.createCaller({ ...ctx, prisma });
};

const insertBillableEvents = (
  rows: Array<{
    projectId: string;
    eventType: BillableEventType;
    eventId: string;
    environment: string;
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
      environment: row.environment,
    })),
  });

describe("getProjectUsageBreakdown", () => {
  it("matches billing ledger totals across all 4 unit types and returns type, name, and environment drill-downs", async () => {
    const { orgId, projectId } = await createOrgAndProject("ledger-project");
    const { projectId: otherProjectId } =
      await createOrgAndProject("other-project");

    const from = new Date("2026-08-08T00:00:00.000Z");
    const to = new Date("2026-08-15T00:00:00.000Z");

    // Previous period: 2026-08-01..2026-08-08 (4 units)
    // Current period:  2026-08-08..2026-08-15 (8 units across all 4 billable unit types)
    await insertBillableEvents([
      // Previous period (4 units)
      {
        projectId,
        eventType: "trace",
        eventId: "t-prev-1",
        environment: "production",
        at: "2026-08-03T10:00:00Z",
      },
      {
        projectId,
        eventType: "observation",
        eventId: "o-prev-1",
        environment: "production",
        at: "2026-08-03T10:01:00Z",
      },
      {
        projectId,
        eventType: "observation",
        eventId: "o-prev-2",
        environment: "staging",
        at: "2026-08-04T12:00:00Z",
      },
      {
        projectId,
        eventType: "score",
        eventId: "s-prev-1",
        environment: "production",
        at: "2026-08-05T15:00:00Z",
      },
      // Current period (8 units: 2 traces, 4 observations, 1 score, 1 facet result)
      {
        projectId,
        eventType: "trace",
        eventId: "t-cur-1",
        environment: "production",
        at: "2026-08-09T09:00:00Z",
      },
      {
        projectId,
        eventType: "trace",
        eventId: "t-cur-2",
        environment: "staging",
        at: "2026-08-10T09:00:00Z",
      },
      {
        projectId,
        eventType: "observation",
        eventId: "o-cur-1",
        environment: "production",
        at: "2026-08-09T09:01:00Z",
      },
      {
        projectId,
        eventType: "observation",
        eventId: "o-cur-2",
        environment: "production",
        at: "2026-08-09T09:02:00Z",
      },
      {
        projectId,
        eventType: "observation",
        eventId: "o-cur-3",
        environment: "production",
        at: "2026-08-10T10:00:00Z",
      },
      {
        projectId,
        eventType: "observation",
        eventId: "o-cur-4",
        environment: "staging",
        at: "2026-08-11T11:00:00Z",
      },
      {
        projectId,
        eventType: "score",
        eventId: "s-cur-1",
        environment: "production",
        at: "2026-08-10T10:05:00Z",
      },
      {
        projectId,
        eventType: "topic_facet_summary",
        eventId: "f-cur-1",
        environment: "production",
        at: "2026-08-12T08:00:00Z",
      },
      // Another project must be isolated
      {
        projectId: otherProjectId,
        eventType: "observation",
        eventId: "o-other-1",
        environment: "production",
        at: "2026-08-10T10:00:00Z",
      },
    ]);

    // Matching events_core rows (old created_at so billing MVs don't double-insert)
    const oldCreatedAt = new Date("2026-08-01T00:00:00Z").getTime() * 1000;
    await createEventsCh([
      // Previous period observations
      createEvent({
        project_id: projectId,
        trace_id: "t-prev-1",
        span_id: "o-prev-1",
        type: "GENERATION",
        name: "openai.chat",
        environment: "production",
        start_time: new Date("2026-08-03T10:01:00Z").getTime() * 1000,
        created_at: oldCreatedAt,
      }),
      createEvent({
        project_id: projectId,
        trace_id: "t-prev-1",
        span_id: "o-prev-2",
        type: "SPAN",
        name: "retrieve-docs",
        environment: "staging",
        start_time: new Date("2026-08-04T12:00:00Z").getTime() * 1000,
        created_at: oldCreatedAt,
      }),
      // Current period observations (3x openai.chat GENERATION, 1x retrieve-docs SPAN)
      createEvent({
        project_id: projectId,
        trace_id: "t-cur-1",
        span_id: "o-cur-1",
        type: "GENERATION",
        name: "openai.chat",
        environment: "production",
        start_time: new Date("2026-08-09T09:01:00Z").getTime() * 1000,
        created_at: oldCreatedAt,
      }),
      createEvent({
        project_id: projectId,
        trace_id: "t-cur-1",
        span_id: "o-cur-2",
        type: "GENERATION",
        name: "openai.chat",
        environment: "production",
        start_time: new Date("2026-08-09T09:02:00Z").getTime() * 1000,
        created_at: oldCreatedAt,
      }),
      createEvent({
        project_id: projectId,
        trace_id: "t-cur-1",
        span_id: "o-cur-3",
        type: "GENERATION",
        name: "openai.chat",
        environment: "production",
        start_time: new Date("2026-08-10T10:00:00Z").getTime() * 1000,
        created_at: oldCreatedAt,
      }),
      createEvent({
        project_id: projectId,
        trace_id: "t-cur-2",
        span_id: "o-cur-4",
        type: "SPAN",
        name: "retrieve-docs",
        environment: "staging",
        start_time: new Date("2026-08-11T11:00:00Z").getTime() * 1000,
        created_at: oldCreatedAt,
      }),
      // Synthetic dual-write trace span must be excluded from observation counts
      createEvent({
        project_id: projectId,
        trace_id: "t-cur-1",
        span_id: "t-t-cur-1",
        type: "SPAN",
        name: "synthetic-trace-span",
        source: "ingestion-dual-write",
        environment: "production",
        start_time: new Date("2026-08-09T09:00:00Z").getTime() * 1000,
        created_at: oldCreatedAt,
      }),
    ]);

    const [result, orgBreakdown, billingWindowRows] = await Promise.all([
      getProjectUsageBreakdown({
        projectId,
        from,
        to,
        topNamesLimit: 20,
        writeMode: "events_only",
      }),
      getOrgUsageBreakdown({
        prisma,
        orgId,
        from,
        to,
        writeMode: "events_only",
      }),
      getBillableUnitCountsByProjectInWindow({
        windowFrom: from,
        windowTo: to,
        projectId,
      }),
    ]);

    // 1. Stacked time-series total MUST match headline total, org Usage & Billing,
    //    and the billing metering window query.
    const stackedSeriesTotal = result.timeSeries.rows.reduce(
      (sum, row) => sum + row.count,
      0,
    );
    const orgProjectTotal = orgBreakdown.rows
      .filter((row) => row.projectId === projectId)
      .reduce((sum, row) => sum + row.count, 0);
    const billingMeteredTotal = billingWindowRows.reduce(
      (sum, row) => sum + row.count,
      0,
    );

    expect(result.total.currentCount).toBe(8);
    expect(stackedSeriesTotal).toBe(result.total.currentCount);
    expect(result.total.currentCount).toBe(orgProjectTotal);
    expect(result.total.currentCount).toBe(billingMeteredTotal);

    // All 4 billable unit types are present in the stacked time-series
    const seriesTypes = new Set(
      result.timeSeries.rows.map((row) => row.unitType),
    );
    expect(seriesTypes).toEqual(
      new Set(["trace", "observation", "score", "topic_facet_summary"]),
    );

    // 2. Trend vs previous period: 8 vs 4 => +100%
    expect(result.total.previousCount).toBe(4);
    expect(result.total.delta).toBe(4);
    expect(result.total.trendPercent).toBeCloseTo(100);

    // 3. By event / observation type
    const byTypeMap = new Map(result.byType.map((item) => [item.key, item]));
    expect(byTypeMap.get("observation:GENERATION")).toMatchObject({
      label: "Generation",
      currentCount: 3,
      previousCount: 1,
    });
    expect(byTypeMap.get("observation:SPAN")).toMatchObject({
      label: "Span",
      currentCount: 1,
      previousCount: 1,
    });
    expect(byTypeMap.get("trace")).toMatchObject({
      label: "Trace",
      currentCount: 2,
      previousCount: 1,
    });
    expect(byTypeMap.get("score")).toMatchObject({
      label: "Score",
      currentCount: 1,
      previousCount: 1,
    });
    expect(byTypeMap.get("topic_facet_summary")).toMatchObject({
      label: "Facet result",
      currentCount: 1,
      previousCount: 0,
      trendPercent: null,
    });

    // 4. Top observation names (synthetic dual-write span excluded)
    expect(result.byObservationName.items.map((i) => i.label)).toEqual([
      "openai.chat",
      "retrieve-docs",
    ]);
    expect(result.byObservationName.items[0]).toMatchObject({
      label: "openai.chat",
      category: "GENERATION",
      currentCount: 3,
      previousCount: 1,
    });
    expect(result.byObservationName.items[0].share).toBeCloseTo(3 / 8);
    expect(result.byObservationName.items[0].trendPercent).toBeCloseTo(200);

    // 5. By environment
    expect(result.byEnvironment).toEqual([
      expect.objectContaining({
        key: "production",
        currentCount: 6,
        previousCount: 3,
        share: 6 / 8,
        trendPercent: 100,
      }),
      expect.objectContaining({
        key: "staging",
        currentCount: 2,
        previousCount: 1,
        share: 2 / 8,
        trendPercent: 100,
      }),
    ]);
  });

  it("computes breakdown in legacy write mode from traces, observations, and scores", async () => {
    const { projectId } = await createOrgAndProject("legacy-project");
    const from = new Date("2026-08-08T00:00:00.000Z");
    const to = new Date("2026-08-15T00:00:00.000Z");

    await createTracesCh([
      createTrace({
        project_id: projectId,
        environment: "production",
        timestamp: new Date("2026-08-09T10:00:00Z"),
        created_at: new Date("2026-08-09T10:00:00Z"),
      }),
    ]);
    await createObservationsCh([
      createObservation({
        project_id: projectId,
        type: "SPAN",
        name: "legacy-span",
        environment: "production",
        start_time: new Date("2026-08-09T10:01:00Z"),
        created_at: new Date("2026-08-09T10:01:00Z"),
      }),
      createObservation({
        project_id: projectId,
        type: "GENERATION",
        name: "legacy-gen",
        environment: "staging",
        start_time: new Date("2026-08-03T10:01:00Z"),
        created_at: new Date("2026-08-03T10:01:00Z"),
      }),
    ]);
    await createScoresCh([
      createTraceScore({
        project_id: projectId,
        environment: "production",
        timestamp: new Date("2026-08-10T10:00:00Z"),
        created_at: new Date("2026-08-10T10:00:00Z"),
      }),
    ]);

    const result = await getProjectUsageBreakdown({
      projectId,
      from,
      to,
      writeMode: "legacy",
    });

    expect(result.source).toBe("legacy");
    expect(result.total.currentCount).toBe(3);
    expect(result.total.previousCount).toBe(1);
    const stackedSum = result.timeSeries.rows.reduce(
      (sum, row) => sum + row.count,
      0,
    );
    expect(stackedSum).toBe(result.total.currentCount);
    expect(result.byObservationName.items[0]).toMatchObject({
      label: "legacy-span",
      category: "SPAN",
      currentCount: 1,
    });
  });
});

describe("projectUsage.breakdown tRPC RBAC and validation", () => {
  it("allows project VIEWER and rejects NONE role", async () => {
    const { orgId, projectId } = await createOrgAndProject("rbac-project");
    const input = {
      projectId,
      from: new Date("2026-08-01T00:00:00Z"),
      to: new Date("2026-08-02T00:00:00Z"),
    };

    await expect(
      callerWithProjectRole(orgId, projectId, "VIEWER").projectUsage.breakdown(
        input,
      ),
    ).resolves.toMatchObject({
      total: { currentCount: 0, previousCount: 0 },
    });

    await expect(
      callerWithProjectRole(orgId, projectId, "NONE").projectUsage.breakdown(
        input,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects inverted or over-1-year time ranges", async () => {
    const { orgId, projectId } = await createOrgAndProject("validation-proj");
    const caller = callerWithProjectRole(orgId, projectId, "ADMIN");

    await expect(
      caller.projectUsage.breakdown({
        projectId,
        from: new Date("2026-08-05T00:00:00Z"),
        to: new Date("2026-08-01T00:00:00Z"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      caller.projectUsage.breakdown({
        projectId,
        from: new Date("2024-01-01T00:00:00Z"),
        to: new Date("2026-01-01T00:00:00Z"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
