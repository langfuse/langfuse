import { randomUUID } from "crypto";
import { prisma, type Role } from "@langfuse/shared/src/db";
import {
  type BillableEventType,
  clickhouseClient,
  createEvent,
  createEventsCh,
  getBillableUnitCountsByProjectInWindow,
  getBillingCycleStart,
  getProjectUsageBreakdown,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import type { Session } from "next-auth";
import { getOrgUsageBreakdown } from "@/src/features/organization-usage/server/usageBreakdown";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const createOrgAndProject = async (
  name = "finops-project",
  cloudBillingCycleAnchor?: Date,
) => {
  const org = await prisma.organization.create({
    data: {
      id: randomUUID(),
      name: randomUUID(),
      ...(cloudBillingCycleAnchor ? { cloudBillingCycleAnchor } : {}),
    },
  });
  const project = await prisma.project.create({
    data: { id: randomUUID(), name, orgId: org.id },
  });
  return { org, orgId: org.id, projectId: project.id };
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
  it("matches billing ledger totals across all 4 unit types and returns name and scope drill-downs", async () => {
    const { orgId, projectId } = await createOrgAndProject("ledger-project");
    const { projectId: otherProjectId } =
      await createOrgAndProject("other-project");

    const from = new Date("2026-08-08T00:00:00.000Z");
    const to = new Date("2026-08-15T00:00:00.000Z");

    // 8 billable units across all 4 unit types: 2 traces, 4 observations, 1 score, 1 facet result
    await insertBillableEvents([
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
      createEvent({
        project_id: projectId,
        trace_id: "t-cur-1",
        span_id: "o-cur-1",
        type: "GENERATION",
        name: "openai.chat",
        scope_name: "openai.instrumentation",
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
        scope_name: "openai.instrumentation",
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
        scope_name: "openai.instrumentation",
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
        scope_name: "langchain",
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
        source: "ingestion-api-dual-write",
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

    expect(result.total.count).toBe(8);
    expect(stackedSeriesTotal).toBe(result.total.count);
    expect(result.total.count).toBe(orgProjectTotal);
    expect(result.total.count).toBe(billingMeteredTotal);

    // All 4 billable unit types are present in the stacked time-series
    const seriesTypes = new Set(
      result.timeSeries.rows.map((row) => row.unitType),
    );
    expect(seriesTypes).toEqual(
      new Set(["trace", "observation", "score", "topic_facet_summary"]),
    );

    // 2. Top observation names (synthetic dual-write span excluded)
    expect(result.byObservationName.map((i) => i.label)).toEqual([
      "openai.chat",
      "retrieve-docs",
    ]);
    expect(result.byObservationName[0]).toMatchObject({
      label: "openai.chat",
      category: "GENERATION",
      count: 3,
    });
    expect(result.byObservationName[0].share).toBeCloseTo(3 / 8);

    // 3. By instrumentation scope (same events_core rows and billed-total denominator)
    expect(result.byInstrumentationScope).toEqual([
      expect.objectContaining({
        key: "openai.instrumentation",
        count: 3,
        share: 3 / 8,
      }),
      expect.objectContaining({
        key: "langchain",
        count: 1,
        share: 1 / 8,
      }),
    ]);
  });

  it("counts observations that share a span id across different traces separately", async () => {
    const { projectId } = await createOrgAndProject("shared-span-id-project");
    const from = new Date("2026-08-08T00:00:00.000Z");
    const to = new Date("2026-08-15T00:00:00.000Z");
    const observationInTrace = (traceId: string) =>
      createEvent({
        project_id: projectId,
        trace_id: traceId,
        span_id: "o-shared",
        type: "GENERATION",
        name: "openai.chat",
        scope_name: "openai.instrumentation",
        environment: "production",
        start_time: new Date("2026-08-09T09:01:00Z").getTime() * 1000,
        created_at: new Date("2026-08-01T00:00:00Z").getTime() * 1000,
      });
    await createEventsCh([
      observationInTrace("t-shared-a"),
      observationInTrace("t-shared-b"),
    ]);

    const result = await getProjectUsageBreakdown({
      projectId,
      from,
      to,
      writeMode: "events_only",
    });

    expect(result.byObservationName).toEqual([
      expect.objectContaining({ label: "openai.chat", count: 2 }),
    ]);
    expect(result.byInstrumentationScope).toEqual([
      expect.objectContaining({ key: "openai.instrumentation", count: 2 }),
    ]);
  });

  it("returns an empty breakdown for a future time range instead of throwing", async () => {
    const { projectId } = await createOrgAndProject("future-range-project");
    const futureFrom = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const futureTo = new Date(Date.now() + 48 * 60 * 60 * 1000);

    const result = await getProjectUsageBreakdown({
      projectId,
      from: futureFrom,
      to: futureTo,
      writeMode: "events_only",
    });

    expect(result.total.count).toBe(0);
    expect(result.timeSeries.rows).toEqual([]);
    expect(result.byObservationName).toEqual([]);
    expect(result.byInstrumentationScope).toEqual([]);
  });
});

describe("projectUsage.breakdown tRPC feature flag, RBAC, default billing period, and validation", () => {
  const originalFlag = env.LANGFUSE_PROJECT_USAGE_BREAKDOWN_ENABLED;

  beforeEach(() => {
    Object.assign(env, { LANGFUSE_PROJECT_USAGE_BREAKDOWN_ENABLED: "true" });
  });

  afterEach(() => {
    Object.assign(env, {
      LANGFUSE_PROJECT_USAGE_BREAKDOWN_ENABLED: originalFlag,
    });
  });

  it("rejects requests when LANGFUSE_PROJECT_USAGE_BREAKDOWN_ENABLED is false", async () => {
    const { orgId, projectId } = await createOrgAndProject("flag-off-project");
    Object.assign(env, { LANGFUSE_PROJECT_USAGE_BREAKDOWN_ENABLED: "false" });

    await expect(
      callerWithProjectRole(orgId, projectId, "VIEWER").projectUsage.breakdown({
        projectId,
        from: new Date("2026-08-01T00:00:00Z"),
        to: new Date("2026-08-02T00:00:00Z"),
      }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
  it("defaults to the org's current UTC billing period when from/to are omitted", async () => {
    const anchor = new Date("2025-01-05T00:00:00.000Z");
    const { org, orgId, projectId } = await createOrgAndProject(
      "billing-period-project",
      anchor,
    );
    const caller = callerWithProjectRole(orgId, projectId, "VIEWER");
    const expectedStart = getBillingCycleStart(org, new Date());

    const res = await caller.projectUsage.breakdown({ projectId });

    expect(res.from).toBe(expectedStart.toISOString());
    expect(new Date(res.to).getTime()).toBeGreaterThan(expectedStart.getTime());
  });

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
      total: { count: 0 },
    });

    await expect(
      callerWithProjectRole(orgId, projectId, "NONE").projectUsage.breakdown(
        input,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects inverted or over-1-year time ranges and legacy write mode", async () => {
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

    const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
    Object.assign(env, { LANGFUSE_MIGRATION_V4_WRITE_MODE: "legacy" });
    try {
      await expect(
        caller.projectUsage.breakdown({
          projectId,
          from: new Date("2026-08-01T00:00:00Z"),
          to: new Date("2026-08-02T00:00:00Z"),
        }),
      ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    } finally {
      Object.assign(env, {
        LANGFUSE_MIGRATION_V4_WRITE_MODE: originalWriteMode,
      });
    }
  });
});
