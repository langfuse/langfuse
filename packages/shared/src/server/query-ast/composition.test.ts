// Pins ARRAY JOIN, LIMIT BY and FINAL placement at every nesting position.

import { type ExpressionBuilder } from "kysely";
import { describe, expect, it } from "vitest";

import {
  compileClickhouseQuery,
  compilerPasses,
  type ClickhouseCompilable,
} from "./compile";
import { DedupLoweringPlugin } from "./dedup";
import { getClickhouseKysely } from "./dialect";
import {
  arrayJoin,
  interval,
  limitBy,
  mapKeys,
  mapValues,
  toDate,
  dedup,
  withFill,
  withoutDedup,
} from "./extensions";
import { applyPassOnly, renderPassOutput } from "./__tests__/passHarness";
import { type ClickHouseDatabase } from "./schema";
import { defineView, fromView } from "./views";
import { TEST_FIXTURE_REASON } from "./__tests__/testFixtureReason";

// Raw compiler output (no `clickhouse format` binary needed), so these run
// unconditionally in CI. The raw SQL is lowercase; match case-insensitively.
const projectId = "p";

const costArrayJoin = () =>
  arrayJoin((eb: ExpressionBuilder<ClickHouseDatabase, "observations">) => ({
    cost_key: mapKeys(eb.ref("cost_details")),
    cost: mapValues(eb.ref("cost_details")),
  }));

const spanLimitBy = () =>
  limitBy({
    count: 1,
    columns: (eb: ExpressionBuilder<ClickHouseDatabase, "events">) => [
      eb.ref("span_id"),
      eb.ref("project_id"),
    ],
  });

describe("ARRAY JOIN composition across nesting positions", () => {
  it("emits ARRAY JOIN at the top level (baseline)", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom("observations")
      .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
      .select("environment")
      .$call(costArrayJoin());

    const { sql } = compileClickhouseQuery(qb, projectId);
    expect(sql).toMatch(/array join/i);
    expect(sql).toMatch(/mapkeys/i);
    expect(sql).toMatch(/mapvalues/i);
  });

  it("keeps ARRAY JOIN when applied inside a CTE body", () => {
    const db = getClickhouseKysely();
    const qb = db
      .with("aj", (qb) =>
        qb
          .selectFrom("observations")
          .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
          .select("environment")
          .$call(costArrayJoin()),
      )
      .selectFrom("aj")
      .select("environment");

    const { sql } = compileClickhouseQuery(qb, projectId);
    expect(sql).toMatch(/with aj as/i);
    // The ARRAY JOIN must live inside the CTE body and not leak into the outer
    // query. Split on the outer query (the `) select ... from aj` that closes
    // the CTE): the clause must appear before the split and be absent after it.
    const outerStart = sql.toLowerCase().search(/\)\s*select[\s\S]*from aj/i);
    expect(outerStart).toBeGreaterThan(-1);
    const cteBody = sql.slice(0, outerStart);
    const outerQuery = sql.slice(outerStart);
    expect(cteBody).toMatch(/array join/i);
    expect(outerQuery).not.toMatch(/array join/i);
  });

  it("keeps ARRAY JOIN when applied inside a subquery", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom(
        db
          .selectFrom("observations")
          .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
          .select("environment")
          .$call(costArrayJoin())
          .as("sub"),
      )
      .select("environment");

    const { sql } = compileClickhouseQuery(qb, projectId);
    // Outer query has no ARRAY JOIN; presence proves the subquery clause held.
    expect(sql).toMatch(/array join/i);
  });

  it("keeps ARRAY JOIN when applied inside a virtual-view body", () => {
    const db = getClickhouseKysely();
    const view = defineView("aj_view")<{ environment: string }>(() =>
      db
        .selectFrom("observations")
        .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
        .select("environment")
        .$call(costArrayJoin()),
    );

    const qb = fromView(view).select("environment");

    const { sql } = compileClickhouseQuery(qb, projectId);
    // Outer query only selects from the view alias; presence proves the view
    // body's ARRAY JOIN composed into the emitted CTE.
    expect(sql).toMatch(/array join/i);
    expect(sql).toMatch(/with aj_view as/i);
  });
});

describe("LIMIT BY composition across nesting positions", () => {
  it("emits LIMIT BY at the top level (baseline)", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom("events")
      .select(["span_id", "project_id"])
      .orderBy("event_ts", "desc")
      .$call(spanLimitBy());

    const { sql } = compileClickhouseQuery(qb, projectId);
    expect(sql).toMatch(/limit 1 by/i);
  });

  it("keeps LIMIT BY when applied inside a CTE body", () => {
    const db = getClickhouseKysely();
    const qb = db
      .with("lb", (qb) =>
        qb
          .selectFrom("events")
          .select(["span_id", "project_id"])
          .orderBy("event_ts", "desc")
          .$call(spanLimitBy()),
      )
      .selectFrom("lb")
      .select("span_id");

    const { sql } = compileClickhouseQuery(qb, projectId);
    // Outer query has no LIMIT BY; presence proves the CTE body's clause held.
    expect(sql).toMatch(/limit 1 by/i);
    expect(sql).toMatch(/with lb as/i);
  });
});

