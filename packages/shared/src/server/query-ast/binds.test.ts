import { TupleParam } from "@clickhouse/client";
import {
  BinaryOperationNode,
  ColumnNode,
  ExpressionWrapper,
  FunctionNode,
  OperatorNode,
  ValueNode,
  sql as sql_,
} from "kysely";
import { describe, expect, it } from "vitest";

import { compileClickhouseQuery } from "./compile";
import { getClickhouseKysely } from "./dialect";
import { QueryCompileError } from "./errors";
import {
  arrayExists,
  arrayJoin,
  countIf,
  literal,
  tupleIn,
  typedValue,
  dedup,
  withoutDedup,
} from "./extensions";
import { TypedParam } from "./nodes";
import { DATETIME_MAX_SECONDS } from "./schema";
import { TEST_FIXTURE_REASON } from "./__tests__/testFixtureReason";

const projectId = "proj-1";
const START = new Date("2026-01-01T00:00:00.000Z");

function compile(builder: Parameters<typeof compileClickhouseQuery>[0]) {
  return compileClickhouseQuery(builder, projectId);
}

describe("typedValue", () => {
  it("binds with its own type over the compared column's, sending the value as is", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("id")
        .where((eb) =>
          eb("value", ">", typedValue<number>("1.5", "Decimal64(12)")),
        ),
    );
    expect(sql).toMatch(/value > \{(p\d+):Decimal64\(12\)\}/);
    expect(Object.values(params)).toEqual(expect.arrayContaining(["1.5"]));
  });

  it("shares a placeholder only with an equal value of the same type", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("id")
        .where((eb) =>
          eb.and([
            eb("name", "=", typedValue<string>("a", "String")),
            eb("comment", "=", typedValue<string>("a", "String")),
            eb(
              "string_value",
              "=",
              typedValue<string>("a", "LowCardinality(String)"),
            ),
            eb("source", "=", "a"),
          ]),
        ),
    );
    // name, comment, string_value, source: the first two share one.
    const names = [...sql.matchAll(/\{(p\d+):[^}]+\}/g)]
      .map(([, name]) => name)
      .filter((name) => params[name] === "a");
    expect(names).toHaveLength(4);
    expect(names[0]).toBe(names[1]);
    expect(new Set(names.slice(1)).size).toBe(3);
  });

  it("binds different object values of one type as separate placeholders", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("id")
        .where((eb) =>
          eb.or([
            eb("metadata", "=", { k: "a" }),
            eb("metadata", "=", { k: "b" }),
          ]),
        ),
    );
    const bound = [...sql.matchAll(/\{(p\d+):Map\(String, String\)\}/g)].map(
      ([, name]) => params[name],
    );
    expect(bound).toEqual([{ k: "a" }, { k: "b" }]);
  });

  it("binds different JS Map values of one type as separate placeholders, also inside arrays", () => {
    const map = "Map(String, String)";
    const mapValue = (value: unknown, type: string) =>
      typedValue<Record<string, string>>(value, type);
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("id")
        .where((eb) =>
          eb.or([
            eb("metadata", "=", mapValue(new Map([["k", "a"]]), map)),
            eb("metadata", "=", mapValue(new Map([["k", "b"]]), map)),
            eb(
              "metadata",
              "in",
              mapValue([new Map([["k", "a"]])], `Array(${map})`),
            ),
            eb(
              "metadata",
              "in",
              mapValue([new Map([["k", "b"]])], `Array(${map})`),
            ),
          ]),
        ),
    );
    const names = [
      ...sql.matchAll(/\{(p\d+):(?:Array\()?Map\(String, String\)\)?\}/g),
    ].map(([, name]) => name);
    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(4);
  });

  it("rejects a type that could close the placeholder and splice SQL", () => {
    expect(() => typedValue<string>("a", "String} or 1=1 --")).toThrow(
      QueryCompileError,
    );
  });

  // `t.id in {p:Identifier}` bound to `scores` reads the table.
  it.each(["Identifier", "Array(Identifier)"])(
    "rejects the type %s, which binds a name",
    (type) => {
      expect(() => typedValue<string>("scores", type)).toThrow(
        QueryCompileError,
      );
    },
  );

  it("rejects a typed value inside an IN list, whose array bind would drop its type", () => {
    expect(() =>
      compile(
        getClickhouseKysely()
          .selectFrom("events")
          .select("span_id")
          .where((eb) =>
            eb("name", "in", [
              typedValue<string>("a", "LowCardinality(String)"),
            ]),
          ),
      ),
    ).toThrow(/typedValue\(\.\.\.\) inside an IN list/);
  });

  it("rejects a typed value inside a tuple bind, whose tuple type would drop it", () => {
    expect(() =>
      compile(
        getClickhouseKysely()
          .selectFrom("events as e")
          .select((eb) =>
            eb
              .val(new TupleParam([new TypedParam("a", "String"), 1]))
              .as("pair"),
          ),
      ),
    ).toThrow(/typedValue\(\.\.\.\) inside an IN list or tuple/);
  });

  it("rejects a typed value inside a Map bind, which would send the wrapper as the entry", () => {
    expect(() =>
      compile(
        getClickhouseKysely()
          .selectFrom("scores")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .select("id")
          .where(
            "metadata",
            "=",
            typedValue<Record<string, string>>(
              new Map([["k", typedValue<string>("a", "String")]]),
              "Map(String, String)",
            ),
          ),
      ),
    ).toThrow(/typedValue\(\.\.\.\) inside/);
  });
});

