// The agent scope's row conditions (`agentScopeConditions`) in both hosts
// that take them: the events row selection (`compileEventsRowConditions`)
// and the v2 observations dashboard (`QueryBuilder.build`). The execution
// tests run the compiled SQL on fixture rows in `clickhouse local`: `name`
// keeps exact alias membership, `requireRun` verified runs across names, both
// their AND, and `requireRun: false` the same SQL as no scope. The snapshots
// pin the dashboard SQL of a run scope, a name plus run scope and a run
// selection, and the events count of a run selection; the other
// row-selection snapshots live in `events.golden.test.ts`.
import { afterAll, describe, expect, it, vi } from "vitest";

import { type AgentScope, agentScopeSchema } from "../agentScope";
import type { FilterStateCondition } from "../../../query-ast/filterStateCodec";
import type { QueryType } from "../../query/types";
import { compileEventsRowConditions } from "../../../server/queries/clickhouse-sql/events-observation-row-selection";
import {
  capturedQueries,
  describeGolden,
  executeClickhouseLocal,
  normalizeCapturedQueries,
  queueQueryResult,
  resetCaptures,
  substituteNamedParams,
} from "../../../server/repositories/__tests__/goldenHarness";
import { getObservationsCountFromEventsTable } from "../../../server/repositories/events";
import {
  agentEventSelection,
  agentScopeConditions,
} from "./agentScopeConditions";

