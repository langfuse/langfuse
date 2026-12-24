// PROTOTYPE (RLS research spike): app-layer row scope vs ClickHouse row policies, same query, same data.

import { createClient } from "@clickhouse/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  compileClickhouseQuery,
  compileClickhouseCondition,
} from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import { count, dedup, withoutDedup } from "../query-ast/extensions";
import { type RowScope } from "../query-ast/rowScope";
import {
  createEventsCh,
  createScoresCh,
  createTracesCh,
} from "../test-utils/clickhouse-helpers";
import {
  createEvent,
  createTrace,
  createTraceScore,
} from "../test-utils/tracing-factory";
import { parsePolicyConditions, resolveRowScope } from "./policy";

const p1 = `rls-p1-${Date.now()}`;
const p2 = `rls-p2-${Date.now()}`;
const url = process.env.CLICKHOUSE_URL ?? "http://localhost:8123";
const admin = createClient({ url, username: "default", password: "" });
const app = createClient({
  url,
  username: process.env.CLICKHOUSE_USER ?? "clickhouse",
  password: process.env.CLICKHOUSE_PASSWORD ?? "clickhouse",
});
const reader = createClient({ url, username: "rls_reader", password: "rls" });
const db = getClickhouseKysely();

// id, project, environment, tags
const traceRows = [
  ["t1", p1, "prod", ["team:a"]],
  ["t2", p1, "prod", ["team:b"]],
  ["t3", p1, "dev", ["team:a"]],
  ["t4", p1, "prod", []],
  ["t5", p2, "prod", ["team:a"]],
] as const;

const scopeArray = "Array(Tuple(Array(String), Array(String)))";
const scopeExpr = `JSONExtract(getSetting('SQL_rls_scope'), '${scopeArray}')`;
const taggedPolicy = `project_id = getSetting('SQL_rls_project') AND arrayExists(d -> (empty(d.1) OR has(d.1, environment)) AND (empty(d.2) OR hasAny(tags, d.2)), ${scopeExpr})`;
const untaggedPolicy = `project_id = getSetting('SQL_rls_project') AND arrayExists(d -> (empty(d.1) OR has(d.1, environment)) AND empty(d.2), ${scopeExpr})`;

const scenarios: Record<string, { grants: string[]; traces: string[] }> = {
  "prod and team a": {
    grants: [`project:(${p1}) env:prod team:(a)`],
    traces: ["t1"],
  },
  "two grants OR together": {
    grants: [`project:(${p1}) env:prod team:(a)`, `project:(${p1}) env:dev`],
    traces: ["t1", "t3"],
  },
  "grant for another project only (empty set)": {
    grants: [`project:(${p2})`],
    traces: [],
  },
  "empty environment list": {
    grants: [`project:(${p1}) env:()`],
    traces: [],
  },
  "no grants at all": { grants: [], traces: [] },
  "whole project": {
    grants: [`project:(${p1})`],
    traces: ["t1", "t2", "t3", "t4"],
  },
  "env only, any project": { grants: [`env:dev`], traces: ["t3"] },
};

const queries = {
  "plain select": () =>
    db
      .selectFrom("traces as t")
      .$call(dedup(["traces"], "final"))
      .select("t.id as id"),
  "aggregate by environment": () =>
    db
      .selectFrom("traces as t")
      .$call(dedup(["traces"], "final"))
      .select(["t.environment as id", count().as("n")])
      .groupBy("t.environment"),
  "events inner join traces": () =>
    db
      .selectFrom("events as e")
      .innerJoin(
        (qb) =>
          qb
            .selectFrom("traces as t")
            .$call(dedup(["traces"], "final"))
            .select(["t.id as id"])
            .as("tr"),
        (join) => join.onRef("tr.id", "=", "e.trace_id"),
      )
      .select("e.trace_id as id"),
  "events left join traces (right side hidden)": () =>
    db
      .selectFrom("events as e")
      .leftJoin("traces as t", (join) => join.onRef("t.id", "=", "e.trace_id"))
      .$call(withoutDedup(["traces"], "prototype"))
      .select(["e.trace_id as id", "t.id as joined"]),
  "IN subquery over scores": () =>
    db
      .selectFrom("traces as t")
      .$call(dedup(["traces"], "final"))
      .select("t.id as id")
      .where("t.id", "in", (qb) =>
        qb
          .selectFrom("scores as s")
          .$call(withoutDedup(["scores"], "prototype"))
          .select("s.trace_id"),
      ),
  CTE: () =>
    db
      .with("recent", (qb) =>
        qb
          .selectFrom("traces as t")
          .$call(dedup(["traces"], "final"))
          .select(["t.id as id", "t.environment as environment"]),
      )
      .selectFrom("recent as r")
      .select("r.id as id"),
  "caller already filters project_id": () =>
    db
      .selectFrom("traces as t")
      .$call(dedup(["traces"], "final"))
      .select("t.id as id")
      .where("t.project_id", "=", p1),
};

