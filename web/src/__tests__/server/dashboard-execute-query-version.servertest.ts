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
} from "@langfuse/shared/src/server";
import { executeQuery } from "@langfuse/shared/query/server";
import { randomUUID } from "crypto";
import { prisma } from "@langfuse/shared/src/db";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import type { Session } from "next-auth";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

describe("dashboard.executeQuery version contract", () => {
  it("keeps run predicates, tracing search and price evidence inside aggregation", async () => {
    const start = new Date("2026-02-02T00:00:00Z");
    const testProject = await createOrgProjectAndApiKey();
    const row = (
      name: string,
      cost_details: Record<string, number>,
      metadata: Record<string, string>,
      type = "GENERATION",
    ) =>
      createEvent({
        project_id: testProject.projectId,
        name,
        type,
        start_time: start,
        cost_details,
        metadata_names: Object.keys(metadata),
        metadata_values: Object.values(metadata),
      });
    const native = {
      "attributes.gen_ai.agent.name": "Researcher",
      "attributes.gen_ai.operation.name": "invoke_agent",
      "scope.name": "pydantic-ai",
    };
    await createEventsCh([
      row("run-selected", {}, native, "SPAN"),
      row("run-selected", {}, { ...native, lc_agent_name: "Planner" }, "AGENT"),
      row("model-selected", { total: 0 }, { lc_agent_name: "Researcher" }),
      row("model-selected", { total: 2 }, { lc_agent_name: "Researcher" }),
      row("model-selected", {}, { lc_agent_name: "Researcher" }),
      row("model-other", { total: 100 }, { lc_agent_name: "Researcher" }),
    ]);
    const scopedQuery: QueryType = {
      view: "observations",
      dimensions: [],
      metrics: [
        { measure: "count", aggregation: "count" },
        { measure: "totalCost", aggregation: "sum" },
        { measure: "pricedObservationCount", aggregation: "sum" },
      ],
      filters: [],
      timeDimension: null,
      fromTimestamp: new Date(start.getTime() - 1).toISOString(),
      toTimestamp: new Date(start.getTime() + 1).toISOString(),
      orderBy: null,
    };
    for (const singleLevel of [false, true]) {
      const runs = await executeQuery(
        testProject.projectId,
        scopedQuery,
        "v2",
        singleLevel,
        {
          agentScope: { name: "Researcher", kind: "runs" },
          searchQuery: "run-selected",
          searchType: ["id"],
        },
      );
      expect(Number(runs[0]?.count_count)).toBe(1);
      const models = await executeQuery(
        testProject.projectId,
        scopedQuery,
        "v2",
        singleLevel,
        {
          agentScope: { name: "Researcher" },
          searchQuery: "model-selected",
          searchType: ["id"],
        },
      );
      expect({
        count: Number(models[0]?.count_count),
        cost: Number(models[0]?.sum_totalCost),
        priced: Number(models[0]?.sum_pricedObservationCount),
      }).toEqual({ count: 3, cost: 2, priced: 2 });
    }
  });

  let projectId: string;
  let orgId: string;

  beforeAll(async () => {
    const org = await createOrgProjectAndApiKey();
    projectId = org.projectId;
    orgId = org.orgId;
  });

  function makeCaller(options: { v4BetaEnabled: boolean }) {
    const session: Session = createSession({
      user: { name: "Test User", v4BetaEnabled: options.v4BetaEnabled },
      organizations: [
        {
          id: orgId,
          role: "OWNER",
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
      const options = { agentScope };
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
    ).rejects.toThrow();
    await expect(
      caller.dashboard.executeQuery({
        projectId,
        query,
        version: "v2",
        agentScope,
      }),
    ).rejects.toThrow();
    await expect(
      caller.dashboard.executeQuery({
        projectId,
        query: scopedQuery,
        version: "v2",
        agentScope: { name: "" },
      }),
    ).rejects.toThrow();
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
