// Pins the relation rename pass: a select-list alias named like a relation
// renames that relation, in every node kind that carries a relation name,
// and leaves every other collision for the shadowing check.

import {
  ReferenceNode,
  createQueryId,
  expressionBuilder,
  sql,
  type OperationNode,
} from "kysely";
import { describe, expect, it } from "vitest";

import {
  clickhouseLocalAvailable,
  executeClickhouseLocal,
  substituteNamedParams,
} from "../repositories/__tests__/goldenHarness";
import {
  observationScoresAggregate,
  traceScoresAggregate,
} from "../repositories/events-score-aggregates";
import { compileClickhouseQuery, type ClickhouseCompilable } from "./compile";
import { getClickhouseKysely } from "./dialect";
import { QueryCompileError, UnscopedRelationError } from "./errors";
import {
  arrayFilter,
  arrayJoin,
  arrayMap,
  interval,
  limitBy,
  metadataTokenPrefilter,
  metadataValue,
  toDate,
  toJSONString,
  useFinal,
  withFill,
} from "./extensions";
import { ArrayIndexNode, MetadataPrefilterNode, walkNodes } from "./nodes";
import { RelationRenamePlugin } from "./relationRename";
import { applyPassOnly, renderPassOutput } from "./__tests__/passHarness";
import type { ClickHouseDatabase } from "./schema";

const projectId = "proj-1";
const db = getClickhouseKysely();

/** SQL of `query` after the rename pass alone. */
const renamed = (query: ClickhouseCompilable) =>
  renderPassOutput(applyPassOnly(query, new RelationRenamePlugin())).sql;

/** SQL of `query` with no pass. */
const unchanged = (query: ClickhouseCompilable) =>
  renderPassOutput(query.toOperationNode()).sql;

// Columns of `events as t`, for builder plugins that take expressions
// without the query's expression builder.
const eventsT = expressionBuilder<{ t: ClickHouseDatabase["events"] }, "t">();