/** encodeScope encodes a row scope as the SQL_rls_scope setting the row policies read. */
function encodeScope(scope: RowScope): string {
  if (scope.kind === "none") return "[]";
  if (scope.kind === "all") return "[[[],[]]]";
  return JSON.stringify(
    scope.disjuncts.map((d) => [
      d.environment ?? [],
      (d.team ?? []).map((team) => `team:${team}`),
    ]),
  );
}

async function rows(
  client: typeof admin,
  compiled: { sql: string; params: Record<string, unknown> },
  settings: Record<string, string> = {},
): Promise<string[]> {
  const result = await client.query({
    query: compiled.sql,
    query_params: compiled.params,
    format: "JSONEachRow",
    clickhouse_settings: settings,
  });
  const json = await result.json<{ id: string; n?: number; joined?: string }>();
  return json
    .map((r) => [r.id, r.n, r.joined].filter((v) => v !== undefined).join(":"))
    .sort();
}

async function viaApp(build: () => any, scope: RowScope) {
  return rows(
    app,
    compileClickhouseQuery(build(), p1, "p", { rowScope: scope }),
  );
}

async function viaRowPolicy(build: () => any, scope: RowScope) {
  return rows(reader, compileClickhouseQuery(build(), p1), {
    SQL_rls_project: p1,
    SQL_rls_scope: encodeScope(scope),
  });
}

beforeAll(async () => {
  await admin.command({ query: "DROP USER IF EXISTS rls_reader" });
  await admin.command({
    query: "CREATE USER rls_reader IDENTIFIED WITH plaintext_password BY 'rls'",
  });
  await admin.command({ query: "GRANT SELECT ON default.* TO rls_reader" });
  for (const table of ["traces", "events_core", "events_full"]) {
    await admin.command({
      query: `CREATE ROW POLICY OR REPLACE rls_${table} ON default.${table} USING ${taggedPolicy} TO rls_reader`,
    });
  }
  await admin.command({
    query: `CREATE ROW POLICY OR REPLACE rls_scores ON default.scores USING ${untaggedPolicy} TO rls_reader`,
  });

  const now = Date.now();
  await createTracesCh(
    traceRows.map(([id, project_id, environment, tags]) =>
      createTrace({
        id,
        project_id,
        environment,
        tags: [...tags],
        timestamp: now,
      }),
    ),
  );
  await createEventsCh(
    traceRows.map(([id, project_id, environment, tags]) =>
      createEvent({
        span_id: `${id}-span`,
        trace_id: id,
        project_id,
        environment,
        tags: [...tags],
        start_time: now * 1000,
      }),
    ),
  );
  await createScoresCh(
    traceRows.map(([id, project_id, environment]) =>
      createTraceScore({
        id: `${id}-score`,
        trace_id: id,
        project_id,
        environment,
        timestamp: now,
      }),
    ),
  );
});

afterAll(async () => {
  for (const table of ["traces", "events_core", "events_full", "scores"]) {
    await admin.command({
      query: `DROP ROW POLICY IF EXISTS rls_${table} ON default.${table}`,
    });
  }
  await admin.command({ query: "DROP USER IF EXISTS rls_reader" });
});

