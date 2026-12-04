// Pins the SQL the dedup pass emits per table, alone and with every pass.

import { createQueryId, type Kysely } from "kysely";
import { describe, expect, it } from "vitest";

import { compileClickhouseQuery, type ClickhouseCompilable } from "./compile";
import { ClickHouseQueryCompiler } from "./compiler";
import { DedupLoweringPlugin } from "./dedup";
import { getClickhouseKysely } from "./dialect";
import { limitBy, useFinal, withoutDedup } from "./extensions";
import { applyPassOnly, renderPassOutput } from "./__tests__/passHarness";
import { DEDUP_SPECS, type ClickHouseDatabase } from "./schema";

/** The registry declarations, restored after a test redeclares a table. */
const REGISTRY_SPECS = { ...DEDUP_SPECS };

// The dedup pass alone, so the physical `events_core` is read directly and no
// tenancy scope appears in the SQL.
function compile(builder: ClickhouseCompilable) {
  return renderPassOutput(applyPassOnly(builder, new DedupLoweringPlugin()));
}

/** The compile DB with `events_core`, which call sites reach only through routing. */
const eventsCoreDb = getClickhouseKysely() as unknown as Kysely<{
  events_core: ClickHouseDatabase["events"];
}>;

describe("per-table dedup lowering", () => {
  it("does not inject LIMIT BY or FINAL on events_core row reads", () => {
    const { sql } = compile(
      eventsCoreDb.selectFrom("events_core").select(["span_id", "project_id"]),
    );
    const lower = sql.toLowerCase();
    expect(lower).not.toContain("limit 1 by");
    expect(lower).not.toMatch(/\bfinal\b/);
  });

  it("does not wrap events_core DISTINCT", () => {
    const { sql } = compile(
      eventsCoreDb.selectFrom("events_core").select("environment").distinct(),
    );
    const lower = sql.toLowerCase();
    expect(lower).not.toContain("limit 1 by");
    expect(lower).not.toContain("from (select *");
  });

  it("does not wrap events_core aggregations", () => {
    const { sql } = compile(
      eventsCoreDb
        .selectFrom("events_core")
        .select((eb) => ["environment", eb.fn.countAll().as("n")])
        .groupBy("environment"),
    );
    const lower = sql.toLowerCase();
    expect(lower).not.toContain("limit 1 by");
    expect(lower).not.toContain("from (select *");
    expect(lower).toContain("group by environment");
  });

  it("still emits an explicit caller LIMIT BY", () => {
    const { sql } = compile(
      eventsCoreDb
        .selectFrom("events_core")
        .select("span_id")
        .orderBy("event_ts", "desc")
        .$call(
          limitBy({
            count: 1,
            columns: (eb) => [eb.ref("span_id"), eb.ref("project_id")],
          }),
        ),
    );
    expect(sql.toLowerCase().split("limit 1 by").length - 1).toBe(1);
  });

  it("qualifies the version sort and LIMIT BY key with the FROM alias", () => {
    DEDUP_SPECS.traces = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      const { sql } = compile(
        getClickhouseKysely().selectFrom("traces as t").select("t.id"),
      );
      expect(sql).toBe(
        "select t.id from traces as t order by t.event_ts desc limit 1 by t.id",
      );
    } finally {
      DEDUP_SPECS.traces = REGISTRY_SPECS.traces;
    }
  });

  it.each([
    [
      "an inner join",
      () =>
        getClickhouseKysely()
          .selectFrom("traces as t")
          .innerJoin("observations as o", "o.trace_id", "t.id")
          .select(["t.id", "o.start_time"]),
      "select t.id, o.start_time from traces as t inner join observations as o on o.trace_id = t.id",
    ],
    [
      "a comma FROM",
      () =>
        getClickhouseKysely()
          .selectFrom(["traces as t", "observations as o"])
          .select(["t.id", "o.start_time"]),
      "select t.id, o.start_time from traces as t, observations as o",
    ],
  ])("leaves a select with %s unlowered", (_shape, build, expected) => {
    // LIMIT 1 BY the FROM key would drop every joined row but one per key.
    DEDUP_SPECS.traces = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      expect(compile(build()).sql).toBe(expected);
    } finally {
      DEDUP_SPECS.traces = REGISTRY_SPECS.traces;
    }
  });

  it("appends the version as a tiebreaker to a caller ORDER BY under its LIMIT BY", () => {
    DEDUP_SPECS.traces = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      const { sql } = compile(
        getClickhouseKysely()
          .selectFrom("traces as t")
          .select(["t.id", "t.environment"])
          .orderBy("t.environment")
          .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("t.id")] })),
      );
      expect(sql).toMatch(
        /order by t\.environment, t\.event_ts desc limit 1 by t\.id$/,
      );
    } finally {
      DEDUP_SPECS.traces = REGISTRY_SPECS.traces;
    }
  });

  it("rejects a declared final strategy, which has no emitter", () => {
    DEDUP_SPECS.traces = { strategy: "final" };
    try {
      expect(() =>
        compile(getClickhouseKysely().selectFrom("traces").select("id")),
      ).toThrow(/Dedup strategy "final" is declared on traces/);
    } finally {
      DEDUP_SPECS.traces = REGISTRY_SPECS.traces;
    }
  });

  it("keeps the FROM alias when it wraps an aggregate", () => {
    DEDUP_SPECS.scores = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      const { sql } = compile(
        getClickhouseKysely()
          .selectFrom("scores as s")
          .select((eb) => eb.fn.countAll().as("n")),
      );
      expect(sql).toBe(
        "select count(*) as n from (select * from scores as s order by s.event_ts desc limit 1 by s.id) as s",
      );
    } finally {
      DEDUP_SPECS.scores = REGISTRY_SPECS.scores;
    }
  });

  it("rejects FINAL on a table that declares limitBy dedup", () => {
    // FINAL and LIMIT 1 BY both pick the latest version, and the aggregate
    // wrap would move the FROM item into a subquery, so the pair is refused.
    DEDUP_SPECS.scores = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      expect(() =>
        compile(
          getClickhouseKysely()
            .selectFrom("scores as s")
            .$call(useFinal(["scores"]))
            .select((eb) => eb.fn.countAll().as("n")),
        ),
      ).toThrow(/FINAL cannot be combined with the limitBy dedup/);
    } finally {
      DEDUP_SPECS.scores = REGISTRY_SPECS.scores;
    }
  });

  it("does not count an aggregate inside a scalar subquery as the outer select's", () => {
    // `count(*)` belongs to the subquery, so the outer read keeps row dedup.
    DEDUP_SPECS.traces = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      const { sql } = compile(
        getClickhouseKysely()
          .selectFrom("traces as t")
          .select((eb) => [
            "t.id",
            eb
              .selectFrom("scores as s")
              .select((inner) => inner.fn.countAll().as("n"))
              .as("n"),
          ]),
      );
      expect(sql).toMatch(/order by t\.event_ts desc limit 1 by t\.id$/);
    } finally {
      DEDUP_SPECS.traces = REGISTRY_SPECS.traces;
    }
  });

  it("does not stamp a tree the tenancy pass did not stamp", () => {
    DEDUP_SPECS.traces = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      const lowered = applyPassOnly(
        getClickhouseKysely().selectFrom("traces as t").select("t.id"),
        new DedupLoweringPlugin(),
      );
      expect(() =>
        new ClickHouseQueryCompiler().compileQuery(lowered, createQueryId()),
      ).toThrow(/tenancy injection pass was not applied/);
      // The pass did rewrite the tree it left unstamped.
      expect(renderPassOutput(lowered).sql).toContain("limit 1 by t.id");
    } finally {
      DEDUP_SPECS.traces = REGISTRY_SPECS.traces;
    }
  });

  it("leaves a perRead table to the read", () => {
    const { sql } = compile(
      getClickhouseKysely().selectFrom("traces").select("id"),
    );
    expect(sql.toLowerCase()).not.toContain("limit 1 by");
    expect(sql.toLowerCase()).not.toMatch(/\bfinal\b/);
  });
});