describe("relation rename pass alone: node kinds", () => {
  it.each<[string, () => ClickhouseCompilable]>([
    [
      "a column qualifier and an sql.ref",
      () =>
        db
          .selectFrom("events as t")
          .select(["t.name as t", sql.ref<string>("t.span_id").as("i")]),
    ],
    [
      "a FROM alias under FINAL",
      () =>
        db
          .selectFrom("scores as s")
          .select("s.name as s")
          .$call(useFinal(["scores"])),
    ],
    [
      "a CTE name, an unaliased CTE read and an aliased one",
      () =>
        db
          .with("x", (qb) =>
            qb
              .selectFrom("scores as s")
              .select(["s.trace_id as trace_id", "s.value as value"]),
          )
          .selectFrom("x")
          .innerJoin("x as y", "y.trace_id", "x.trace_id")
          .select(["x.value as x", "y.value as v"]),
    ],
    [
      "an unaliased registry table, aliased",
      () => db.selectFrom("traces").select("traces.id as traces"),
    ],
    [
      "ARRAY JOIN, ORDER BY, WITH FILL and LIMIT BY",
      () =>
        db
          .selectFrom("events as t")
          .select(["t.name as t"])
          .$call(arrayJoin((eb) => ({ tag: eb.ref("t.tags") })))
          .orderBy("t.start_time")
          .$call(
            withFill({
              from: toDate(eventsT.ref("t.start_time")),
              to: toDate(eventsT.ref("t.start_time")),
              step: interval(1, "day"),
            }),
          )
          .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("t.span_id")] })),
    ],
    [
      "an IN subquery, a scalar subquery and a lambda body",
      () =>
        db
          .selectFrom("events as t")
          .select((eb) => [
            eb.ref("t.name").as("t"),
            db
              .selectFrom("scores as o")
              .select("o.name as name")
              .where("o.trace_id", "=", eb.ref("t.span_id"))
              .limit(1)
              .as("first"),
            arrayFilter(
              (x) => eb(x, "=", eb.ref("t.name")),
              [eb.ref("t.tags")],
            ).as("same"),
          ])
          .where((eb) =>
            eb(
              "t.span_id",
              "in",
              db
                .selectFrom("scores as s")
                .select("s.trace_id as trace_id")
                .where("s.name", "=", eb.ref("t.name")),
            ),
          ),
    ],
    [
      "a relation and an output alias inside a subquery",
      () =>
        db
          .selectFrom(
            db
              .selectFrom("events as e")
              .select(["e.span_id as span_id", "e.name as e"])
              .as("r"),
          )
          .select(["r.e as r", "r.span_id as span_id"]),
    ],
    [
      "a query with bare columns, aliased by their names",
      () =>
        db
          .selectFrom(
            db.selectFrom("scores as s").select(["s.id", "name"]).as("q"),
          )
          .select(["q.id", "q.name as s"]),
    ],
  ])("renames %s", (_shape, build) => {
    expect(renamed(build())).toMatchSnapshot();
  });

  it("keeps the markers of a metadata lookup and a metadata prefilter", () => {
    const node = applyPassOnly(
      db
        .selectFrom("events as e")
        .select((eb) => [
          metadataValue(
            eb.ref("e.metadata_names"),
            eb.ref("e.metadata_values"),
            "k",
          ).as("e"),
        ])
        .where((eb) =>
          metadataTokenPrefilter(eb.ref("e.metadata_values"), "v", "="),
        ),
      new RelationRenamePlugin(),
    );
    const marked: OperationNode[] = [];
    walkNodes(node, (child) => {
      // ArrayIndexNode is a custom kind outside Kysely's node union.
      const custom: { kind: string } = child;
      if (
        (ArrayIndexNode.is(custom) && custom.metadataLookup) ||
        MetadataPrefilterNode.is(child)
      ) {
        marked.push(child);
      }
    });
    expect(marked).toHaveLength(2);
    const { sql: compiled } = renderPassOutput(node);
    expect(compiled).toContain("from events as __lf_e");
    expect(compiled).not.toMatch(/\be\.metadata/);
  });

  it("returns the query node itself when no select-list alias names a relation", () => {
    const node = db
      .selectFrom("events as t")
      .select("t.name as trace_label")
      .toOperationNode();
    expect(
      new RelationRenamePlugin().transformQuery({
        node,
        queryId: createQueryId(),
      }),
    ).toBe(node);
  });

  it("gives two colliding names two fresh names", () => {
    // `x` takes `__lf_x_2` (`__lf_x` is an output alias), which `x_2` would
    // otherwise take too.
    const query = db
      .selectFrom("events as x")
      .innerJoin("scores as x_2", "x_2.trace_id", "x.span_id")
      .select(["x.name as x", "x_2.name as x_2", "x.span_id as __lf_x"]);
    expect(renamed(query)).toBe(
      "select __lf_x_2.name as x, __lf_x_2_2.name as x_2, __lf_x_2.span_id as __lf_x from events as __lf_x_2 inner join scores as __lf_x_2_2 on __lf_x_2_2.trace_id = __lf_x_2.span_id",
    );
  });

  it("leaves a schema-qualified reference alone: its middle part is no relation name", () => {
    // `x.t.span_id`; the compiler would reject it, so the tree is read.
    const node = applyPassOnly(
      db
        .selectFrom("events as t")
        .select(["t.name as t", sql.ref<string>("x.t.span_id").as("i")]),
      new RelationRenamePlugin(),
    );
    const qualifiers: string[] = [];
    walkNodes(node, (child) => {
      if (ReferenceNode.is(child) && child.table) {
        const { schema, identifier } = child.table.table;
        qualifiers.push(
          schema ? `${schema.name}.${identifier.name}` : identifier.name,
        );
      }
    });
    expect(qualifiers.sort()).toEqual(["__lf_t", "x.t"]);
  });

  // Each row binds the relation's name a second way, besides the select-list
  // alias, so the rename would move a qualifier that reads something else.
  it.each<[string, () => ClickhouseCompilable]>([
    [
      "a lambda parameter",
      () =>
        db
          .selectFrom("events as t")
          .select((eb) => [
            eb.ref("t.name").as("t"),
            arrayMap((v) => v, [eb.ref("t.tags")], { params: ["t"] }).as("k"),
          ]),
    ],
    [
      "an ARRAY JOIN alias",
      () =>
        db
          .selectFrom("events as t")
          .select("t.name as t")
          .$call(arrayJoin((eb) => ({ t: eb.ref("t.tags") }))),
    ],
  ])(
    "leaves a name alone that %s also binds, for the shadowing check to reject",
    (_binding, build) => {
      expect(renamed(build())).toBe(unchanged(build()));
      expect(() => compileClickhouseQuery(build(), projectId)).toThrow(
        UnscopedRelationError,
      );
    },
  );

  it("rejects a renamed relation read as a bare name in a JOIN subquery: it would read the output alias", () => {
    const query = db
      .selectFrom("traces as t")
      .innerJoin(
        db
          .selectFrom("events as e")
          .select((eb) => [toJSONString(eb.table("e")).as("j")])
          .as("r"),
        "r.j",
        "t.id",
      )
      .select("r.j as e");
    expect(() => applyPassOnly(query, new RelationRenamePlugin())).toThrow(
      UnscopedRelationError,
    );
  });

  // In a query that renames a relation, every result key is an alias: an
  // item with no name to alias it by is rejected, and so is a bare column
  // whose added alias would rebind an unqualified read.
  it.each<[string, string, () => ClickhouseCompilable]>([
    [
      "a bare column named like an explicit alias of its select",
      `Select-list item 2 (of 3) in the select from "s" is a bare column the compiler aliases as "id"`,
      () =>
        db
          .selectFrom("scores as s")
          .select(["s.name as s", "s.id", "s.trace_id as id"]),
    ],
    [
      "a star in a CTE body",
      `Select-list item "*" in the select from "x" has no plain alias`,
      () =>
        db
          .with("c", (qb) => qb.selectFrom("scores as x").selectAll())
          .selectFrom("c")
          .select("c.name as c"),
    ],
    [
      "a star in a UNION branch",
      `Select-list item "*" in the select from "x" has no plain alias`,
      () =>
        db
          .selectFrom("scores as s")
          .select(["s.name as s"])
          .union(db.selectFrom("scores as x").selectAll() as never),
    ],
    [
      "an unaliased expression in a one-item scalar subquery on the left of IN",
      `Select-list item 1 (of 1) in the select from "o" has no plain alias`,
      () =>
        db
          .selectFrom("scores as s")
          .select("s.name as s")
          .where((eb) =>
            eb(
              db
                .selectFrom("scores as o")
                .select((ob) => ob.fn("lower", [ob.ref("o.name")]) as never)
                .limit(1) as never,
              "in",
              db.selectFrom("traces as t").select("t.id as id") as never,
            ),
          ),
    ],
    [
      "an unaliased expression",
      `Select-list item 1 (of 2) in the select from "s" has no plain alias`,
      () =>
        db
          .selectFrom("scores as s")
          .select((eb) => [
            sql<string>`lower(${eb.ref("s.name")})` as never,
            eb.ref("s.value").as("s"),
          ]),
    ],
    [
      "an item aliased by a non-identifier",
      `Select-list item 2 (of 2) in the select from "s" has no plain alias`,
      () =>
        db
          .selectFrom("scores as s")
          .select((eb) => [
            eb.ref("s.name").as("s"),
            eb.ref("s.id").as(sql.ref("id")),
          ]),
    ],
    [
      "a qualified star",
      `Select-list item "s.*" in the select from "s" has no plain alias`,
      () => db.selectFrom("scores as s").selectAll("s").select("s.name as s"),
    ],
    [
      "a bare column named like a qualifier that names no relation of its select",
      `Column "tags" is read unqualified in the select from "s"`,
      () =>
        db
          .selectFrom("scores as s")
          .innerJoin("events as t", "t.trace_id", "s.trace_id")
          .select(["t.tags", "s.name as s"])
          .where(sql.ref<number>("tags.size0"), "=", 1),
    ],
    [
      "a bare column named like an unqualified read of its one-relation FROM subquery",
      `Column "trace_id" is read unqualified in the select from "o"`,
      () =>
        db
          .selectFrom(
            db
              .selectFrom("scores as o")
              .select("o.trace_id")
              .where("trace_id" as never, "=", "T" as never)
              .as("q"),
          )
          .select("q.trace_id as q"),
    ],
    [
      "a bare column named like an unqualified read in a correlated EXISTS subquery",
      `Column "id" is read unqualified in the select from "s"`,
      () =>
        db
          .selectFrom("scores as s")
          .innerJoin("traces as t", "t.id", "s.trace_id")
          .select(["t.id", "s.name as s"])
          .where((eb) =>
            eb.exists(
              db
                .selectFrom("events as e")
                .select("e.span_id as x")
                .where("e.trace_id", "=", sql.ref<string>("id")),
            ),
          ),
    ],
    [
      "a bare column named like an unqualified read in a CTE body used by a correlated EXISTS subquery",
      `Column "id" is read unqualified in the select from "s"`,
      () =>
        db
          .with("c", (qb) =>
            qb
              .selectFrom("events as e")
              .select("e.span_id as x")
              .where("e.trace_id", "=", sql.ref<string>("id")),
          )
          .selectFrom("scores as s")
          .innerJoin("traces as t", "t.id", "s.trace_id")
          .select(["t.id", "s.name as s"])
          .where((eb) => eb.exists(eb.selectFrom("c").select("c.x"))),
    ],
    [
      "a bare column of a FROM subquery named like an unqualified read in a root CTE body it reads",
      `Column "id" is read unqualified in the select from "t"`,
      () =>
        db
          .with("c", (qb) =>
            qb
              .selectFrom("events as e")
              .select("e.span_id as x")
              .where("e.trace_id", "=", sql.ref<string>("id")),
          )
          .selectFrom((eb) =>
            eb
              .selectFrom("traces as t")
              .select("t.id")
              .where((inner) =>
                inner.exists(inner.selectFrom("c").select("c.x")),
              )
              .as("q"),
          )
          .select("q.id as q"),
    ],
  ])(
    "rejects %s in a query that renames a relation",
    (_shape, message, build) => {
      const apply = () => applyPassOnly(build(), new RelationRenamePlugin());
      expect(apply).toThrow(UnscopedRelationError);
      expect(apply).toThrow(message);
    },
  );

  it("keeps a bare column of a two-relation select whose name is read only qualified or as a CTE column", () => {
    const query = db
      .with("c(id)", (qb) => qb.selectFrom("scores as x").select("x.id"))
      .selectFrom("scores as s")
      .innerJoin("traces as t", "t.id", "s.trace_id")
      .select(["t.id", "s.name as s"])
      .where("s.id", "in", (eb) => eb.selectFrom("c").select("c.id"));
    expect(renamed(query)).toContain("select t.id as id, __lf_s.name as s");
  });

  // The EXISTS reads `o` qualified, as a relation of the select around it.
  it("renames a relation that a bare column's added alias names", () => {
    const query = db
      .with(
        "c(o)",
        (qb) => qb.selectFrom("scores as x").select("x.name") as never,
      )
      .selectFrom("c")
      .innerJoin("scores as o", "o.name", "c.o")
      .select(["c.o", "o.id as c"])
      .where((eb) =>
        eb.exists(
          eb
            .selectFrom("traces as t")
            .select("t.id as x")
            .whereRef("t.id", "=", "o.trace_id"),
        ),
      );
    expect(renamed(query)).toContain("select __lf_c.o as o, __lf_o.id as c");
    expect(renamed(query)).toContain("t.id = __lf_o.trace_id");
    expect(() => compileClickhouseQuery(query, projectId)).not.toThrow();
  });

  // A CTE body cannot correlate, so `o.trace_id` there never reads the outer
  // `o`: counting it as a read rejects the shape before it reaches ClickHouse.
  it("rejects a bare column named like an outer qualifier a CTE body reads", () => {
    const query = db
      .with(
        "c(o)",
        (qb) => qb.selectFrom("scores as x").select("x.name") as never,
      )
      .with("d", (qb) =>
        qb
          .selectFrom("traces as t")
          .select("t.id as x")
          .whereRef("t.id", "=", sql.ref<string>("o.trace_id")),
      )
      .selectFrom("c")
      .innerJoin("scores as o", "o.name", "c.o")
      .select(["c.o", "o.id as c"])
      .where((eb) => eb.exists(eb.selectFrom("d").select("d.x")));
    expect(() => applyPassOnly(query, new RelationRenamePlugin())).toThrow(
      'Column "o" is read unqualified',
    );
  });

  it("leaves a relation named like a registry column alone: its qualifier may read a subcolumn", () => {
    const query = () =>
      db.selectFrom("traces as metadata").select("metadata.id as metadata");
    expect(renamed(query())).toBe(unchanged(query()));
    expect(() => compileClickhouseQuery(query(), projectId)).toThrow(
      'FROM/JOIN alias "metadata" is also a column name',
    );
  });

  it("keeps a CTE named like a registry table, for the CTE-name check to reject", () => {
    const query = db
      .with("traces", (qb) =>
        qb.selectFrom("scores as s").select("s.name as name"),
      )
      .selectFrom("traces")
      .select("traces.name as traces");
    expect(renamed(query)).toContain("with traces as");
    expect(() => compileClickhouseQuery(query, projectId)).toThrow(
      QueryCompileError,
    );
    expect(() => compileClickhouseQuery(query, projectId)).toThrow(
      'A CTE cannot be named "traces"',
    );
  });
});