describe("FINAL composition across nesting positions", () => {
  it("emits FINAL at the top level (baseline)", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom("scores as s")
      .select("s.id")
      .$call(dedup(["scores"], "final"));

    const { sql } = compileClickhouseQuery(qb, projectId);
    expect(sql).toMatch(/scores as s final/i);
  });

  it("keeps FINAL when applied inside a CTE body", () => {
    const db = getClickhouseKysely();
    const qb = db
      .with("scored", (inner) =>
        inner
          .selectFrom("scores as s")
          .select("s.id")
          .$call(dedup(["scores"], "final")),
      )
      .selectFrom("scored")
      .select("id");

    const { sql } = compileClickhouseQuery(qb, projectId);
    const outerStart = sql
      .toLowerCase()
      .search(/\)\s*select[\s\S]*from scored/i);
    expect(outerStart).toBeGreaterThan(-1);
    const cteBody = sql.slice(0, outerStart);
    const outerQuery = sql.slice(outerStart);
    expect(cteBody).toMatch(/scores as s final/i);
    expect(outerQuery).not.toMatch(/final/i);
  });

  it("keeps FINAL on a JOIN table and not on events_core", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom("events as e")
      .innerJoin("scores as s", (join) =>
        join
          .onRef("e.trace_id", "=", "s.trace_id")
          .onRef("e.project_id", "=", "s.project_id"),
      )
      .$call(dedup(["scores"], "final"))
      .select("s.id");

    const { sql } = compileClickhouseQuery(qb, projectId);
    expect(sql).toMatch(/scores as s final/i);
    expect(sql).not.toMatch(/events_core as e final/i);
  });
});

// The builder plugins alone, with no compile pass: each attaches its clause
// to the select it is called on, and every compile pass, applied alone,
// keeps that clause wherever it sits.
describe("builder plugins alone", () => {
  const db = getClickhouseKysely();
  const day = new Date("2026-01-01T00:00:00.000Z");

  // Reads the logical `events` relation, so the routing pass rebuilds the
  // tree instead of returning it unchanged.
  /** `select e.span_id, s.value from events as e inner join scores as s … order by e.start_time`. */
  const joinedRead = () =>
    db
      .selectFrom("events as e")
      .innerJoin("scores as s", "s.trace_id", "e.trace_id")
      .select(["e.span_id", "s.value"])
      .orderBy("e.start_time");
  type JoinedRead = ReturnType<typeof joinedRead>;

  const clauses: [string, (qb: JoinedRead) => JoinedRead, RegExp][] = [
    [
      "ARRAY JOIN",
      (qb) =>
        qb.$call(arrayJoin((eb) => ({ name: eb.ref("e.metadata_names") }))),
      /array join e\.metadata_names as name/,
    ],
    [
      "LIMIT BY",
      (qb) =>
        qb.$call(limitBy({ count: 1, columns: (eb) => [eb.ref("e.span_id")] })),
      /limit 1 by e\.span_id/,
    ],
    [
      "WITH FILL",
      (qb) =>
        qb.$call(
          withFill({
            from: toDate(day),
            to: toDate(day),
            step: interval(1, "day"),
          }),
        ),
      /order by e\.start_time with fill from toDate/,
    ],
  ];

  // Each position returns the SQL of its select, so the clause is pinned to
  // it: the root select has no subquery, and the FROM subquery is everything
  // between `from (` and `) as sub`.
  const positions: [
    string,
    (qb: JoinedRead) => ClickhouseCompilable,
    (sql: string) => string,
  ][] = [
    [
      "the root select",
      (qb) => qb,
      (sql) => {
        expect(sql).not.toContain("(select ");
        return sql;
      },
    ],
    [
      "a FROM subquery",
      (qb) => db.selectFrom(qb.as("sub")).select("sub.span_id"),
      (sql) => {
        const head = "select sub.span_id from (";
        const tail = ") as sub";
        expect(sql.startsWith(head)).toBe(true);
        expect(sql.endsWith(tail)).toBe(true);
        return sql.slice(head.length, -tail.length);
      },
    ],
  ];

  const cases = compilerPasses(projectId).flatMap((pass) =>
    clauses.flatMap(([clause, attach, emitted]) =>
      positions.map(
        ([position, place, selectSql]) =>
          [
            pass.constructor.name,
            clause,
            position,
            pass,
            attach,
            emitted,
            place,
            selectSql,
          ] as const,
      ),
    ),
  );

  it.each(cases)(
    "%s alone keeps %s in %s",
    (_name, _clause, _position, pass, attach, emitted, place, selectSql) => {
      const query = place(
        attach(
          joinedRead().$call(withoutDedup(["scores"], TEST_FIXTURE_REASON)),
        ),
      );
      const { sql } = renderPassOutput(applyPassOnly(query, pass));
      expect(selectSql(sql)).toMatch(emitted);
    },
  );

  it("marks FINAL only on the named tables of the select it is called on", () => {
    const query = db
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .innerJoin("scores as s", "s.trace_id", "t.id")
      .select("t.id")
      .where(
        "t.id",
        "in",
        db
          .selectFrom("scores as i")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .select("i.trace_id"),
      )
      .$call(dedup(["scores"], "final"));
    expect(
      renderPassOutput(applyPassOnly(query, new DedupLoweringPlugin())).sql,
    ).toBe(
      "select t.id from traces as t inner join scores as s final on s.trace_id = t.id where t.id in (select i.trace_id from scores as i)",
    );
  });

  it("declares a view as a WITH of its name over its body", () => {
    const view = defineView("v")<{ id: string }>(() =>
      db
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("trace_id as id"),
    );
    expect(
      renderPassOutput(fromView(view).select("id").toOperationNode()).sql,
    ).toBe("with v as (select trace_id as id from scores) select id from v");
  });
});