// Every compile pass: the project scope lands inside the dedup wrap, before
// LIMIT BY picks one version per key, so another project's newer version of a
// shared key cannot hide this project's row.
describe("dedup lowering with every compile pass", () => {
  it.each([
    [
      "a row read",
      "traces" as const,
      () => getClickhouseKysely().selectFrom("traces as t").select("t.id"),
      "select t.id from traces as t where t.project_id = {p1:String} order by t.event_ts desc limit 1 by t.id",
    ],
    [
      "a wrapped aggregate",
      "scores" as const,
      () =>
        getClickhouseKysely()
          .selectFrom("scores as s")
          .select((eb) => eb.fn.countAll().as("n")),
      "select count(*) as n from (select * from scores as s where s.project_id = {p1:String} order by s.event_ts desc limit 1 by s.id) as s",
    ],
  ])("scopes %s before LIMIT BY", (_shape, table, build, expected) => {
    DEDUP_SPECS[table] = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      expect(compileClickhouseQuery(build(), "proj-1").sql).toBe(expected);
    } finally {
      DEDUP_SPECS[table] = REGISTRY_SPECS[table];
    }
  });

  // An execution's cost sums every summary row it wrote, re-written ones too.
  it("compiles a Topics cost sum unwrapped, with column-typed binds", () => {
    const query = getClickhouseKysely()
      .selectFrom("topic_facet_summaries as s")
      .$call(withoutDedup(["topic_facet_summaries"], "test fixture"))
      .select((eb) => [
        "s.execution_id as id",
        eb.fn.sum("s.total_cost").as("cost"),
      ])
      .where("s.facet_version", "=", 3)
      .where("s.unit_start_time", ">=", new Date("2026-01-01T00:00:00.000Z"))
      .groupBy("s.execution_id");
    expect(compileClickhouseQuery(query, "proj-1").sql).toBe(
      "select s.execution_id as id, sum(s.total_cost) as cost from topic_facet_summaries as s where s.project_id = {p1:String} and s.facet_version = {p2:UInt32} and s.unit_start_time >= {p3:DateTime64(3, 'UTC')} group by s.execution_id",
    );
  });
});