describe("relation rename in compileClickhouseQuery", () => {
  const inner = () =>
    db
      .selectFrom("events as e")
      .select(["e.span_id as span_id", "e.name as name"]);

  it.each<[string, () => ClickhouseCompilable]>([
    [
      "a relation inside the subquery",
      () => db.selectFrom(inner().as("r")).select(["r.name as e"]),
    ],
    [
      "an unaliased registry table",
      () => db.selectFrom("traces").select(["traces.id as traces"]),
    ],
    [
      "a JOIN alias",
      () =>
        db
          .selectFrom("events as t")
          .innerJoin("scores as s", "s.trace_id", "t.span_id")
          .select(["t.name as s"]),
    ],
  ])("compiles an output alias named like %s", (_name, build) => {
    expect(compileClickhouseQuery(build(), projectId).sql).toMatchSnapshot();
  });

  it("names an unknown FROM name as written, not by a fresh name", () => {
    const query = db
      .$extendTables<{ nope: { x: string } }>()
      .selectFrom("nope")
      .select("nope.x as nope");
    expect(() => compileClickhouseQuery(query, projectId)).toThrow(
      `"nope" is neither a registry table nor a CTE in scope`,
    );
  });
});

const describeWithClickhouseLocal = clickhouseLocalAvailable()
  ? describe
  : describe.skip;