describe.each(Object.entries(scenarios))("%s", (_name, scenario) => {
  const scope = resolveRowScope(scenario.grants.map(parsePolicyConditions), p1);

  it("plain select returns exactly the granted traces on both routes", async () => {
    const expected = [...scenario.traces].sort();
    expect(await viaApp(queries["plain select"], scope)).toEqual(expected);
    expect(await viaRowPolicy(queries["plain select"], scope)).toEqual(
      expected,
    );
  });

  it.each(Object.keys(queries))(
    "%s matches the row policy result",
    async (key) => {
      const build = queries[key as keyof typeof queries];
      expect(await viaApp(build, scope)).toEqual(
        await viaRowPolicy(build, scope),
      );
    },
  );
});

describe("row versions whose scope changed (tags edited team:a -> team:b)", () => {
  const p3 = `rls-p3-${Date.now()}`;
  const scope = resolveRowScope([parsePolicyConditions(`team:(a)`)], p3);
  const build = (choice: "final" | "latest") => () =>
    db
      .selectFrom("traces as t")
      .$call(
        choice === "final"
          ? dedup(["traces"], "final")
          : dedup(["traces"], "latest"),
      )
      .select(["t.id as id"])
      .where("t.id", "=", "t6");
  const run = async (choice: "final" | "latest") => ({
    app: await rows(
      app,
      compileClickhouseQuery(build(choice)(), p3, "p", { rowScope: scope }),
    ),
    rowPolicy: await rows(reader, compileClickhouseQuery(build(choice)(), p3), {
      SQL_rls_project: p3,
      SQL_rls_scope: encodeScope(scope),
    }),
  });

  beforeAll(async () => {
    const now = Date.now();
    await createTracesCh([
      createTrace({
        id: "t6",
        project_id: p3,
        tags: ["team:a"],
        timestamp: now,
        event_ts: now - 60_000,
      }),
    ]);
    await createTracesCh([
      createTrace({
        id: "t6",
        project_id: p3,
        tags: ["team:b"],
        timestamp: now,
        event_ts: now,
      }),
    ]);
  });

  it("FINAL hides the trace on both routes", async () => {
    expect(await run("final")).toEqual({ app: [], rowPolicy: [] });
  });

  it("latest dedup filters before picking the latest version and returns the stale row on both routes", async () => {
    expect(await run("latest")).toEqual({ app: ["t6"], rowPolicy: ["t6"] });
  });
});

describe("gaps the app layer does not cover", () => {
  const scope = resolveRowScope(
    [parsePolicyConditions(`env:prod team:(a)`)],
    p1,
  );

  it("team grants hide every score: scores carry no tags (both routes)", async () => {
    const build = () =>
      db
        .selectFrom("scores as s")
        .$call(dedup(["scores"], "final"))
        .select("s.trace_id as id");
    expect(await viaApp(build, scope)).toEqual([]);
    expect(await viaRowPolicy(build, scope)).toEqual([]);
  });

  it("a spliced condition (compileClickhouseCondition) carries no row scope", () => {
    const condition = compileClickhouseCondition(
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], "prototype"))
        .where("t.name", "=", "x"),
      p1,
      "c",
    );
    expect(condition.sql).not.toContain("environment");
  });

  it("legacy raw SQL bypasses the app layer but not the row policy", async () => {
    const raw = {
      sql: `SELECT id FROM traces FINAL WHERE project_id = {p:String}`,
      params: { p: p1 },
    };
    expect(await rows(app, raw)).toEqual(["t1", "t2", "t3", "t4"]);
    expect(
      await rows(reader, raw, {
        SQL_rls_project: p1,
        SQL_rls_scope: encodeScope(scope),
      }),
    ).toEqual(["t1"]);
  });

  it("row policy fails closed when the app forgets the settings", async () => {
    await expect(
      rows(reader, compileClickhouseQuery(queries["plain select"](), p1)),
    ).rejects.toThrow(/SQL_rls_/);
  });

  it("a caller can override the row-policy settings in its own SQL", async () => {
    const raw = {
      sql: `SELECT id FROM traces FINAL WHERE project_id = {p:String} SETTINGS SQL_rls_scope = '[[[],[]]]'`,
      params: { p: p1 },
    };
    expect(
      await rows(reader, raw, { SQL_rls_project: p1, SQL_rls_scope: "[]" }),
    ).toEqual(["t1", "t2", "t3", "t4"]);
  });
});