describe("typed params from the column registry", () => {
  // Enums bind their value name as a String; Nullable(Float32) binds the inner type.
  it.each([
    [
      "an enum compared to a name",
      getClickhouseKysely()
        .selectFrom("topic_facet_summaries as s")
        .$call(withoutDedup(["topic_facet_summaries"], TEST_FIXTURE_REASON))
        .select("s.trace_id")
        .where("s.processing_state", "=", "complete"),
      /s\.processing_state = \{p\d+:String\}/,
    ],
    [
      "an enum IN a list of names",
      getClickhouseKysely()
        .selectFrom("topic_assignments as a")
        .$call(withoutDedup(["topic_assignments"], TEST_FIXTURE_REASON))
        .select("a.trace_id")
        .where("a.origin", "in", ["initial", "online"]),
      /a\.origin in \(\{p\d+:Array\(String\)\}\)/,
    ],
    [
      "an enum on the by-trace assignments copy",
      getClickhouseKysely()
        .selectFrom("topic_assignments_by_trace as a")
        .$call(
          withoutDedup(["topic_assignments_by_trace"], TEST_FIXTURE_REASON),
        )
        .select("a.topic_id")
        .where("a.origin", "=", "online"),
      /a\.project_id = \{p\d+:String\}.*a\.origin = \{p\d+:String\}/,
    ],
    [
      "a Nullable(Float32) compared to a number",
      getClickhouseKysely()
        .selectFrom("topic_assignments as a")
        .$call(withoutDedup(["topic_assignments"], TEST_FIXTURE_REASON))
        .select("a.trace_id")
        .where("a.distance", "<", 0.5),
      /a\.distance < \{p\d+:Float32\}/,
    ],
    [
      "a UInt64 compared to a number",
      getClickhouseKysely()
        .selectFrom("topic_assignments as a")
        .$call(withoutDedup(["topic_assignments"], TEST_FIXTURE_REASON))
        .select("a.trace_id")
        .where("a.unit_hash", "<", 10),
      /a\.unit_hash < \{p\d+:UInt64\}/,
    ],
  ])("binds %s with the registry type", (_, builder, expected) => {
    expect(compile(builder).sql).toMatch(expected);
  });

  it("binds an integer compared to a Float column as Float64, not Int64", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("id")
        .where("value", ">", 1),
    );
    expect(sql).toMatch(/value > \{p\d+:Float64\}/);
    expect(sql).not.toMatch(/\{p\d+:Int64\}/);
    expect(Object.values(params)).toContain(1);
  });

  it("binds an IN list against a Float column as Array(Float64)", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("id")
        .where("value", "in", [1, 2]),
    );
    expect(sql).toMatch(/value in \(\{p\d+:Array\(Float64\)\}\)/);
  });

  it("binds a numeric IN list against a function result as Array(Float64) when any value is a decimal", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("span_id")
        .where((eb) => eb(eb.fn("length", ["name"]), "in", [4, 4.5])),
    );
    expect(sql).toMatch(/length\(name\) in \(\{p\d+:Array\(Float64\)\}\)/);
    expect(Object.values(params)).toContainEqual([4, 4.5]);
  });

  it("binds a number compared to total_cost as Decimal(18, 12)", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("span_id")
        .where("total_cost", ">", 1),
    );
    expect(sql).toMatch(/total_cost > \{p\d+:Decimal\(18, 12\)\}/);
  });

  it("wraps an IN list against an Array column as Array(Array(...))", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("span_id")
        .where("metadata_names", "in", [["a"], ["b"]]),
    );
    expect(sql).toMatch(
      /metadata_names in \(\{p\d+:Array\(Array\(String\)\)\}\)/,
    );
    expect(sql).not.toMatch(/metadata_names in \(\{p\d+:Array\(String\)\}\)/);
  });

  it("inlines an IN list of literals", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("span_id")
        .where("name", "in", [literal("a"), literal("it's")]),
    );
    expect(sql).toMatch(/name in \('a', 'it''s'\)/);
    expect(Object.values(params)).not.toContain("a");
  });

  it("binds an IN list of value expressions as one array", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("span_id")
        .where((eb) => eb("name", "in", [eb.val("a"), eb.val("b")])),
    );
    expect(sql).toMatch(/name in \(\{p\d+:Array\(String\)\}\)/);
  });

  it("rejects an IN list mixing literals and bound values", () => {
    expect(() =>
      compile(
        getClickhouseKysely()
          .selectFrom("events")
          .select("span_id")
          .where((eb) => eb("name", "in", [literal("a"), eb.val("b")])),
      ),
    ).toThrow(QueryCompileError);
  });

  it("keeps the column's DateTime precision through toStartOfMinute / toDate", () => {
    const { sql: minuteSql } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("span_id")
        .where((eb) =>
          eb(
            eb.fn("toStartOfMinute", ["start_time"]),
            "=",
            eb.fn("toStartOfMinute", [eb.val(START)]),
          ),
        ),
    );
    expect(minuteSql).toMatch(
      /toStartOfMinute\(start_time\) = toStartOfMinute\(\{p\d+:DateTime64\(6\)\}\)/,
    );

    const { sql: dateSql } = compile(
      getClickhouseKysely()
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select("id")
        .where((eb) =>
          eb(
            eb.fn("toDate", [eb.ref("t.timestamp")]),
            "=",
            eb.fn("toDate", [eb.val(START)]),
          ),
        ),
    );
    expect(dateSql).toMatch(
      /toDate\(t\.timestamp\) = toDate\(\{p\d+:DateTime64\(3\)\}\)/,
    );
  });

  // Rows are written as UTC wall-clock strings that ClickHouse parses in the
  // server timezone; Date binds must take the same form to match them.
  it("binds a Date as the UTC wall-clock string ingestion writes", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("span_id")
        .where("start_time", ">=", new Date(-1000))
        .where("start_time", "<=", START),
    );
    expect(sql).toMatch(/start_time >= \{p\d+:DateTime64\(6\)\}/);
    expect(Object.values(params)).toEqual(
      expect.arrayContaining([
        "1969-12-31 23:59:59.000",
        "2026-01-01 00:00:00.000",
      ]),
    );
  });

  // A `DateTime` bind holds whole seconds from 1970 to 2106: ClickHouse
  // rejects milliseconds (Code 457), and the range is the type's.
  it("binds a Date against a DateTime column in whole seconds, and throws on any other", () => {
    const query = getClickhouseKysely()
      .selectFrom("billable_events")
      .select("event_id");
    const at = (date: Date) => compile(query.where("ingested_at", ">=", date));
    const among = (date: Date) =>
      compile(query.where("ingested_at", "in", [new Date(0), date]));
    const max = new Date(DATETIME_MAX_SECONDS * 1000);
    const { sql, params } = at(max);
    expect(sql).toMatch(/ingested_at >= \{p\d+:DateTime\('UTC'\)\}/);
    expect(Object.values(params)).toContain("2106-02-07 06:28:15");
    const list = among(max);
    expect(list.sql).toMatch(
      /ingested_at in \(\{p\d+:Array\(DateTime\('UTC'\)\)\}\)/,
    );
    expect(Object.values(list.params)).toContainEqual([
      "1970-01-01 00:00:00",
      "2106-02-07 06:28:15",
    ]);
    for (const ms of [1500, -1000, (DATETIME_MAX_SECONDS + 1) * 1000]) {
      expect(() => at(new Date(ms))).toThrow(QueryCompileError);
      expect(() => among(new Date(ms))).toThrow(QueryCompileError);
    }
  });

  it("binds a shared column name with the type of the table it is read from", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .where("e.start_time", ">=", START)
        .where("e.trace_id", "in", (qb) =>
          qb
            .selectFrom("observations")
            .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
            .select("trace_id")
            .where("start_time", ">=", START),
        ),
    );
    expect(sql).toMatch(/e\.start_time >= \{p\d+:DateTime64\(6\)\}/);
    expect(sql).toMatch(
      /where observations\.project_id = .* and start_time >= \{p\d+:DateTime64\(3\)\}/,
    );
  });

  it("resolves the bind type through a FINAL table", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores as s")
        .select("s.id")
        .where("s.event_ts", ">=", START)
        .$call(dedup(["scores"], "final")),
    );
    expect(sql).toMatch(/s\.event_ts >= \{p\d+:DateTime64\(3\)\}/);
  });

  it("resolves a qualifier declared in an enclosing select", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom("observations as o")
              .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
              .select("o.trace_id")
              .where("e.start_time", ">=", START),
          ),
        ),
    );
    expect(sql).toMatch(/e\.start_time >= \{p\d+:DateTime64\(6\)\}/);
  });

  // A CTE or subquery column keeps the type of the column it selects.
  it.each([
    [
      "an aliased CTE column read through a table alias",
      () =>
        getClickhouseKysely()
          .with("recent", (db) =>
            db.selectFrom("events as e").select("e.start_time as ts"),
          )
          .selectFrom("recent as r")
          .select("r.ts")
          .where("r.ts", ">=", START),
    ],
    [
      "a CTE reading an earlier CTE",
      () =>
        getClickhouseKysely()
          .with("first", (db) => db.selectFrom("events").select("start_time"))
          .with("second", (db) => db.selectFrom("first").selectAll())
          .selectFrom("second")
          .select("start_time")
          .where("start_time", ">=", START),
    ],
    [
      "an aliased subquery in FROM",
      () =>
        getClickhouseKysely()
          .selectFrom((db) =>
            db.selectFrom("events").select("start_time").as("sub"),
          )
          .select("sub.start_time")
          .where("sub.start_time", ">=", START),
    ],
    [
      "a type-preserving aggregate in a CTE",
      () =>
        getClickhouseKysely()
          .with("bounds", (db) =>
            db
              .selectFrom("events")
              .select((eb) => eb.fn.max("start_time").as("start_time")),
          )
          .selectFrom("bounds")
          .select("start_time")
          .where("start_time", ">=", START),
    ],
    [
      "max written as a plain function",
      () =>
        getClickhouseKysely()
          .with("bounds", (db) =>
            db
              .selectFrom("events")
              .select((eb) =>
                eb.fn<Date>("max", ["start_time"]).as("start_time"),
              ),
          )
          .selectFrom("bounds")
          .select("start_time")
          .where("start_time", ">=", START),
    ],
    [
      "argMax",
      () =>
        getClickhouseKysely()
          .with("latest", (db) =>
            db
              .selectFrom("events")
              .select((eb) =>
                eb
                  .fn<Date>("argMax", ["start_time", "event_ts"])
                  .as("start_time"),
              ),
          )
          .selectFrom("latest")
          .select("start_time")
          .where("start_time", ">=", START),
    ],
    [
      "anyLast",
      () =>
        getClickhouseKysely()
          .with("latest", (db) =>
            db
              .selectFrom("events")
              .select((eb) => eb.fn<Date>("anyLast", ["start_time"]).as("ts")),
          )
          .selectFrom("latest")
          .select("ts")
          .where("ts", ">=", START),
    ],
    [
      "a qualified * in a CTE",
      () =>
        getClickhouseKysely()
          .with("rows", (db) =>
            db.selectFrom("events_truncated as e").selectAll("e"),
          )
          .selectFrom("rows")
          .select("start_time")
          .where("start_time", ">=", START),
    ],
  ])("propagates the source column type through %s", (_, build) => {
    const { sql } = compile(build());
    expect(sql).toMatch(/(start_time|ts) >= \{p\d+:DateTime64\(6\)\}/);
  });

  // `events_core.start_time` is DateTime64(6); a Date bound against a column
  // the compiler can't type binds as DateTime64(3). Which one a bind gets
  // shows which relation a name resolved to.
  describe("CTE name resolution", () => {
    const db = getClickhouseKysely();
    const withX = db.with("x", (qb) =>
      qb.selectFrom("events").select("start_time"),
    );

    it("types a subquery's read of an enclosing CTE from its body", () => {
      const { sql } = compile(
        withX
          .selectFrom((qb) =>
            qb
              .selectFrom("x")
              .select("start_time")
              .where("start_time", ">=", START)
              .as("sub"),
          )
          .select("sub.start_time"),
      );
      expect(sql).toMatch(/start_time >= \{p\d+:DateTime64\(6\)\}\) as sub$/);
    });

    it("does not let a CTE body see the declaring select's FROM aliases", () => {
      // Inside the body, `o` names nothing, so binding against `o.start_time`
      // is rejected instead of taking the outer `events_core as o` type.
      expect(() =>
        compile(
          db
            .with("y", (qb) =>
              qb
                .selectFrom("events")
                .select("span_id")
                .where(db.dynamic.ref("o.start_time"), ">=", START),
            )
            .selectFrom("events as o")
            .select("o.span_id"),
        ),
      ).toThrow(/Qualifier "o" names no relation/);
    });
  });

  it("propagates the source column type through a JOIN to an aliased subquery", () => {
    const db = getClickhouseKysely();
    const sub = db
      .selectFrom("events")
      .select(["trace_id", "start_time"])
      .as("sub");
    const { sql } = compile(
      db
        .selectFrom("observations as o")
        .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
        .innerJoin(sub, "sub.trace_id", "o.trace_id")
        .select("o.trace_id")
        .where("sub.start_time", ">=", START),
    );
    expect(sql).toMatch(/sub\.start_time >= \{p\d+:DateTime64\(6\)\}/);
  });

  // ClickHouse resolves `start_time` to the alias, not to either joined column.
  it("binds a select alias with the type of the column it names", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
        .innerJoin("observations as o", "o.trace_id", "e.trace_id")
        .select((eb) => eb.fn.max("e.start_time").as("start_time"))
        .groupBy("e.trace_id")
        .having("start_time", ">", START),
    );
    expect(sql).toMatch(/start_time > \{p\d+:DateTime64\(6\)\}/);
  });

  it("binds a computed select alias by value, not as the column it shadows", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select((eb) => eb.fn.countAll().as("value"))
        .groupBy("trace_id")
        .having("value", ">", 1),
    );
    expect(sql).toMatch(/value > \{p\d+:Int64\}/);
  });

  // ClickHouse resolves `v2` through `value` to `count()`, a UInt64.
  // Inside its own expression, `total_cost` is the column, not the alias.
  it("types a comparison inside an aggregate aliased to the column's name", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select((eb) => countIf(eb("total_cost", ">", 1)).as("total_cost"))
        .groupBy("trace_id"),
    );
    expect(sql).toMatch(/total_cost > \{p\d+:Decimal\(18, 12\)\}/);
  });

  it("binds an alias of a computed alias by value", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select((eb) => [
          eb.fn.countAll().as("value"),
          sql_.ref("value").as("v2"),
        ])
        .groupBy("trace_id")
        .having(sql_.ref("v2"), ">", 1),
    );
    expect(sql).toMatch(/v2 > \{p\d+:Int64\}/);
  });

  // ClickHouse resolves `start_time` to the ARRAY JOIN element, a String.
  it("binds an ARRAY JOIN alias by value, not as the column it shadows", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .$call(arrayJoin((eb) => ({ start_time: eb.ref("e.metadata_names") })))
        .where(sql_.ref("start_time"), "=", "x"),
    );
    expect(sql).toMatch(/start_time = \{p\d+:String\}/);
  });

  // `kv.1` reads a tuple element of the ARRAY JOIN alias, not a relation.
  it("binds a tuple element of an ARRAY JOIN alias by value", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .$call(arrayJoin((eb) => ({ kv: eb.ref("e.metadata_names") })))
        .where(sql_.ref("kv.1"), "=", "a"),
    );
    expect(sql).toMatch(/kv\.1 = \{p\d+:String\}/);
  });

  // `x.1` reads a tuple element of the lambda parameter, not a relation.
  it("binds a tuple element of a lambda parameter by value", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .where((eb) =>
          arrayExists(
            () => eb(sql_.ref("x.1"), "=", "a"),
            [
              eb.fn<[string, string][]>("arrayZip", [
                "e.metadata_names",
                "e.metadata_values",
              ]),
            ],
          ),
        ),
    );
    expect(sql).toMatch(/arrayExists\(x -> x\.1 = \{p\d+:String\}/);
  });

  // The outer comparison types its own operand only; `'a'` is not a Decimal.
  it("binds a lambda body value by value under a typed comparison", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .where((eb) =>
          eb(
            "e.total_cost",
            ">",
            eb.fn<number>("if", [
              arrayExists(
                () => eb(sql_.ref("x.1"), "=", "a"),
                [
                  eb.fn<[string, string][]>("arrayZip", [
                    "e.metadata_names",
                    "e.metadata_values",
                  ]),
                ],
              ),
              eb.lit(1),
              eb.lit(0),
            ]),
          ),
        ),
    );
    expect(sql).toMatch(/x -> x\.1 = \{p\d+:String\}/);
  });

  // ClickHouse resolves `start_time` to the lambda parameter, a String here.
  it("binds a lambda parameter by value, not as the column it shadows", () => {
    const param = ColumnNode.create("start_time");
    const lambda = BinaryOperationNode.create(
      param,
      OperatorNode.create("->"),
      BinaryOperationNode.create(
        param,
        OperatorNode.create("="),
        ValueNode.create("a"),
      ),
    );
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .where((eb) =>
          eb(
            new ExpressionWrapper(
              FunctionNode.create("arrayExists", [
                lambda,
                eb.ref("e.metadata_names").toOperationNode(),
              ]),
            ),
            "=",
            eb.lit(1),
          ),
        ),
    );
    expect(sql).toMatch(/start_time -> start_time = \{p\d+:String\}/);
  });

  // The subquery's own FROM resolves `value` before the enclosing lambda's parameter.
  it("types a subquery column named like an enclosing lambda parameter from its relation", () => {
    const db = getClickhouseKysely();
    const param = ColumnNode.create("value");
    const subquery = db
      .selectFrom("scores")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .select("value")
      .where("value", ">", 1)
      .toOperationNode();
    const lambda = BinaryOperationNode.create(
      param,
      OperatorNode.create("->"),
      BinaryOperationNode.create(param, OperatorNode.create("in"), subquery),
    );
    const { sql } = compile(
      db
        .selectFrom("events as e")
        .select("e.span_id")
        .where((eb) =>
          eb(
            new ExpressionWrapper(
              FunctionNode.create("arrayExists", [
                lambda,
                eb.ref("e.metadata_names").toOperationNode(),
              ]),
            ),
            "=",
            eb.lit(1),
          ),
        ),
    );
    expect(sql).toMatch(/value > \{p\d+:Float64\}/);
  });

  it("types a CTE read in a subquery inside a lambda from the CTE body", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .with("c", (qc) => qc.selectFrom("events").select("start_time"))
        .selectFrom("events as e")
        .select("e.span_id")
        .where((eb) =>
          arrayExists(
            () =>
              eb(
                sql_.ref("x"),
                "in",
                eb
                  .selectFrom("c")
                  .select("c.start_time")
                  .where("c.start_time", ">=", START),
              ),
            [eb.ref("e.metadata_names")],
          ),
        ),
    );
    expect(sql).toMatch(/c\.start_time >= \{p\d+:DateTime64\(6\)\}/);
  });

  // ClickHouse expands `st` to `start_time` inside the lambda, where it names the parameter.
  it("binds an alias read inside a lambda by value when its column is the lambda's parameter", () => {
    const param = ColumnNode.create("start_time");
    const lambda = BinaryOperationNode.create(
      param,
      OperatorNode.create("->"),
      BinaryOperationNode.create(
        ColumnNode.create("st"),
        OperatorNode.create("="),
        ValueNode.create("a"),
      ),
    );
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("start_time as st")
        .where((eb) =>
          eb(
            new ExpressionWrapper(
              FunctionNode.create("arrayExists", [
                lambda,
                eb.ref("e.metadata_names").toOperationNode(),
              ]),
            ),
            "=",
            eb.lit(1),
          ),
        ),
    );
    expect(sql).toMatch(/start_time -> st = \{p\d+:String\}/);
  });

  // Only the innermost select types an unqualified name; an outer relation's column binds by value.
  it("binds an unqualified name a subquery reads from an enclosing select by value", () => {
    const db = getClickhouseKysely();
    const { sql } = compile(
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select("t.id")
        .where("t.id", "in", (eb) =>
          eb
            .selectFrom("scores")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("trace_id")
            .where((inner) =>
              inner(
                new ExpressionWrapper(ColumnNode.create("bookmarked")),
                "=",
                1,
              ),
            ),
        ),
    );
    expect(sql).toMatch(/bookmarked = \{p\d+:Int64\}/);
  });

  // ClickHouse has no lateral join: a FROM subquery sees neither the select
  // that holds it nor that select's other relations. A later set-operation
  // branch sees the first branch's WITH, but not its relations.
  it.each([
    [
      "a FROM subquery reading its own alias",
      () =>
        getClickhouseKysely()
          .selectFrom((qb) =>
            qb
              .selectFrom("traces as t")
              .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
              .select(sql_.ref<string>("s.id").as("id"))
              .as("s"),
          )
          .select("s.id")
          .where("s.id", "=", "x"),
    ],
    [
      "a JOIN subquery reading an earlier FROM item",
      () =>
        getClickhouseKysely()
          .selectFrom("traces as t")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .innerJoin(
            getClickhouseKysely()
              .selectFrom("scores")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select(sql_.ref<string>("t.id").as("id"))
              .as("s"),
            "s.id",
            "t.id",
          )
          .select("t.id"),
    ],
    [
      "a later set-operation branch reading a first-branch relation",
      () =>
        getClickhouseKysely()
          .selectFrom("traces as t")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select("t.id")
          .unionAll(
            getClickhouseKysely()
              .selectFrom("scores as s")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select(sql_.ref<string>("t.id").as("id")),
          ),
    ],
  ])("rejects %s", (_, build) => {
    expect(() => compile(build())).toThrow(QueryCompileError);
  });

  it("lets a later set-operation branch read a CTE the first branch declares", () => {
    const db = getClickhouseKysely();
    const { sql } = compile(
      db
        .with("c", (qc) =>
          qc
            .selectFrom("traces")
            .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
            .select("id"),
        )
        .selectFrom("c")
        .select("c.id")
        .unionAll((eb) => eb.selectFrom("c").select("c.id")),
    );
    expect(sql).toMatch(/union all/i);
  });

  // A set operation's output column takes its first branch's type.
  it("types a set-operation output from its first branch", () => {
    const db = getClickhouseKysely();
    const { sql } = compile(
      db
        .with("c", (qc) =>
          qc
            .selectFrom("events")
            .select("start_time as k")
            .unionAll(
              qc
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("timestamp as k"),
            ),
        )
        .selectFrom("c")
        .select("c.k")
        .where("c.k", ">=", START),
    );
    expect(sql).toMatch(/c\.k >= \{p\d+:DateTime64\(6\)\}/);
  });

  describe("columns the compiler can't resolve to a relation", () => {
    const db = getClickhouseKysely();

    it("binds by value when no relation in scope has the column", () => {
      const { sql } = compile(
        db
          .selectFrom("traces")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select("id")
          .where(db.dynamic.ref("total_cost"), ">", 1),
      );
      expect(sql).toMatch(/total_cost > \{p\d+:Int64\}/);
    });

    it("binds by value a column named like an Object prototype key", () => {
      // `scores` has no `constructor` column; the lookup must not find
      // `Object.prototype.constructor` instead.
      const { sql } = compile(
        db
          .selectFrom("scores as s")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .select("s.id")
          .where(db.dynamic.ref("s.constructor"), ">", 1),
      );
      expect(sql).toMatch(/s\.constructor > \{p\d+:Int64\}/);
    });

    it("binds by value a CTE column named like an Object prototype key", () => {
      // The CTE's output columns are typed from its body, which has no
      // `constructor` column either.
      const { sql } = compile(
        db
          .with("c", (qb) =>
            qb
              .selectFrom("traces")
              .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
              .select("id"),
          )
          .selectFrom("c")
          .select("c.id")
          .where(db.dynamic.ref("c.constructor"), ">", 1),
      );
      expect(sql).toMatch(/c\.constructor > \{p\d+:Int64\}/);
    });

    it("binds by value a column named like an Object prototype key through a CTE *", () => {
      // The `*` expands to the columns of `traces`, which has no `constructor`.
      const { sql } = compile(
        db
          .with("c", (qb) =>
            qb
              .selectFrom("traces")
              .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
              .selectAll(),
          )
          .selectFrom("c")
          .select("c.id")
          .where(db.dynamic.ref("c.constructor"), ">", 1),
      );
      expect(sql).toMatch(/c\.constructor > \{p\d+:Int64\}/);
    });

    it("binds a computed CTE column by value", () => {
      const { sql } = compile(
        db
          .with("t", (qb) =>
            qb
              .selectFrom("events_truncated")
              .select(literal(0).as("is_deleted")),
          )
          .selectFrom("t")
          .select("is_deleted")
          .where("is_deleted", "=", 0),
      );
      expect(sql).toMatch(/is_deleted = \{p\d+:Int64\}/);
    });

    // `t` outputs only span_id, so is_deleted is not typed by its name.
    it("binds by value a column the CTE does not output", () => {
      const { sql } = compile(
        db
          .with("t", (qb) => qb.selectFrom("events").select("span_id"))
          .selectFrom("t")
          .select("span_id")
          .where(db.dynamic.ref("is_deleted"), "=", 0),
      );
      expect(sql).toMatch(/is_deleted = \{p\d+:Int64\}/);
    });

    // `t` names a relation of the outer select only, so the subquery's `t.*`
    // expands none of its own relations, and its columns are unknown.
    it.each([
      [
        "qualified",
        "sub.name",
        /Cannot type the value compared to sub\.name: It selects t\.\* but no relation/,
      ],
      [
        "unqualified",
        "name",
        /Cannot type the value compared to name: it may come from a relation whose columns are unknown/,
      ],
    ])(
      "rejects a value bound against a %s column of a subquery whose t.* names no relation",
      (_, column, error) => {
        const sub = db
          .selectFrom("scores")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .selectAll("t" as "scores")
          .as("sub");
        expect(() =>
          compile(
            db
              .selectFrom("traces as t")
              .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
              .select("t.id")
              .where("t.id", "in", (eb) =>
                eb
                  .selectFrom(sub)
                  .select("sub.id")
                  .where(db.dynamic.ref(column), "=", "x"),
              ),
          ),
        ).toThrow(error);
      },
    );

    // `metadata` is a column of `scores`, so `metadata.a` compiles as its
    // subcolumn, whose type the registry does not record.
    it.each([
      [
        "a subcolumn",
        () =>
          db
            .selectFrom("scores")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("id")
            .where(db.dynamic.ref("metadata.a"), "=", "v"),
      ],
      [
        // `sql.ref` names a column like a plain reference does.
        "a sql.ref subcolumn",
        () =>
          db
            .selectFrom("scores")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("id")
            .where(sql_.ref("metadata.a"), "=", "v"),
      ],
      [
        // Each tuple position takes its column's type.
        "a TupleParam whose tuple has a subcolumn",
        () =>
          db
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("s.id")
            .where((eb) =>
              tupleIn(eb.refTuple(db.dynamic.ref("metadata.a"), "s.id"), [
                new TupleParam(["v", "i"]),
              ]),
            ),
      ],
      [
        // Each value binds with the type of the column at its position.
        "a tuple of values against a tuple with a subcolumn",
        () =>
          db
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("s.id")
            .where((eb) =>
              eb(eb.refTuple(db.dynamic.ref("metadata.a"), "s.id"), "in", [
                eb.tuple("v", "i"),
              ]),
            ),
      ],
      [
        // An empty list has no value to infer from, so `metadata.a` decides its type.
        "an empty TupleParam list whose tuple has a subcolumn",
        () =>
          db
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("s.id")
            .where((eb) =>
              tupleIn(eb.refTuple(db.dynamic.ref("metadata.a"), "s.id"), []),
            ),
      ],
      [
        // An IN list binds an array of the column's type.
        "an IN list against a subcolumn",
        () =>
          db
            .selectFrom("scores")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("id")
            .where(db.dynamic.ref("metadata.a"), "in", ["v", "w"]),
      ],
    ])("rejects a value bound against %s", (_, build) => {
      expect(() => compile(build())).toThrow(QueryCompileError);
      expect(() => compile(build())).toThrow(
        /Cannot type the value compared to metadata\.a: "metadata" names no relation in scope/,
      );
    });
  });

  it("does not propagate the source type through a type-changing aggregate", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .with("totals", (db) =>
          db
            .selectFrom("events")
            .select((eb) => eb.fn.count("prompt_version").as("prompt_version")),
        )
        .selectFrom("totals")
        .select("prompt_version")
        .where("prompt_version", ">=", 1),
    );
    expect(sql).toMatch(/prompt_version >= \{p\d+:Int64\}/);
  });

  it("does not type extra date-wrapper arguments as the column", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("span_id")
        .where((eb) =>
          eb(
            eb.fn("toStartOfDay", ["start_time", eb.val("UTC")]),
            ">=",
            "2026-01-01 00:00:00.000",
          ),
        ),
    );
    expect(sql).toMatch(/toStartOfDay\(start_time, \{p\d+:String\}\)/);
  });

  it("does not type a subquery LIMIT from an outer column comparison", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select("trace_id")
        .where(
          "trace_id",
          "in",
          getClickhouseKysely()
            .selectFrom("traces")
            .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
            .select("id")
            .limit(3),
        ),
    );
    expect(sql).toMatch(/limit \{p\d+:Int64\}/);
    expect(sql).not.toMatch(/limit \{p\d+:String\}/);
  });

  it("binds a TupleParam list as Array(Tuple(...)) for a tuple IN", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("events as e")
        .select("e.span_id")
        .where((eb) =>
          tupleIn(eb.refTuple("e.trace_id", "e.span_id"), [
            new TupleParam(["t1", "s1"]),
          ]),
        ),
    );
    expect(sql).toMatch(
      /\(e\.trace_id, e\.span_id\) in \{p\d+:Array\(Tuple\(String, String\)\)\}/,
    );
    expect(Object.values(params)).toContainEqual([
      new TupleParam(["t1", "s1"]),
    ]);
  });

  it("binds a TupleParam list with the type of each tuple column", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("s.id")
        .where((eb) =>
          tupleIn(eb.refTuple("s.trace_id", "s.value"), [
            new TupleParam(["t1", 1]),
          ]),
        ),
    );
    expect(sql).toMatch(
      /\(s\.trace_id, s\.value\) in \{p\d+:Array\(Tuple\(String, Float64\)\)\}/,
    );
  });

  it("binds an empty TupleParam list with the tuple's column types", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("s.id")
        .where((eb) => tupleIn(eb.refTuple("s.trace_id", "s.value"), [])),
    );
    expect(sql).toMatch(
      /\(s\.trace_id, s\.value\) in \{p\d+:Array\(Tuple\(String, Float64\)\)\}/,
    );
  });

  it("binds each value of a tuple with the type of the column at its position", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("s.id")
        .where((eb) =>
          eb(eb.refTuple("s.trace_id", "s.value"), "in", [eb.tuple("t1", 1)]),
        ),
    );
    expect(sql).toMatch(
      /\(s\.trace_id, s\.value\) in \(\(\{p\d+:String\}, \{p\d+:Float64\}\)\)/,
    );
  });

  it("keeps the column types of a CTE that selects a referenced star", () => {
    const db = getClickhouseKysely();
    const { sql } = compile(
      db
        .with("t", (qb) =>
          qb.selectFrom("events_truncated as e").selectAll("e"),
        )
        .selectFrom("t as t")
        .select(db.dynamic.ref("t.span_id"))
        .where(db.dynamic.ref("t.start_time"), ">=", START),
    );
    expect(sql).toMatch(/t\.start_time >= \{p\d+:DateTime64\(6\)\}/);
  });

  // ClickHouse keeps `e.start_time` as `start_time` and renames `o.start_time`.
  it("types a CTE * over a join from the leftmost relation with the column", () => {
    const db = getClickhouseKysely();
    const { sql } = compile(
      db
        .with("t", (qb) =>
          qb
            .selectFrom("events_truncated as e")
            .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
            .innerJoin("observations as o", "o.trace_id", "e.trace_id")
            .selectAll(),
        )
        .selectFrom("t as t")
        .select("t.span_id")
        .where("t.start_time", ">=", START),
    );
    expect(sql).toMatch(/t\.start_time >= \{p\d+:DateTime64\(6\)\}/);
  });

  it("binds a sql.ref column with its registry type", () => {
    const { sql } = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("id")
        .where(sql_.ref("value"), ">", 1),
    );
    expect(sql).toMatch(/value > \{p\d+:Float64\}/);
  });

  it("binds distinct bare TupleParams as separate Tuple(...) placeholders", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("events")
        .select((eb) => [
          eb.val(new TupleParam(["a", 1])).as("first"),
          eb.val(new TupleParam(["b", 2])).as("second"),
        ]),
    );
    const placeholders = sql.match(/\{p\d+:Tuple\(String, Int64\)\}/g);
    expect(new Set(placeholders)).toHaveProperty("size", 2);
    expect(Object.values(params)).toEqual(
      expect.arrayContaining([
        new TupleParam(["a", 1]),
        new TupleParam(["b", 2]),
      ]),
    );
  });

  it("interns the same typed value to one placeholder across UNION branches", () => {
    const { sql, params } = compile(
      getClickhouseKysely()
        .selectFrom("traces")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select("environment")
        .where("id", "=", "same")
        .unionAll(
          getClickhouseKysely()
            .selectFrom("observations")
            .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
            .select("environment")
            .where("trace_id", "=", "same"),
        ),
    );
    expect(
      Object.entries(params).filter(([, value]) => value === "same"),
    ).toHaveLength(1);
    const sameName = Object.entries(params).find(
      ([, value]) => value === "same",
    )?.[0];
    expect(sameName).toBeDefined();
    const occurrences = sql.split(`{${sameName}:String}`).length - 1;
    expect(occurrences).toBe(2);
  });
});