if (!clickhouseLocalAvailable()) {
  console.warn(
    "[relation rename] `clickhouse local` unavailable — skipping the row check.",
  );
}

const RENAME_FIXTURE = `
  CREATE TABLE events (
    span_id String,
    name String
  ) ENGINE = Memory;
  INSERT INTO events (span_id, name) VALUES ('t1', 'alpha'), ('t2', 'beta');
  CREATE TABLE traces (
    id String,
    environment String
  ) ENGINE = Memory;
  INSERT INTO traces (id, environment) VALUES ('t1', 'prod'), ('t2', 'dev');
  CREATE TABLE scores (
    id String,
    name String
  ) ENGINE = Memory;
  INSERT INTO scores (id, name) VALUES ('t1', 'n1');
`;

const EXPORT_FIXTURE = `
  CREATE TABLE events (
    project_id String,
    trace_id String,
    span_id String
  ) ENGINE = Memory;
  INSERT INTO events VALUES ('p1', 't1', 'o1'), ('p1', 't1', 'o2');
  CREATE TABLE scores (
    project_id String,
    trace_id String,
    observation_id Nullable(String),
    id String,
    name String,
    data_type String,
    value Float64,
    string_value Nullable(String),
    comment Nullable(String)
  ) ENGINE = Memory;
  INSERT INTO scores VALUES
    ('p1', 't1', 'o1', 'sc1', 'quality', 'CATEGORICAL', 0, 'good', NULL),
    ('p1', 't1', 'o1', 'sc2', 'ok', 'BOOLEAN', 1, 'True', NULL),
    ('p1', 't1', NULL, 'sc3', 'acc', 'NUMERIC', 0.5, NULL, NULL);
`;

