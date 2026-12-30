import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { type FilterState } from "../../types";

const mocks = vi.hoisted(() => ({ query: vi.fn(), random: vi.fn() }));
vi.mock("../../env", () => ({ env: {} }));
vi.mock("../logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../instrumentation", () => ({}));
vi.mock("../repositories/clickhouse", () => ({
  OBSERVATIONS_TO_TRACE_INTERVAL: "INTERVAL 2 DAY",
  SCORE_TO_TRACE_OBSERVATIONS_INTERVAL: "INTERVAL 1 HOUR",
  clickhouseCompliantRandomCharacters: mocks.random,
  parseClickhouseUTCDateTimeFormat: (ts: string) => new Date(ts),
  queryClickhouse: mocks.query,
  reduceUsageOrCostDetails: (details: Record<string, number>) => details,
}));

import { getSessionTracesFromEvents } from "./sessions-ui-table-events-service";
import { sessionTraceFilterSchema } from "../../features/filters/sessionTraceFilters";

const capturedQuery = () => {
  const request = mocks.query.mock.calls[0][0] as {
    query: string;
    params: Record<string, unknown>;
  };
  return { ...request, query: request.query.replace(/\s+/g, " ") };
};

describe("session trace filtering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let counter = 0;
    mocks.random.mockImplementation(() => `x${++counter}`);
    mocks.query.mockResolvedValue([]);
  });

  it("keeps session membership and chronological order without filters", async () => {
    await getSessionTracesFromEvents({
      projectId: "project",
      sessionId: "session",
      filter: [],
    });
    const { query, params } = capturedQuery();
    const sessionParam = /e\.session_id = \{(\w+):\s*String\}/.exec(query)?.[1];
    const projectParam = /e\.project_id = \{(\w+):\s*String\}/.exec(query)?.[1];
    assert(sessionParam);
    assert(projectParam);
    expect(params[sessionParam]).toBe("session");
    expect(params[projectParam]).toBe("project");
    expect(query).toMatch(/order by (?:t\.)?timestamp asc/i);
    expect(query).not.toContain("t.id IN (");
  });

  it("maps aggregated per-turn cost and usage details to numbers", async () => {
    mocks.query.mockResolvedValueOnce([
      {
        id: "trace-1",
        name: "Turn 1",
        timestamp: "2026-12-28T12:00:00.000Z",
        environment: "default",
        user_id: null,
        observation_count: "3",
        latency_milliseconds: "1250",
        total_cost: "0.280000000000",
        usage_details: {
          input: "2400",
          input_cache_creation: "58600",
          output: "1850",
          total: "62850",
        },
        cost_details: {
          input: "0.007200000000",
          input_cache_creation: "0.245000000000",
          output: "0.027800000000",
          total: "0.280000000000",
        },
      },
      {
        id: "trace-2",
        name: "Turn 2",
        timestamp: "2026-12-28T12:01:00.000Z",
        environment: "default",
        user_id: null,
        observation_count: "1",
        latency_milliseconds: null,
        total_cost: null,
        usage_details: null,
        cost_details: null,
      },
    ]);

    const traces = await getSessionTracesFromEvents({
      projectId: "project",
      sessionId: "session",
      filter: [],
    });

    expect(traces).toEqual([
      expect.objectContaining({
        id: "trace-1",
        totalCost: 0.28,
        usageDetails: {
          input: 2400,
          input_cache_creation: 58600,
          output: 1850,
          total: 62850,
        },
        costDetails: {
          input: 0.0072,
          input_cache_creation: 0.245,
          output: 0.0278,
          total: 0.28,
        },
      }),
      expect.objectContaining({
        id: "trace-2",
        totalCost: 0,
        usageDetails: {},
        costDetails: {},
      }),
    ]);
  });

  it("filters trace names without restricting individual transcript observations", async () => {
    await getSessionTracesFromEvents({
      projectId: "project",
      sessionId: "session",
      filter: [
        {
          column: "traceName",
          type: "string",
          operator: "=",
          value: "conversation",
        },
      ],
    });
    const { query, params } = capturedQuery();
    expect(query).toMatch(/SELECT t\.\* FROM session_traces t WHERE 1 = 1 AND/);
    expect(query).toContain("t.name");
    expect(Object.values(params)).toContain("conversation");
    expect(query).not.toContain("AND t.id IN (");
  });

  it("matches all observation predicates on the same observation, including children, within the authorized session", async () => {
    const filter: FilterState = [
      { column: "name", type: "string", operator: "=", value: "agent" },
      { column: "level", type: "string", operator: "=", value: "ERROR" },
    ];
    await getSessionTracesFromEvents({
      projectId: "project",
      sessionId: "session",
      filter,
    });
    const { query, params } = capturedQuery();
    expect(query).toContain("AND t.id IN (");
    const observationQuery = query.slice(query.indexOf("AND t.id IN ("));
    expect(observationQuery).not.toContain("e.is_app_root = true");
    expect(observationQuery).not.toContain("e.parent_span_id = ''");
    expect(observationQuery).not.toContain("FROM session_traces");
    expect(observationQuery).toMatch(
      /e\.trace_id IN \(select e\.trace_id from/i,
    );
    const sessionParam = /e\.session_id = \{(\w+):\s*String\}/.exec(
      observationQuery,
    )?.[1];
    assert(sessionParam);
    expect(params[sessionParam]).toBe("session");
    expect(observationQuery).not.toMatch(/group by/i);
    expect(query).toContain("e.name");
    expect(query).toContain("e.level");
    expect(Object.values(params)).toContain("agent");
    expect(Object.values(params)).toContain("ERROR");
  });

  // The trace CTE and the trace-id subquery are two compiles spliced into one
  // query: a placeholder name both used would bind one value for both.
  it("names the trace CTE and trace-id subquery placeholders apart", async () => {
    await getSessionTracesFromEvents({
      projectId: "project",
      sessionId: "session",
      filter: [{ column: "name", type: "string", operator: "=", value: "a" }],
      traceIds: ["t1"],
    });
    const { query } = capturedQuery();
    const placeholders = (sql: string) =>
      new Set([...sql.matchAll(/\{(\w+):/g)].map((match) => match[1]));
    const cte = placeholders(query.slice(0, query.indexOf("SELECT t.*")));
    const subquery = placeholders(
      query.slice(query.indexOf("AND e.trace_id IN (")),
    );
    expect(cte.size).toBeGreaterThan(0);
    expect(subquery.size).toBeGreaterThan(0);
    expect([...cte].filter((name) => subquery.has(name))).toEqual([]);
  });

  it("filters root observations within the session", async () => {
    await getSessionTracesFromEvents({
      projectId: "project",
      sessionId: "session",
      filter: [
        {
          column: "isRootObservation",
          type: "boolean",
          operator: "=",
          value: true,
        },
      ],
    });
    const { query } = capturedQuery();
    expect(query).toContain("AND t.id IN (");
    expect(query).toMatch(/e\.trace_id IN \(select e\.trace_id from/i);
    expect(query).toContain("e.is_app_root");
  });

  it("matches observation names and environments together when hiding empty traces", async () => {
    await getSessionTracesFromEvents({
      projectId: "project",
      sessionId: "session",
      filter: [
        {
          column: "traceName",
          type: "string",
          operator: "=",
          value: "conversation",
        },
        { column: "name", type: "string", operator: "=", value: "agent" },
        {
          column: "environment",
          type: "string",
          operator: "=",
          value: "production",
        },
      ],
    });

    const { query, params } = capturedQuery();
    expect(query).toContain("t.name");
    expect(query).not.toContain("t.environment");
    expect(query).toContain("AND t.id IN (");
    const observationQuery = query.slice(query.indexOf("AND t.id IN ("));
    expect(observationQuery).toContain("e.name");
    expect(observationQuery).toContain("e.environment");
    expect(observationQuery).not.toContain("t.name");
    expect(Object.values(params)).toContain("conversation");
    expect(Object.values(params)).toContain("agent");
    expect(Object.values(params)).toContain("production");
  });

  it.each([
    {
      column: "traceTags",
      type: "arrayOptions",
      operator: "none of",
      value: ["internal"],
    },
    {
      column: "metadata",
      type: "stringObject",
      key: "kind",
      operator: "=",
      value: "customer",
    },
    {
      column: "rootMetadata",
      type: "stringObject",
      key: "region",
      operator: "=",
      value: "eu",
    },
  ] satisfies FilterState)(
    "rejects unsupported $column filters before querying",
    async (filter) => {
      await expect(
        getSessionTracesFromEvents({
          projectId: "project",
          sessionId: "session",
          filter: [filter],
        }),
      ).rejects.toThrow("Unsupported session filter");
      expect(mocks.query).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      filter: [
        {
          column: "unsupported",
          type: "string",
          operator: "=",
          value: "child",
        },
      ],
    },
    {
      filter: [
        {
          column: "positionInTrace",
          type: "positionInTrace",
          operator: "=",
          key: "root",
        },
      ],
    },
    {
      filter: [{ column: "rootName", type: "number", operator: "=", value: 1 }],
    },
  ])(
    "rejects unsupported filters instead of silently ignoring them",
    ({ filter }) => {
      expect(sessionTraceFilterSchema.safeParse(filter).success).toBe(false);
    },
  );

  it("normalizes saved root filters to observation filters", () => {
    expect(
      sessionTraceFilterSchema.parse([
        { column: "rootName", type: "string", operator: "=", value: "agent" },
        {
          column: "rootType",
          type: "string",
          operator: "=",
          value: "GENERATION",
        },
        { column: "rootLevel", type: "string", operator: "=", value: "ERROR" },
      ]),
    ).toEqual([
      { column: "name", type: "string", operator: "=", value: "agent" },
      { column: "type", type: "string", operator: "=", value: "GENERATION" },
      { column: "level", type: "string", operator: "=", value: "ERROR" },
    ]);
  });
});
