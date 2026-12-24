/**
 * Contract tests for dashboard.executeQuery's `version` input:
 * - `version` is required — there is no implicit v1 default a client can
 *   fall into while its session is still resolving.
 * - Both versions serve regardless of the USER's read path: saved v1 widgets
 *   render for v4 users, and monitors previews / shared v2 widgets query v2
 *   for users whose own read path is still v3. Only a legacy deployment
 *   (events tables not written) rejects v2 — not covered here because the
 *   test env boots in dual mode.
 */
import { type QueryType } from "@langfuse/shared/query";
import {
  createOrgProjectAndApiKey,
  createEvent,
  createEventsCh,
  agentScopeConditions,
} from "@langfuse/shared/src/server";
import { executeQuery } from "@langfuse/shared/query/server";
import { randomUUID } from "crypto";
import { prisma } from "@langfuse/shared/src/db";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import type { Session } from "next-auth";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

describe("dashboard.executeQuery version contract", () => {
  let projectId: string;
  let orgId: string;

  beforeAll(async () => {
    const org = await createOrgProjectAndApiKey();
    projectId = org.projectId;
    orgId = org.orgId;
  });

  function makeCaller(options: { v4BetaEnabled: boolean; email?: string }) {
    const session: Session = createSession({
      user: {
        name: "Test User",
        email: options.email,
        v4BetaEnabled: options.v4BetaEnabled,
      },
      organizations: [
        {
          id: orgId,
          role: "OWNER",
          // No history limit, so the fixed-date fixtures aren't cut to Hobby's 30 days.
          plan: "cloud:pro",
          aiTelemetryEnabled: true,
          projects: [{ id: projectId, role: "ADMIN", hasTraces: true }],
        },
      ],
    });
    const ctx = createInnerTRPCContext({ session, headers: {} });
    return appRouter.createCaller({ ...ctx, prisma });
  }

  const query: QueryType = {
    view: "traces",
    dimensions: [],
    metrics: [{ measure: "count", aggregation: "count" }],
    filters: [],
    timeDimension: null,
    fromTimestamp: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    toTimestamp: new Date().toISOString(),
    orderBy: null,
  };

  it("applies agent scope before dashboard time buckets and aggregations", async () => {
    const start = new Date("2026-01-02T00:00:00.000Z");
    const boundaryId = randomUUID();
    const traceId = randomUUID();
    const agentScope = { name: "Researcher" };
    const event = (
      minute: number,
      metadata_names: string[],
      metadata_values: string[],
      cost: number,
      overrides: Parameters<typeof createEvent>[0] = {},
    ) =>
      createEvent({
        project_id: projectId,
        trace_id: traceId,
        parent_span_id: boundaryId,
        user_id: "selected-user",
        start_time: new Date(start.getTime() + minute * 60_000),
        metadata_names,
        metadata_values,
        type: "GENERATION",
        cost_details: { input: cost, total: cost },
        ...overrides,
      });
    await createEventsCh([
      event(1, ["attributes.agent.name"], ["Researcher"], 0, {
        id: boundaryId,
        span_id: boundaryId,
        parent_span_id: randomUUID(),
        type: "SPAN",
      }),
      event(2, ["lc_agent_name"], ["Researcher"], 2),
      event(61, ["attributes.gen_ai.agent.name"], ["Researcher"], 3),
      event(
        62,
        ["attributes.agent.name", "lc_agent_name"],
        ["Researcher", "Researcher"],
        5,
      ),
      event(63, [], [], 100),
      event(3, ["lc_agent_name"], ["Researcher"], 100, {
        user_id: "other-user",
      }),
      event(4, ["attributes.gen_ai.agent.name"], ["Researcher"], 100, {
        project_id: randomUUID(),
      }),
      event(121, ["attributes.agent.name"], ["Researcher"], 100),
      event(5, ["attributes.agent.name"], ["researcher"], 100),
    ]);
    const scopedQuery: QueryType = {
      view: "observations",
      dimensions: [],
      metrics: [
        { measure: "count", aggregation: "count" },
        { measure: "totalCost", aggregation: "sum" },
      ],
      filters: [
        {
          type: "string",
          column: "userId",
          operator: "=",
          value: "selected-user",
        },
      ],
      timeDimension: { granularity: "hour" },
      fromTimestamp: start.toISOString(),
      toTimestamp: new Date(start.getTime() + 2 * 3_600_000 - 1).toISOString(),
      orderBy: null,
    };
    const expected = [
      { count: 2, cost: 2 },
      { count: 2, cost: 8 },
    ];
    const summarize = (rows: Array<Record<string, unknown>>) =>
      rows
        .filter((row) => Number(row.count_count) > 0)
        .map((row) => ({
          count: Number(row.count_count),
          cost: Number(row.sum_totalCost),
        }));
    for (const singleLevel of [false, true]) {
      const options = {
        extraEventsConditions: agentScopeConditions(agentScope),
      };
      expect(
        summarize(
          await executeQuery(
            projectId,
            scopedQuery,
            "v2",
            singleLevel,
            options,
          ),
        ),
      ).toEqual(expected);
    }
    const caller = makeCaller({ v4BetaEnabled: true });
    const input = {
      projectId: projectId,
      query: scopedQuery,
      version: "v2" as const,
      agentScope,
    };
    expect(summarize(await caller.dashboard.executeQuery(input))).toEqual(
      expected,
    );
    const unscoped = await caller.dashboard.executeQuery({
      projectId: projectId,
      query: scopedQuery,
      version: "v2",
    });
    expect(summarize(unscoped)).toEqual([
      { count: 3, cost: 102 },
      { count: 3, cost: 108 },
    ]);
  });

  it("breaks observations down by one metadata key, missing key as null", async () => {
    const start = new Date("2026-01-03T00:00:00.000Z");
    const key = "customer.tier";
    const event = (
      metadata_names: string[],
      metadata_values: string[],
      overrides: Parameters<typeof createEvent>[0] = {},
    ) =>
      createEvent({
        project_id: projectId,
        start_time: new Date(start.getTime() + 60_000),
        metadata_names,
        metadata_values,
        ...overrides,
      });
    await createEventsCh([
      event([key], ["gold"]),
      event(["other", key], ["x", "gold"]),
      // The first entry of a repeated key wins, as in a metadata filter.
      event([key, key], ["gold", "silver"]),
      event([key], ["silver"]),
      event(["other"], ["x"]),
      event([key], ["gold"], { project_id: randomUUID() }),
    ]);
    const breakdown: QueryType = {
      view: "observations",
      dimensions: [{ field: "metadata", key }],
      metrics: [{ measure: "count", aggregation: "count" }],
      filters: [],
      timeDimension: null,
      fromTimestamp: start.toISOString(),
      toTimestamp: new Date(start.getTime() + 3_600_000).toISOString(),
      orderBy: [{ field: "count_count", direction: "desc" }],
      chartConfig: { type: "table", row_limit: 10 },
    };
    const summarize = (rows: Array<Record<string, unknown>>) =>
      new Map(rows.map((row) => [row.metadata, Number(row.count_count)]));
    const expected = new Map([
      ["gold", 3],
      ["silver", 1],
      [null, 1],
    ]);
    for (const singleLevel of [false, true]) {
      expect(
        summarize(await executeQuery(projectId, breakdown, "v2", singleLevel)),
      ).toEqual(expected);
    }
    const caller = makeCaller({ v4BetaEnabled: true });
    expect(
      summarize(
        await caller.dashboard.executeQuery({
          projectId,
          query: breakdown,
          version: "v2",
        }),
      ),
    ).toEqual(expected);
  });

  it("rejects unsupported dashboard agent scopes instead of broadening the query", async () => {
    const caller = makeCaller({ v4BetaEnabled: true });
    const scopedQuery = { ...query, view: "observations" as const };
    const agentScope = { name: "Researcher" };
    await expect(
      caller.dashboard.executeQuery({
        projectId,
        query: scopedQuery,
        version: "v1",
        agentScope,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.dashboard.executeQuery({
        projectId,
        query,
        version: "v2",
        agentScope,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.dashboard.executeQuery({
        projectId,
        query: scopedQuery,
        version: "v2",
        agentScope: { name: "" },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("distinguishes recorded and inferred rows returned by events.all", async () => {
    const caller = makeCaller({
      v4BetaEnabled: true,
      email: "gallery@langfuse.com",
    });
    const name = randomUUID();
    const start = Date.now() - 60_000;
    const event = (offset: number, operation: string) =>
      createEvent({
        project_id: projectId,
        trace_id: randomUUID(),
        start_time: new Date(start + offset),
        metadata_names: [
          "attributes.agent.name",
          "attributes.gen_ai.operation.name",
        ],
        metadata_values: [name, operation],
      });
    const recorded = event(1000, "invoke_agent");
    const inferred = event(2000, "chat");
    await createEventsCh([recorded, inferred]);
    const { observations } = await caller.events.all({
      projectId,
      agentScope: { name, selection: "runs" },
      filter: [
        {
          type: "datetime",
          column: "startTime",
          operator: ">=",
          value: new Date(start),
        },
        {
          type: "datetime",
          column: "startTime",
          operator: "<=",
          value: new Date(),
        },
      ],
      searchQuery: null,
      searchType: [],
      orderBy: { column: "startTime", order: "DESC" },
      page: 1,
      limit: 2,
    });
    expect(observations).toMatchObject([
      { id: inferred.id, isInferred: true },
      { id: recorded.id, isInferred: false },
    ]);
  });

  it("restricts derived agent rows to eligible users and bounded periods", async () => {
    const member = makeCaller({ v4BetaEnabled: true });
    const employee = makeCaller({
      v4BetaEnabled: true,
      email: "gallery@langfuse.com",
    });
    const agentScope = { name: "Researcher", selection: "runs" as const };
    const input = {
      projectId,
      agentScope,
      filter: [],
      searchQuery: null,
      searchType: [],
      orderBy: null,
    };
    await expect(
      member.dashboard.executeQuery({
        projectId,
        agentScope,
        version: "v2",
        query: { ...query, view: "observations" },
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(member.events.countAll(input)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(employee.events.countAll(input)).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Agent selections require a bounded time range.",
    });
  });

  it("rejects a missing version instead of defaulting to v1", async () => {
    const caller = makeCaller({ v4BetaEnabled: true });
    await expect(
      caller.dashboard.executeQuery({ projectId, query } as any),
    ).rejects.toThrow();
  });

  it("serves v1 and v2 to a v4 session (saved v1 widgets still render)", async () => {
    const caller = makeCaller({ v4BetaEnabled: true });
    await expect(
      caller.dashboard.executeQuery({ projectId, query, version: "v1" }),
    ).resolves.toBeDefined();
    await expect(
      caller.dashboard.executeQuery({ projectId, query, version: "v2" }),
    ).resolves.toBeDefined();
  });

  it("serves v2 to a v3-read-path session (monitors previews, shared v2 widgets)", async () => {
    const caller = makeCaller({ v4BetaEnabled: false });
    await expect(
      caller.dashboard.executeQuery({ projectId, query, version: "v2" }),
    ).resolves.toBeDefined();
  });
});