// Record the exec seam instead of hitting ClickHouse.
vi.mock("../../../server/repositories/clickhouse", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../server/repositories/clickhouse")
    >();
  const { buildClickhouseMock } =
    await import("../../../server/repositories/__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

// build() otherwise asks Redis whether the project is an OTEL user.
vi.mock("../../../server/clickhouse/queryOptions", () => ({
  shouldSkipObservationsFinal: vi.fn().mockResolvedValue(false),
  shouldSkipScoresDedup: vi.fn().mockReturnValue(false),
  shouldAllowLargeGroupings: vi.fn().mockReturnValue(false),
}));

import { QueryBuilder } from "../../query/server/queryBuilder";
import { executeQuery } from "../../query/server/queryExecutor";

const PROJECT_ID = "agent-scope-project";
const NAME: AgentScope = { name: "Researcher" };
const RUN: AgentScope = { requireRun: true };
const NAME_AND_RUN: AgentScope = { name: "Researcher", requireRun: true };
const RUNS: AgentScope = { name: "Researcher", selection: "runs" };

const DASHBOARD_QUERY: QueryType = {
  view: "observations",
  dimensions: [],
  metrics: [{ measure: "count", aggregation: "count" }],
  filters: [],
  timeDimension: null,
  fromTimestamp: "2025-01-01T00:00:00.000Z",
  toTimestamp: "2025-01-02T00:00:00.000Z",
  orderBy: null,
};

/** Casts every `{name:Type}` placeholder so `clickhouse local` sees its type. */
const typedPlaceholders = (sql: string) =>
  sql.replace(
    /\{[A-Za-z0-9_]+:([^}]+)\}/g,
    (placeholder, type: string) => `CAST(${placeholder} AS ${type})`,
  );

describe("agent scope schema", () => {
  // A stripped unknown key would parse as `{}` and return every row.
  it("rejects an unknown key instead of reading it as no scope", () => {
    expect(agentScopeSchema.safeParse({ nme: "Researcher" }).success).toBe(
      false,
    );
    expect(agentScopeSchema.safeParse({}).success).toBe(true);
  });
});

describeGolden("agent scope row selection", { needs: "local" }, () => {
  it("keeps exact membership separate from verified runs before paging and aggregation", () => {
    const nameKey = "attributes.agent.name";
    const langchainKey = "lc_agent_name";
    const genAiKey = "attributes.gen_ai.agent.name";
    const invokeAgent = { "attributes.gen_ai.operation.name": "invoke_agent" };
    type Row = {
      id: string;
      metadata: Record<string, string>;
      hour?: number;
      projectId?: string;
      userId?: string;
      date?: string;
      parentId?: string;
      scope?: string;
    };
    const rows: Row[] = [
      {
        id: "run-one",
        scope: "pydantic-ai",
        metadata: { [nameKey]: "Researcher", ...invokeAgent },
      },
      {
        id: "run-two",
        scope: "gcp.vertex.agent",
        hour: 1,
        metadata: { [langchainKey]: "Researcher", ...invokeAgent },
      },
      {
        id: "overlap-run",
        scope: "eve.agent",
        hour: 1,
        metadata: {
          [nameKey]: "Researcher",
          [langchainKey]: "Researcher",
          [genAiKey]: "Researcher",
          ...invokeAgent,
        },
      },
      {
        id: "other-run",
        scope: "strands.telemetry.tracer",
        metadata: { [genAiKey]: "Planner", ...invokeAgent },
      },
      {
        id: "oi-run",
        metadata: {
          [nameKey]: "Reviewer",
          "attributes.openinference.span.kind": "AGENT",
        },
      },
      {
        id: "oi-unnamed",
        metadata: {
          [langchainKey]: "Reviewer",
          "attributes.openinference.span.kind": "AGENT",
        },
      },
      // The run span of the seeder's recorded Microsoft Agent Framework trace
      // (`microsoft-agent-2025-10-14.json`).
      {
        id: "agent-framework-run",
        scope: "agent_framework",
        metadata: {
          [genAiKey]: "99981f6a-abd1-4d09-9fba-00e2ab172193",
          ...invokeAgent,
        },
      },
      { id: "generation", metadata: { [langchainKey]: "Researcher" } },
      { id: "untagged-child", parentId: "run-one", metadata: {} },
      {
        id: "unknown",
        scope: "unknown-producer",
        metadata: { [genAiKey]: "Researcher", ...invokeAgent },
      },
      {
        id: "vercel",
        scope: "gen_ai",
        metadata: { [genAiKey]: "Planner", ...invokeAgent },
      },
      {
        id: "ambiguous",
        scope: "pydantic-ai",
        metadata: {
          [nameKey]: "Researcher",
          [langchainKey]: "Other",
          ...invokeAgent,
        },
      },
      {
        id: "long-conflict",
        scope: "pydantic-ai",
        metadata: {
          [nameKey]: `${"x".repeat(200)}A`,
          [langchainKey]: `${"x".repeat(200)}B`,
          ...invokeAgent,
        },
      },
      { id: "unnamed", scope: "pydantic-ai", metadata: invokeAgent },
      { id: "case", metadata: { [nameKey]: "researcher" } },
      { id: "space", metadata: { [nameKey]: "Researcher " } },
      { id: "prefix", metadata: { [nameKey]: "Researcher two" } },
      {
        id: "other-project",
        scope: "pydantic-ai",
        projectId: "another-project",
        metadata: { [nameKey]: "Researcher", ...invokeAgent },
      },
      {
        id: "other-user",
        scope: "pydantic-ai",
        userId: "another-user",
        metadata: { [nameKey]: "Researcher", ...invokeAgent },
      },
      {
        id: "outside-window",
        scope: "pydantic-ai",
        date: "2026-01-01 00:00:00",
        metadata: { [nameKey]: "Researcher", ...invokeAgent },
      },
    ];
    const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
    const strings = (values: string[]) => `[${values.map(quote).join(", ")}]`;
    const source = rows
      .map(
        (row) => `SELECT
      ${quote(row.projectId ?? PROJECT_ID)} AS project_id,
      'one-trace' AS trace_id,
      ${quote(row.id)} AS span_id,
      ${quote(row.parentId ?? "")} AS parent_span_id,
      ${quote(row.scope ?? "")} AS scope_name,
      'SPAN' AS type,
      ${quote(row.id)} AS name,
      ${quote(row.userId ?? "selected-user")} AS user_id,
      toDateTime64(${quote(row.date ?? `2026-01-02 0${row.hour ?? 0}:00:00`)}, 3, 'UTC') AS start_time,
      ${strings(Object.keys(row.metadata))} AS metadata_names,
      ${strings(Object.values(row.metadata))} AS metadata_values
    `,
      )
      .join(" UNION ALL ");
    const window: FilterStateCondition[] = [
      {
        type: "datetime",
        column: "startTime",
        operator: ">=",
        value: new Date("2026-01-02T00:00:00Z"),
      },
      {
        type: "datetime",
        column: "startTime",
        operator: "<",
        value: new Date("2026-01-03T00:00:00Z"),
      },
      {
        type: "string",
        column: "userId",
        operator: "=",
        value: "selected-user",
      },
    ];
    const conditions = (scope?: AgentScope, filter = window) =>
      compileEventsRowConditions({
        projectId: PROJECT_ID,
        filter,
        extraEventsConditions: agentScopeConditions(scope),
      });
    const select = (
      scope: AgentScope | undefined,
      selection: string,
      suffix = "",
    ) => {
      const { events } = conditions(scope);
      if (!events) throw new Error("Expected scoped row conditions");
      return executeClickhouseLocal(
        substituteNamedParams(
          `WITH matching AS (SELECT * FROM (${source}) AS e WHERE ${typedPlaceholders(events.sql)}) SELECT ${selection} FROM matching ${suffix}`,
          events.params,
        ),
      );
    };
    const ids = (scope?: AgentScope) =>
      select(scope, "span_id", "ORDER BY span_id").split("\n");

    expect(ids(NAME)).toEqual([
      "ambiguous",
      "generation",
      "overlap-run",
      "run-one",
      "run-two",
      "unknown",
    ]);
    expect(ids({ name: "Other" })).toEqual(["ambiguous"]);
    expect(ids(RUN)).toEqual([
      "agent-framework-run",
      "oi-run",
      "other-run",
      "overlap-run",
      "run-one",
      "run-two",
      "unknown",
      "vercel",
    ]);
    for (const unset of [{}, { requireRun: false }]) {
      expect(conditions(unset)).toEqual(conditions());
      expect(conditions({ ...NAME, ...unset })).toEqual(conditions(NAME));
    }
    expect(conditions(RUN, []).requiresEventsFull).toBe(true);
    expect(conditions(NAME, []).requiresEventsFull).toBe(false);
    expect(conditions({ name: "x".repeat(200) }, []).requiresEventsFull).toBe(
      true,
    );
    expect(select(undefined, "count()")).toBe("17");
    expect(select(NAME_AND_RUN, "count()")).toBe("4");
    expect(
      select(NAME_AND_RUN, "span_id", "ORDER BY span_id LIMIT 1 OFFSET 1"),
    ).toBe("run-one");
    expect(
      select(
        NAME_AND_RUN,
        "toHour(start_time), count()",
        "GROUP BY toHour(start_time) ORDER BY toHour(start_time)",
      ),
    ).toBe("0\t2\n1\t2");
  });
});

describeGolden("agent scope dashboard", { needs: "local" }, () => {
  it("counts repeated starts and one named-only trace before bucketing", async () => {
    const source = `SELECT '${PROJECT_ID}' AS project_id, observation.1 AS trace_id,
      observation.2 AS span_id, observation.6 AS event_ts, 0 AS is_deleted, materialize(['attributes.agent.name','attributes.gen_ai.operation.name','attributes.openinference.span.kind']) AS metadata_names,
      [observation.3, observation.4, ''] AS metadata_values, 'gen_ai' AS scope_name,
      toDateTime64('2025-01-01 01:00:00', 3, 'UTC') + toIntervalHour(observation.5) AS start_time
      FROM (SELECT arrayJoin([
        ('mixed', 'a', 'Researcher', 'chat', 0, 2),
        ('mixed', 'b', 'Researcher', 'invoke_agent', 1, 2),
        ('mixed', 'c', 'Researcher', 'invoke_agent', 2, 2),
        ('other', 'd', 'Reviewer', 'invoke_agent', 0, 2),
        ('other', 'e', 'Researcher', 'chat', 0, 1),
        ('other', 'e', 'Researcher', 'chat', 0, 2),
        ('other', 'f', 'Researcher', 'chat', 1, 2),
        ('', 'g', 'Researcher', 'chat', 1, 2)
      ]) AS observation)`;
    const scope = agentScopeSchema.parse({
      name: "Researcher",
      selection: "runs",
    });
    const { query, parameters } = await new QueryBuilder(undefined, "v2").build(
      { ...DASHBOARD_QUERY, timeDimension: { granularity: "hour" } },
      PROJECT_ID,
      true,
      agentScopeConditions(scope, DASHBOARD_QUERY),
    );
    const result = executeClickhouseLocal(
      substituteNamedParams(
        `WITH fixture AS (${source}), events_core AS (SELECT * FROM fixture), events_full AS (SELECT * FROM fixture) SELECT count_count FROM (${typedPlaceholders(query)}) WHERE count_count > 0 ORDER BY time_dimension`,
        parameters,
      ),
    );
    expect(result).toBe("1\n1\n1");

    // Both traces have an earlier observation that is not a Researcher run.
    // Rank the selected keys first, including the trace without a recorded start.
    resetCaptures();
    queueQueryResult([{ count: "0" }]);
    await getObservationsCountFromEventsTable({
      projectId: PROJECT_ID,
      ...agentEventSelection(scope),
      filter: [
        {
          type: "datetime",
          column: "startTime",
          operator: ">=",
          value: new Date(DASHBOARD_QUERY.fromTimestamp),
        },
        {
          type: "datetime",
          column: "startTime",
          operator: "<=",
          value: new Date(DASHBOARD_QUERY.toTimestamp),
        },
        {
          type: "positionInTrace",
          column: "positionInTrace",
          operator: "=",
          key: "first",
        },
      ],
    });
    const [count] = capturedQueries;
    expect(
      executeClickhouseLocal(
        substituteNamedParams(
          `WITH fixture AS (${source}), events_core AS (SELECT * FROM fixture), events_full AS (SELECT * FROM fixture) SELECT * FROM (${typedPlaceholders(count.query)})`,
          count.params ?? {},
        ),
      ),
    ).toBe("2");
    resetCaptures();
  });

  it("applies the scope before either dashboard aggregation plan", async () => {
    const source = `SELECT '${PROJECT_ID}' AS project_id, 'one-trace' AS trace_id,
      observation.1 AS span_id, observation.2 AS metadata_names, observation.3 AS metadata_values, observation.4 AS scope_name,
      toDateTime64('2025-01-01 01:00:00', 3, 'UTC') AS start_time
      FROM (SELECT arrayJoin([
        ('run-one', ['attributes.agent.name', 'attributes.gen_ai.operation.name'], ['Researcher', 'invoke_agent'], ''),
        ('run-two', ['attributes.agent.name', 'attributes.openinference.span.kind'], ['Reviewer', 'AGENT'], ''),
        ('setup', ['lc_agent_name', 'attributes.gen_ai.operation.name'], ['Researcher', 'create_agent'], ''),
        ('unnamed', [], [], '')
      ]) AS observation)`;
    const builder = new QueryBuilder(undefined, "v2");
    const build = (scope: AgentScope | undefined, single: boolean) =>
      builder.build(
        DASHBOARD_QUERY,
        PROJECT_ID,
        single,
        agentScopeConditions(scope),
      );
    const count = async (scope: AgentScope | undefined, single: boolean) => {
      const { query, parameters } = await build(scope, single);
      return executeClickhouseLocal(
        substituteNamedParams(
          `WITH fixture AS (${source}), events_core AS (SELECT * FROM fixture), events_full AS (SELECT * FROM fixture) ${typedPlaceholders(query)}`,
          parameters,
        ),
      );
    };
    for (const single of [true, false]) {
      expect(await count(undefined, single)).toBe("4");
      expect(await count(RUN, single)).toBe("2");
      expect(await count(NAME, single)).toBe("2");
      expect(await count(NAME_AND_RUN, single)).toBe("1");
    }
  });
});

describeGolden("agent scope dashboard SQL", () => {
  afterAll(() => {
    resetCaptures();
  });

  // The run condition reads untruncated metadata values, so the query routes
  // to events_full.
  it.each([
    ["run", RUN],
    ["name+run", NAME_AND_RUN],
  ] as const)("build agentScope=%s", async (_name, scope) => {
    await executeQuery(PROJECT_ID, DASHBOARD_QUERY, "v2", true, {
      extraEventsConditions: agentScopeConditions(scope),
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // A run selection reads its keys from the dashboard range, bounded
  // inclusively at both ends.
  it("build agentScope=runs range=set", async () => {
    await executeQuery(PROJECT_ID, DASHBOARD_QUERY, "v2", true, {
      extraEventsConditions: agentScopeConditions(RUNS, DASHBOARD_QUERY),
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // The events host reads the selected keys within the filter's start-time
  // bounds.
  it("getObservationsCountFromEventsTable agentEventSelection=runs", async () => {
    queueQueryResult([{ count: "0" }]);
    await getObservationsCountFromEventsTable({
      projectId: PROJECT_ID,
      ...agentEventSelection(RUNS),
      filter: [
        {
          type: "datetime",
          column: "startTime",
          operator: ">=",
          value: new Date(DASHBOARD_QUERY.fromTimestamp),
        },
        {
          type: "datetime",
          column: "startTime",
          operator: "<=",
          value: new Date(DASHBOARD_QUERY.toTimestamp),
        },
      ],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // The table's date range plus a start-time column filter ending before it:
  // the bounds cross, so no row matches, and the count still runs.
  it("getObservationsCountFromEventsTable agentEventSelection=runs bounds=crossing", async () => {
    const from = new Date(DASHBOARD_QUERY.fromTimestamp);
    queueQueryResult([{ count: "0" }]);
    await getObservationsCountFromEventsTable({
      projectId: PROJECT_ID,
      ...agentEventSelection(RUNS),
      filter: [
        { type: "datetime", column: "startTime", operator: ">=", value: from },
        {
          type: "datetime",
          column: "startTime",
          operator: "<=",
          value: new Date(DASHBOARD_QUERY.toTimestamp),
        },
        {
          type: "datetime",
          column: "startTime",
          operator: "<",
          value: new Date(from.getTime() - 3_600_000),
        },
      ],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });
});