describeWithClickhouseLocal("relation rename pass alone: rows", () => {
  it("reads each colliding output column from the relation it names", () => {
    // Output aliases named like the subquery alias (`r`), a relation of the
    // CTE body (`t`), the CTE (`export_rows`) and an unaliased JOIN table
    // (`traces`).
    const query = db
      .with("export_rows", (qb) =>
        qb
          .selectFrom("events as t")
          .select(["t.span_id as id", "t.name as name"]),
      )
      .selectFrom((eb) =>
        eb
          .selectFrom("export_rows")
          .select(["export_rows.id as id", "export_rows.name as name"])
          .as("r"),
      )
      .innerJoin("traces", "traces.id", "r.id")
      .select([
        "r.name as r",
        "r.id as t",
        "traces.environment as export_rows",
        "traces.id as traces",
      ])
      .orderBy("r.id");
    const node = applyPassOnly(query, new RelationRenamePlugin());
    const { sql: compiled, params } = renderPassOutput(node);
    const output = executeClickhouseLocal(
      `${RENAME_FIXTURE}\n${substituteNamedParams(compiled, params)} FORMAT TSV`,
    );
    expect(output.split("\n").map((row) => row.split("\t"))).toEqual([
      ["alpha", "t1", "prod", "t1"],
      ["beta", "t2", "dev", "t2"],
    ]);
  });

  it("leaves the items of IN and EXISTS subqueries as written: their keys reach no result", () => {
    // In WHERE and in the select list: `lower(…)`, the EXISTS subqueries'
    // bare column and stars stay unaliased.
    const query = () =>
      db
        .selectFrom("events as e")
        .select((eb) => [
          eb.ref("e.name").as("e"),
          eb.ref("e.span_id").as("s"),
          eb(
            eb.refTuple("e.span_id", "e.span_id"),
            "in",
            db
              .selectFrom("scores as o")
              .select(
                (ob) => [ob.fn("lower", [ob.ref("o.id")]), "o.id"] as never,
              ),
          ).as("hit"),
          eb.exists(db.selectFrom("traces as tr").selectAll()).as("has_trace"),
        ])
        .where((eb) =>
          eb.and([
            eb(
              "e.span_id",
              "in",
              db
                .selectFrom("scores as s")
                .select((sb) => sb.fn("lower", [sb.ref("s.id")]) as never),
            ),
            eb.exists(
              db
                .selectFrom(db.selectFrom("traces as tr").selectAll().as("x"))
                .select("x.id")
                .where("x.environment", "=", "prod"),
            ),
          ]),
        )
        .orderBy("e.span_id");
    expect(() => compileClickhouseQuery(query(), projectId)).not.toThrow();
    const { sql: compiled, params } = renderPassOutput(
      applyPassOnly(query(), new RelationRenamePlugin()),
    );
    expect(compiled).toContain("select lower(__lf_s.id) from scores as __lf_s");
    expect(compiled).toContain("select x.id from (select * from traces as tr)");
    const output = executeClickhouseLocal(
      `${RENAME_FIXTURE}\n${substituteNamedParams(compiled, params)} FORMAT JSONEachRow`,
    );
    expect(output.split("\n").map((row) => JSON.parse(row))).toEqual([
      { e: "alpha", s: "t1", hit: 1, has_trace: 1 },
    ]);
  });

  it("keys a multi-column scalar subquery's tuple by its items' names, not by the generated name", () => {
    // `x.id` is ambiguous across the subquery's relations: left bare,
    // ClickHouse keys it by its renamed qualifier, `__lf_x.id`. `via_from`
    // and `via_cte` read the tuple as a column of a one-item scalar
    // subquery's FROM subquery or CTE: the column keeps the element names.
    const tuple = () =>
      db
        .selectFrom("scores as s")
        .innerJoin("traces as x", "x.id", "s.id")
        .select(["s.name", "x.id"])
        .limit(1);
    const tupleColumn = () =>
      db.selectFrom("traces as u").select(() => [tuple().as("a")]);
    const query = () =>
      db
        .selectFrom("traces as t")
        .select((eb) => [
          eb.ref("t.environment").as("x"),
          tuple().as("first"),
          toJSONString(tuple()).as("j"),
          db
            .selectFrom(tupleColumn().as("q"))
            .select("q.a")
            .limit(1)
            .as("via_from"),
          db
            .with("c", () => tupleColumn())
            .selectFrom("c")
            .select("c.a")
            .limit(1)
            .as("via_cte"),
        ])
        .orderBy("t.id");
    expect(() => compileClickhouseQuery(query(), projectId)).not.toThrow();
    const { sql: compiled, params } = renderPassOutput(
      applyPassOnly(query(), new RelationRenamePlugin()),
    );
    const output = executeClickhouseLocal(
      `${RENAME_FIXTURE}\n${substituteNamedParams(compiled, params)} FORMAT JSONEachRow`,
    );
    const first = { name: "n1", id: "t1" };
    const j = JSON.stringify(first);
    expect(output.split("\n").map((row) => JSON.parse(row))).toEqual([
      { x: "prod", first, j, via_from: first, via_cte: first },
      { x: "dev", first, j, via_from: first, via_cte: first },
    ]);
  });

  it("keys the export's score columns by their names over the shared score aggregates", () => {
    // Score columns named like the event relation (`e`), the observation
    // score join (`s`) and its CTE (`scores_agg`); the aggregates select
    // bare columns in every select.
    const aggregateOptions = { startTimeFrom: null, skipDedup: true };
    const query = () =>
      db
        .with("scores_agg", (qb) =>
          observationScoresAggregate(qb, aggregateOptions),
        )
        .with("trace_scores_agg", (qb) =>
          traceScoresAggregate(qb, aggregateOptions),
        )
        .selectFrom("events as e")
        .leftJoin("scores_agg as s", (join) =>
          join
            .onRef("s.trace_id", "=", "e.trace_id")
            .onRef("s.observation_id", "=", "e.span_id"),
        )
        .leftJoin("trace_scores_agg as ts", (join) =>
          join
            .onRef("ts.trace_id", "=", "e.trace_id")
            .onRef("ts.project_id", "=", "e.project_id"),
        )
        .select([
          "e.span_id as id",
          "s.score_categories as e",
          "ts.score_ids as s",
          "s.score_booleans as scores_agg",
        ])
        .orderBy("e.span_id");
    expect(() => compileClickhouseQuery(query(), projectId)).not.toThrow();
    const compiled = renamed(query());
    expect(compiled).toContain("from events as __lf_e");
    const output = executeClickhouseLocal(
      `${EXPORT_FIXTURE}\n${compiled} FORMAT JSONEachRow`,
    );
    expect(output.split("\n").map((row) => JSON.parse(row))).toEqual([
      { id: "o1", e: ["quality:good"], s: ["sc3"], scores_agg: ["ok:true"] },
      { id: "o2", e: [], s: ["sc3"], scores_agg: [] },
    ]);
  });
});
