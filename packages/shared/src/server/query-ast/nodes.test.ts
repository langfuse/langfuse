// Pins tenancy injection and the custom AST nodes across query shapes.

import {
  AliasNode,
  BinaryOperationNode,
  CommonTableExpressionNode,
  ExpressionWrapper,
  FromNode,
  OperatorNode,
  OrNode,
  SelectQueryNode,
  ValueNode,
  WithNode,
  createQueryId,
  sql,
  expressionBuilder,
  type KyselyPlugin,
  type Expression,
  type OperationNode,
  type SqlBool,
} from "kysely";
import { describe, expect, it } from "vitest";

import { compileClickhouseQuery, type ClickhouseCompilable } from "./compile";
import { ClickHouseQueryCompiler } from "./compiler";
import { CteNamePlugin } from "./ctes";
import { getClickhouseKysely } from "./dialect";
import { QueryCompileError, UnscopedRelationError } from "./errors";
import {
  aliasRef,
  arrayJoin,
  arrayMap,
  groupingSets,
  limitBy,
  literal,
  mapExists,
  mapKeys,
  mapValues,
  tupleArrayField,
  dedup,
  withoutDedup,
} from "./extensions";
import {
  ArrayJoinNode,
  FinalTableNode,
  LimitByNode,
  finalTable,
  isClickHouseSelectQueryNode,
} from "./nodes";
import { applyPassOnly, renderPassOutput } from "./__tests__/passHarness";
import { type ClickHouseDatabase } from "./schema";
import { NameShadowingPlugin } from "./shadowing";
import { DedupLoweringPlugin } from "./dedup";
import { TenancyInjectionPlugin } from "./tenancy";
import { defineView, fromView } from "./views";
import { TEST_FIXTURE_REASON } from "./__tests__/testFixtureReason";

const projectId = "proj-1";

// An earlier pass that rejected the same shape would hide a tenancy gap.
const tenancyOnly = (query: ClickhouseCompilable) =>
  applyPassOnly(query, new TenancyInjectionPlugin(projectId));

// `1 = 1`, a condition that reads no column.
const oneIsOne = expressionBuilder<ClickHouseDatabase, "traces">()(
  literal(1),
  "=",
  literal(1),
);

// `a or b` unbracketed; `eb.or` brackets its OR.
const bareOr = (left: Expression<SqlBool>, right: Expression<SqlBool>) =>
  new ExpressionWrapper<ClickHouseDatabase, "traces", SqlBool>(
    OrNode.create(left.toOperationNode(), right.toOperationNode()),
  );

describe("tenancy injection", () => {
  it("requires a projectId at compile time", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("environment")
      .where("project_id", "=", "proj-1");

    // The mandatory `projectId` parameter is the primary guard: omitting it is
    // a type error. The `@ts-expect-error` both documents and enforces that
    // contract, and the runtime throw is the defense-in-depth backstop for
    // callers that reach this through an `any` boundary.
    // @ts-expect-error - projectId is required
    expect(() => compileClickhouseQuery(qb)).toThrow(QueryCompileError);
    // @ts-expect-error - projectId is required
    expect(() => compileClickhouseQuery(qb)).toThrow(/no tenancy scope/);
  });

  it("refuses an empty projectId", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("environment")
      .where("project_id", "=", "proj-1");

    // Type-valid but semantically empty: the type system cannot express
    // "non-empty string", so the runtime check earns its keep here.
    expect(() => compileClickhouseQuery(qb, "")).toThrow(/no tenancy scope/);
  });

  it("refuses a scope that is not a single projectId string", () => {
    const qb = getClickhouseKysely().selectFrom("events").select("environment");

    expect(() =>
      // @ts-expect-error - a query is scoped to exactly one project
      compileClickhouseQuery(qb, ["proj-a", "proj-b"]),
    ).toThrow(/no tenancy scope/);
    expect(() =>
      // @ts-expect-error - the scope is the projectId itself, not a context
      compileClickhouseQuery(qb, { projectId: "proj-a" }),
    ).toThrow(/no tenancy scope/);
  });

  it("refuses kysely.compile() when the tenancy pass did not run", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("environment")
      .where("project_id", "=", "proj-1");

    expect(() => qb.compile()).toThrow(QueryCompileError);
  });

  it("injects project_id when the builder omitted it", () => {
    const qb = getClickhouseKysely().selectFrom("events").select("environment");

    const { sql: compiled, params } = compileClickhouseQuery(qb, projectId);
    expect(compiled.toLowerCase()).toContain("project_id");
    expect(Object.values(params)).toContain("proj-1");
  });

  it("does not duplicate project_id when the builder already scoped the table", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events")
      .select("environment")
      .where("events.project_id", "=", "proj-1");

    const { sql: compiled } = renderPassOutput(tenancyOnly(qb));
    const matches = compiled.match(/project_id/gi) ?? [];
    expect(matches).toHaveLength(1);
  });

  it("rejects a raw-SQL table source as an unscoped escape hatch", () => {
    const qb = getClickhouseKysely()
      .selectFrom(sql<{ environment: string }>`traces`.as("t"))
      .select("environment");

    expect(() => tenancyOnly(qb)).toThrow(UnscopedRelationError);
    expect(() => tenancyOnly(qb)).toThrow(/Raw SQL table sources are rejected/);
  });

  it("rejects aliased raw SQL that would introduce an unscoped relation", () => {
    const qb = getClickhouseKysely()
      .selectFrom(sql<{ environment: string }>`(SELECT * FROM traces)`.as("t"))
      .selectAll();

    expect(() => tenancyOnly(qb)).toThrow(UnscopedRelationError);
  });

  it.each(["remote", "clusterAllReplicas", "merge"])(
    "rejects the %s table function as a FROM source",
    (fn) => {
      const qb = getClickhouseKysely()
        .selectFrom((eb) =>
          eb
            .fn<{
              environment: string;
            }>(fn, [eb.val("default"), eb.val("traces")])
            .as("t"),
        )
        .select("t.environment");

      expect(() => tenancyOnly(qb)).toThrow(UnscopedRelationError);
    },
  );

  it.each(["remote", "clusterAllReplicas", "merge"])(
    "rejects the %s table function as a JOIN source",
    (fn) => {
      const qb = getClickhouseKysely()
        .selectFrom("events as e")
        .innerJoin(
          (eb) =>
            eb
              .fn<{ id: string }>(fn, [eb.val("default"), eb.val("traces")])
              .as("t"),
          (join) => join.onRef("e.trace_id", "=", "t.id"),
        )
        .select("t.id");

      expect(() => tenancyOnly(qb)).toThrow(UnscopedRelationError);
    },
  );

  // FINAL wraps the aliased item (`scores as s final`); the relation describer
  // peels one FINAL and then one alias, so any other nesting is no table
  // reference and cannot be scoped. No builder emits these; they are built by
  // hand.
  it.each([
    [
      "an alias around FINAL",
      (alias: AliasNode) =>
        AliasNode.create(finalTable(alias.node), alias.alias),
    ],
    ["FINAL around FINAL", (alias: AliasNode) => finalTable(finalTable(alias))],
  ])("rejects %s as a FROM source", (_shape, wrap) => {
    const rewrap: KyselyPlugin = {
      transformQuery(args) {
        const node = args.node;
        if (!SelectQueryNode.is(node) || !node.from) return node;
        const [from] = node.from.froms;
        if (!AliasNode.is(from)) return node;
        return { ...node, from: FromNode.create([wrap(from)]) };
      },
      async transformResult(args) {
        return args.result;
      },
    };
    const qb = getClickhouseKysely()
      .withPlugin(rewrap)
      .selectFrom("scores as s")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .select("s.id");

    expect(() => tenancyOnly(qb)).toThrow(UnscopedRelationError);
  });

  it("does not treat a copied langfuseTenancy property as a valid stamp", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("environment");
    const forged = {
      ...qb.toOperationNode(),
      langfuseTenancy: { projectId: "proj-1" },
    };
    const compiler = new ClickHouseQueryCompiler();
    expect(() => compiler.compileQuery(forged, createQueryId())).toThrow(
      QueryCompileError,
    );

    const fakeStamp: KyselyPlugin = {
      transformQuery(args) {
        return {
          ...args.node,
          langfuseTenancy: { projectId: "forged" },
        };
      },
      async transformResult(args) {
        return args.result;
      },
    };
    const stampedByProperty = getClickhouseKysely()
      .withPlugin(fakeStamp)
      .selectFrom("traces")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("environment");
    expect(() => stampedByProperty.compile()).toThrow(QueryCompileError);
  });

  it("refuses to compile the WHERE of a select the tenancy pass did not stamp", () => {
    const unstamped = getClickhouseKysely()
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .where("t.environment", "=", "x")
      .toOperationNode();
    expect(() =>
      new ClickHouseQueryCompiler("f_").compileCondition(unstamped),
    ).toThrow(/tenancy injection pass was not applied/);
  });

  it("keeps a caller's top-level OR inside the tenancy scope in WHERE and JOIN ON", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
      .innerJoin("scores as s", (join) =>
        join.on((eb) =>
          bareOr(eb("s.trace_id", "=", eb.ref("t.id")), oneIsOne),
        ),
      )
      .select("t.id")
      .where(bareOr(oneIsOne, oneIsOne));

    expect(compileClickhouseQuery(qb, projectId).sql).toMatchInlineSnapshot(
      `"select t.id from traces as t inner join scores as s on (s.trace_id = t.id or 1 = 1) and s.project_id = {p1:String} where t.project_id = {p1:String} and (1 = 1 or 1 = 1)"`,
    );
  });

  it("does not count a project_id conjunct as coverage when a sibling OR escapes it", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
      .innerJoin("scores as s", (join) =>
        join
          .on((eb) => bareOr(eb("s.trace_id", "=", eb.ref("t.id")), oneIsOne))
          .on("s.project_id", "=", projectId),
      )
      .select("t.id")
      .where(bareOr(oneIsOne, oneIsOne))
      .where("t.project_id", "=", projectId);

    expect(renderPassOutput(tenancyOnly(qb)).sql).toMatchInlineSnapshot(
      `"select t.id from traces as t inner join scores as s on (s.trace_id = t.id or 1 = 1 and s.project_id = {p1:String}) and s.project_id = {p1:String} where t.project_id = {p1:String} and (1 = 1 or 1 = 1 and t.project_id = {p1:String})"`,
    );
  });

  it("scopes a read inside a grouping set key", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("t.id")
      .groupBy((eb) => [
        groupingSets([
          [
            eb.ref("t.id"),
            db
              .selectFrom("scores as s")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select("s.name")
              .limit(1),
          ],
        ]),
      ]);

    expect(renderPassOutput(tenancyOnly(qb)).sql).toMatchInlineSnapshot(
      `"select t.id from traces as t where t.project_id = {p1:String} group by grouping sets ((t.id, (select s.name from scores as s where s.project_id = {p1:String} limit {p2:Int64})))"`,
    );
  });

  it("qualifies an injected project_id by table name on a join of unaliased tables", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces")
      .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
      .innerJoin("scores", (join) =>
        join
          .onRef("scores.trace_id", "=", "traces.id")
          .on("scores.project_id", "=", projectId),
      )
      .select("traces.id")
      .where((eb) => bareOr(eb("traces.project_id", "=", projectId), oneIsOne));

    expect(renderPassOutput(tenancyOnly(qb)).sql).toMatchInlineSnapshot(
      `"select traces.id from traces inner join scores on scores.trace_id = traces.id and scores.project_id = {p1:String} where traces.project_id = {p1:String} and (traces.project_id = {p1:String} or 1 = 1)"`,
    );
  });

  it("qualifies the project_id injected into an unaliased join next to a subquery", () => {
    // ClickHouse binds a bare `project_id` to the left-most relation that has
    // one — here the subquery `s` — so a bare injected predicate would not
    // scope `scores`.
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom(
        db
          .selectFrom("traces")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select(["id", "project_id"])
          .as("s"),
      )
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .innerJoin("scores", (join) => join.onRef("scores.trace_id", "=", "s.id"))
      .select("scores.value");

    expect(compileClickhouseQuery(qb, projectId).sql).toContain(
      "on scores.trace_id = s.id and scores.project_id = {p1:String}",
    );
  });

  it("injects the project scope into the ON clause of a LEFT join", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
      .leftJoin("scores as s", (join) => join.onRef("s.trace_id", "=", "t.id"))
      .select("t.id");

    expect(compileClickhouseQuery(qb, projectId).sql).toMatchInlineSnapshot(
      `"select t.id from traces as t left join scores as s on s.trace_id = t.id and s.project_id = {p1:String} where t.project_id = {p1:String}"`,
    );
  });

  it("gives an inner join written without ON the project scope as its ON", () => {
    const qb = getClickhouseKysely()
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
      .innerJoin("scores as s", (join) => join)
      .select("t.id");

    expect(renderPassOutput(tenancyOnly(qb)).sql).toContain(
      "inner join scores as s on s.project_id = {p1:String}",
    );
  });

  it("scopes a RIGHT join's table in WHERE when the caller scoped it only in ON", () => {
    // A right join keeps the joined table's rows that fail its ON, so the
    // caller's ON scope filters nothing; it stays, and the pass adds the WHERE
    // scope that does filter the table.
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom(
        db
          .selectFrom("traces")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select(["id", "project_id"])
          .as("s"),
      )
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .rightJoin("scores", (join) =>
        join
          .onRef("scores.trace_id", "=", "s.id")
          .on("scores.project_id", "=", projectId),
      )
      .select("scores.value");

    expect(compileClickhouseQuery(qb, projectId).sql).toMatchInlineSnapshot(
      `"select scores.value from (select id, project_id from traces where traces.project_id = {p1:String}) as s right join scores on scores.trace_id = s.id and scores.project_id = {p1:String} where scores.project_id = {p1:String}"`,
    );
  });

  it("leaves an inner join's ON alone when the caller's WHERE scopes its table", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
      .innerJoin("scores as s", (join) => join.onRef("s.trace_id", "=", "t.id"))
      .where("s.project_id", "=", projectId)
      .select("s.value");

    expect(compileClickhouseQuery(qb, projectId).sql).toMatchInlineSnapshot(
      `"select s.value from traces as t inner join scores as s on s.trace_id = t.id where t.project_id = {p1:String} and s.project_id = {p1:String}"`,
    );
  });

  it("accepts a RIGHT join whose joined table WHERE scopes", () => {
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom(
        db
          .selectFrom("traces")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select(["id", "project_id"])
          .as("s"),
      )
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .rightJoin("scores", (join) => join.onRef("scores.trace_id", "=", "s.id"))
      .where("scores.project_id", "=", projectId)
      .select("scores.value");

    expect(compileClickhouseQuery(qb, projectId).sql).toMatchInlineSnapshot(
      `"select scores.value from (select id, project_id from traces where traces.project_id = {p1:String}) as s right join scores on scores.trace_id = s.id where scores.project_id = {p1:String}"`,
    );
  });

  it("rejects every join type but inner, left, right and full, tenanted or not", () => {
    // ClickHouse has no `CROSS JOIN … ON`, so there is nowhere to inject, and
    // no lateral join at all.
    const db = getClickhouseKysely();
    const sub = () =>
      db
        .selectFrom("traces")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select(["id", "project_id"])
        .as("s");
    const tenanted = db
      .selectFrom(sub())
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .crossJoin("scores")
      .select("scores.value");
    const subqueryOnly = db
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .crossJoin(sub())
      .select("t.id");
    const lateral = db
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .crossJoinLateral(sub())
      .select("t.id");

    expect(() => tenancyOnly(tenanted)).toThrow(UnscopedRelationError);
    expect(() => tenancyOnly(subqueryOnly)).toThrow(UnscopedRelationError);
    expect(() => tenancyOnly(lateral)).toThrow("LateralCrossJoin is rejected");
  });

  it("rejects a select with more than one FROM item", () => {
    // ClickHouse reads `from a, b` as a cross join.
    const db = getClickhouseKysely();
    const qb = db
      .selectFrom([
        "traces as t",
        db
          .selectFrom("scores")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .select(["trace_id"])
          .as("s"),
      ])
      .select("t.id");

    expect(() => tenancyOnly(qb)).toThrow(
      "A select with 2 FROM items is rejected",
    );
  });

  it("does not count a bare project_id that a SELECT alias shadows as coverage", () => {
    // ClickHouse resolves a bare name to a SELECT alias before a table column.
    const qb = getClickhouseKysely()
      .selectFrom("traces")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select((eb) => ["id", eb.val(projectId).as("project_id")])
      .where("project_id", "=", projectId);

    expect(renderPassOutput(tenancyOnly(qb)).sql).toContain(
      "where traces.project_id = {p1:String}",
    );
  });

  it("qualifies every project_id on a two-table JOIN", () => {
    const qb = getClickhouseKysely()
      .selectFrom("observations as o")
      .$call(withoutDedup(["observations", "traces"], TEST_FIXTURE_REASON))
      .innerJoin("traces as t", (join) =>
        join
          .onRef("o.trace_id", "=", "t.id")
          .onRef("o.project_id", "=", "t.project_id"),
      )
      .select("o.environment")
      .where("o.project_id", "=", "proj-1");

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    const refs = compiled.match(/[\w.]*project_id/gi) ?? [];
    expect(refs.length).toBeGreaterThanOrEqual(3);
    for (const ref of refs) {
      expect(ref).toMatch(/^(o|t)\.project_id$/i);
    }
    expect(compiled).toMatch(/o\.project_id/i);
    expect(compiled).toMatch(/t\.project_id/i);
  });

  it("injects the context project even when the builder scoped a different project", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events")
      .select("environment")
      .where("project_id", "=", "other-project");

    const { sql: compiled, params } = compileClickhouseQuery(qb, projectId);
    // The builder's `other-project` predicate does not scope the request's
    // project, so the pass must still inject `project_id = proj-1`.
    expect(Object.values(params)).toContain("proj-1");
    const matches = compiled.match(/project_id/gi) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });

  it("scopes an aliased relation whose alias collides with another table's physical name", () => {
    // `scores AS traces` aliases one tenanted table to the *physical name* of
    // another tenanted table (`traces`). A qualified `traces.project_id`
    // predicate scopes the alias only; the physically-`traces` relation
    // (aliased `t`) must still get its own injected predicate. Regression for
    // an alias/table-name collision that previously left `t` unscoped.
    const qb = getClickhouseKysely()
      .selectFrom("scores as traces")
      .$call(withoutDedup(["scores", "traces"], TEST_FIXTURE_REASON))
      .innerJoin("traces as t", (join) => join.onRef("traces.id", "=", "t.id"))
      .select("t.environment")
      .where("traces.project_id", "=", "proj-1");

    const { sql: compiled } = renderPassOutput(tenancyOnly(qb));
    expect(compiled).toMatch(/t\.project_id/i);
    const matches = compiled.match(/project_id/gi) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects a select whose FROM and JOIN items share a name", () => {
    // ClickHouse binds `traces.` to the alias `scores as traces`, so one
    // `traces.project_id` predicate would leave the physical `traces` unscoped.
    const qb = getClickhouseKysely()
      .selectFrom("traces")
      .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
      .innerJoin("scores as traces", (join) =>
        join.on("traces.trace_id", "=", "t1"),
      )
      .select("traces.id");

    // The CTE pass owns the rule, so it is checked with that pass alone.
    expect(() => applyPassOnly(qb, new CteNamePlugin())).toThrow(
      `FROM/JOIN name "traces" names two relations`,
    );
  });

  describe("CTE names", () => {
    const db = getClickhouseKysely();
    // Knows the CTE names `a` and `b` as tables, so a body can read a name
    // before its CTE is declared without a cast.
    const loose = db.$extendTables<{
      a: { id: string };
      b: { id: string };
    }>();
    const compile = (
      query: Parameters<typeof compileClickhouseQuery>[0],
    ): string => compileClickhouseQuery(query, projectId).sql;
    // A rejection of the CTE pass's own name rules, with no other pass run.
    const checkNames = (query: Parameters<typeof compileClickhouseQuery>[0]) =>
      applyPassOnly(query, new CteNamePlugin());

    // Every pass treats a FROM/JOIN of a registry name as that table, so a
    // CTE of that name is rejected whether or not the query reads it. One
    // physical table, plus the logical `events` that has no table of its own.
    it.each(["traces", "events"] as const)(
      "rejects a CTE named like the registry table %s",
      (name) => {
        expect(() =>
          checkNames(
            db
              .with(name, (qb) =>
                qb
                  .selectFrom("scores")
                  .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
                  .select("trace_id"),
              )
              .selectFrom("scores")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select("id"),
          ),
        ).toThrow(`A CTE cannot be named "${name}"`);
      },
    );

    it("rejects a nested WITH named like a registry table", () => {
      // The WITH is declared in a FROM subquery, not at the root.
      expect(() =>
        checkNames(
          db
            .selectFrom(
              db
                .with("traces", (qb) =>
                  qb
                    .selectFrom("scores")
                    .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
                    .select("trace_id as id"),
                )
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("id")
                .as("sub"),
            )
            .select("sub.id"),
        ),
      ).toThrow(`A CTE cannot be named "traces"`);
    });

    it("rejects a view named like a registry table", () => {
      // `fromView` declares the view as a CTE of its name.
      const view = defineView("traces")<{ id: string }>(() =>
        db
          .selectFrom("scores")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .select("trace_id as id"),
      );
      expect(() => checkNames(fromView(view).select("id"))).toThrow(
        `A CTE cannot be named "traces"`,
      );
    });

    it.each([
      [
        // Two siblings of one WITH.
        "a sibling",
        () =>
          loose
            .with("a", (qb) =>
              qb
                .selectFrom("scores")
                .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
                .select("id"),
            )
            .with("a", (qb) =>
              qb
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("id"),
            )
            .selectFrom("a")
            .select("id"),
      ],
      [
        // A FROM subquery redeclares the root's `a`.
        "an enclosing select's CTE",
        () =>
          loose
            .with("a", (qb) =>
              qb
                .selectFrom("scores")
                .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
                .select("id"),
            )
            .selectFrom(
              loose
                .with("a", (qb) =>
                  qb
                    .selectFrom("traces")
                    .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                    .select("id"),
                )
                .selectFrom("a")
                .select("id")
                .as("sub"),
            )
            .select("sub.id"),
      ],
    ])("rejects a CTE that reuses the name of %s", (_, build) => {
      expect(() => checkNames(build())).toThrow(`CTE "a" is declared twice`);
    });

    it("rejects a CTE column list", () => {
      const query = db
        .with("c(a, b)", (qb) =>
          qb
            .selectFrom("traces")
            .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
            .select(["name as b", "id as a"]),
        )
        .selectFrom("c")
        .select("c.a");
      expect(() => checkNames(query)).toThrow(`CTE "c" declares a column list`);
    });

    it("accepts the same CTE name in two separate subqueries", () => {
      // Neither `x` is in scope of the other.
      const sub = db
        .with("x", (qb) =>
          qb
            .selectFrom("traces")
            .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
            .select("id"),
        )
        .selectFrom("x")
        .select("id");
      expect(
        compile(
          db
            .selectFrom(sub.as("l"))
            .innerJoin(sub.as("r"), "l.id", "r.id")
            .select("l.id"),
        ),
      ).toBe(
        "select l.id from (with x as (select id from traces where traces.project_id = {p1:String}) select id from x) as l inner join (with x as (select id from traces where traces.project_id = {p1:String}) select id from x) as r on l.id = r.id",
      );
    });

    // A CTE body sees only the CTEs declared before it. Reading its own name
    // or a later sibling is the only way to build a cycle, and ClickHouse
    // resolves a read inside a cycle to a table, not the CTE.
    it.each([
      [
        "its own name",
        () =>
          loose
            .with("a", (qb) => qb.selectFrom("a").select("id"))
            .selectFrom("a")
            .select("id"),
      ],
      [
        "its own name in an IN subquery",
        () =>
          loose
            .with("a", (qb) =>
              qb
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("id")
                .where("id", "in", (eb) => eb.selectFrom("a").select("id")),
            )
            .selectFrom("a")
            .select("id"),
      ],
      [
        "its own name under an alias",
        () =>
          loose
            .with("a", (qb) => qb.selectFrom("a as x").select("x.id"))
            .selectFrom("a")
            .select("id"),
      ],
      [
        "its own name on the joined side",
        () =>
          loose
            .with("a", (qb) =>
              qb
                .selectFrom("traces as t")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .innerJoin("a", "a.id", "t.id")
                .select("t.id"),
            )
            .selectFrom("a")
            .select("id"),
      ],
      [
        "a later sibling",
        () =>
          loose
            .with("a", (qb) => qb.selectFrom("b").select("id"))
            .with("b", (qb) =>
              qb
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("id"),
            )
            .selectFrom("a")
            .select("id"),
      ],
      [
        "itself through a recursive CTE",
        () =>
          loose
            .withRecursive("a", (qb) => qb.selectFrom("a").select("id"))
            .selectFrom("a")
            .select("id"),
      ],
      [
        // `a` is read inside `sub`, where ClickHouse would resolve its `b`
        // to the nested `b`; where `a` is declared, `b` names nothing.
        "a CTE declared only where the body is read",
        () =>
          loose
            .with("a", (qb) => qb.selectFrom("b").select("id"))
            .selectFrom(
              loose
                .with("b", (qb) =>
                  qb
                    .selectFrom("traces")
                    .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                    .select("id"),
                )
                .selectFrom("a")
                .select("id")
                .as("sub"),
            )
            .select("sub.id"),
      ],
    ])("rejects a CTE body that reads %s", (_, build) => {
      expect(() => checkNames(build())).toThrow(UnscopedRelationError);
      expect(() => checkNames(build())).toThrow(
        "is neither a registry table nor a CTE in scope",
      );
    });

    it("rejects a CTE body that reads itself through FINAL", () => {
      // `dedup` takes registry tables only, so the FINAL read is built by
      // hand. FinalTableNode is outside Kysely's node union, hence the cast.
      const node = loose
        .with("a", (qb) => qb.selectFrom("a").select("id"))
        .selectFrom("a")
        .select("id")
        .toOperationNode();
      const cte = node.with?.expressions[0];
      const body = cte?.expression;
      if (!cte || !body || !SelectQueryNode.is(body) || !body.from) {
        throw new Error("not a select");
      }
      const final = FinalTableNode.create(body.from.froms[0]) as unknown;
      const finalBody: SelectQueryNode = {
        ...body,
        from: FromNode.create([final as OperationNode]),
      };
      const withFinal = {
        ...node,
        with: WithNode.create(
          CommonTableExpressionNode.create(cte.name, finalBody),
        ),
      };
      const check = () =>
        new CteNamePlugin().transformQuery({
          node: withFinal,
          queryId: createQueryId(),
        });
      expect(check).toThrow(UnscopedRelationError);
      expect(check).toThrow(
        `"a" is neither a registry table nor a CTE in scope`,
      );
    });

    it.each(["traces ", "default.recent"])(
      "rejects the CTE name %j, which is not a plain identifier",
      (name) => {
        // The compiler writes a CTE name verbatim, so `traces ` would reach
        // ClickHouse as `traces` while the passes read `traces` as the table.
        expect(() =>
          compile(
            db
              .with(name, (qb) =>
                qb
                  .selectFrom("scores")
                  .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
                  .select("trace_id"),
              )
              .selectFrom("scores")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select("id"),
          ),
        ).toThrow("is not a plain identifier");
      },
    );

    it("accepts a nested WITH that reuses the name of the CTE whose body it is in", () => {
      // Inside its own body `a` is not in scope, so the nested `a` is the
      // only `a` the body can read.
      const query = loose
        .with("a", () =>
          loose
            .with("a", (qb) =>
              qb
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("id"),
            )
            .selectFrom("a")
            .select("id"),
        )
        .selectFrom("a")
        .select("id");
      expect(() => checkNames(query)).not.toThrow();
      expect(compile(query)).toBe(
        "with a as (with a as (select id from traces where traces.project_id = {p1:String}) select id from a) select id from a",
      );
    });

    it("accepts reads of an earlier sibling, an enclosing CTE and a CTE of the body's own WITH", () => {
      const query = db
        .with("x", (qb) =>
          qb
            .selectFrom("traces")
            .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
            .select("id"),
        )
        .with("y", (qb) =>
          qb
            .selectFrom("x")
            .select("id")
            .where(
              "id",
              "in",
              qb
                .with("z", (inner) => inner.selectFrom("x").select("id"))
                .selectFrom("z")
                .select("id"),
            ),
        )
        .selectFrom("y")
        .select("id");
      expect(() => checkNames(query)).not.toThrow();
      expect(compile(query)).toBe(
        "with x as (select id from traces where traces.project_id = {p1:String}), y as (select id from x where id in (with z as (select id from x) select id from z)) select id from y",
      );
    });

    it("rejects a schema-qualified read, even of a registry table", () => {
      // The registry describes `traces`, not `default.traces` or
      // `otherdb.traces`; the read is in a CTE body, so the walk reaches it.
      const build = () =>
        checkNames(
          db
            .with("a", (qb) =>
              qb
                .withSchema("otherdb")
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("id"),
            )
            .selectFrom("a")
            .select("id"),
        );
      expect(build).toThrow(UnscopedRelationError);
      expect(build).toThrow(`"otherdb.traces" is schema-qualified`);
    });

    // Only tenancy runs here, so the unregistered `a` reaches the compiler,
    // which must not guess its column types. No name reads `a`, so only the
    // compiler's check of each select's relations can throw.
    it.each([
      [
        "compileQuery",
        (compiler: ClickHouseQueryCompiler, node: SelectQueryNode) =>
          compiler.compileQuery(node, createQueryId()),
      ],
      [
        "compileCondition",
        (compiler: ClickHouseQueryCompiler, node: SelectQueryNode) =>
          compiler.compileCondition(node),
      ],
    ])(
      "has %s reject a table outside the registry that skipped the CTE check",
      (_, compileWith) => {
        const node = loose
          .selectFrom("a")
          .select(literal(1).as("one"))
          .where(literal(1), "=", literal(1))
          .toOperationNode();
        const stamped = new TenancyInjectionPlugin(projectId).transformQuery({
          node,
          queryId: createQueryId(),
        });
        if (!SelectQueryNode.is(stamped)) throw new Error("not a select");
        const check = () => compileWith(new ClickHouseQueryCompiler(), stamped);
        expect(check).toThrow(UnscopedRelationError);
        expect(check).toThrow(`"a" is not a registry table`);
      },
    );

    it("accepts a CTE named like an Object prototype key", () => {
      // The dedup pass's registry lookup must not find
      // `Object.prototype.constructor` for it.
      expect(
        compile(
          db
            .with("constructor", (qb) =>
              qb
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("id"),
            )
            .selectFrom("constructor")
            .select("id"),
        ),
      ).toBe(
        "with constructor as (select id from traces where traces.project_id = {p1:String}) select id from constructor",
      );
    });

    it("does not count a column qualifier as a read", () => {
      // `b.id` qualifies a column of the alias `b`; the body reads `traces`.
      expect(
        compile(
          loose
            .with("a", (qb) =>
              qb
                .selectFrom("traces as b")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("b.id"),
            )
            .with("b", (qb) =>
              qb
                .selectFrom("traces")
                .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
                .select("id"),
            )
            .selectFrom("a")
            .select("id"),
        ),
      ).toBe(
        "with a as (select b.id from traces as b where b.project_id = {p1:String}), b as (select id from traces where traces.project_id = {p1:String}) select id from a",
      );
    });

    it("rejects a CTE body written as raw SQL that reads a relation", () => {
      expect(() =>
        compile(
          db
            .with("a", () => sql<{ id: string }>`select id from traces`)
            .selectFrom("a")
            .select("id"),
        ),
      ).toThrow(UnscopedRelationError);
    });
  });
});

describe("ARRAY JOIN and LIMIT BY nodes", () => {
  it("attaches a real ArrayJoinNode, not a RawNode", () => {
    const qb = getClickhouseKysely()
      .selectFrom("observations")
      .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
      .select("environment")
      .where("project_id", "=", "proj-1")
      .$call(
        arrayJoin((eb) => ({
          cost_key: mapKeys(eb.ref("cost_details")),
          cost: mapValues(eb.ref("cost_details")),
        })),
      );

    const node = qb
      .withPlugin(new TenancyInjectionPlugin(projectId))
      .toOperationNode();
    expect(isClickHouseSelectQueryNode(node)).toBe(true);
    if (!isClickHouseSelectQueryNode(node)) return;
    expect(node.arrayJoins).toHaveLength(1);
    const arrayJoinNode = node.arrayJoins![0];
    expect(ArrayJoinNode.is(arrayJoinNode)).toBe(true);
    expect(arrayJoinNode.items).toHaveLength(2);
    expect(arrayJoinNode.items[0].expression.kind).toBe("FunctionNode");
    expect(arrayJoinNode.items[0].alias.kind).toBe("IdentifierNode");
    expect(JSON.stringify(node)).not.toMatch(/"kind":"RawNode"/);
  });

  it("emits ARRAY JOIN from the node, not a string splice", () => {
    const qb = getClickhouseKysely()
      .selectFrom("observations")
      .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
      .select("environment")
      .where("project_id", "=", "proj-1")
      .$call(
        arrayJoin((eb) => ({ cost_key: mapKeys(eb.ref("cost_details")) })),
      );

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled.toLowerCase()).toContain("array join");
    expect(compiled.toLowerCase()).toContain(
      "mapkeys(cost_details) as cost_key",
    );
  });

  it("attaches a real LimitByNode", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events")
      .select("span_id")
      .where("project_id", "=", "proj-1")
      .$call(
        limitBy({
          count: 1,
          columns: (eb) => [eb.ref("span_id"), eb.ref("project_id")],
        }),
      );

    const node = qb
      .withPlugin(new TenancyInjectionPlugin(projectId))
      .toOperationNode();
    expect(isClickHouseSelectQueryNode(node)).toBe(true);
    if (!isClickHouseSelectQueryNode(node)) return;
    expect(node.limitBy).toBeDefined();
    expect(LimitByNode.is(node.limitBy!)).toBe(true);
    expect(node.limitBy!.columns).toHaveLength(2);
    expect(node.limitBy!.count.kind).toBe("ValueNode");
  });

  it("emits the ARRAY JOIN variant", () => {
    const qb = getClickhouseKysely()
      .selectFrom("observations")
      .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
      .select("environment")
      .$call(
        arrayJoin(
          (eb) => ({ cost_key: mapKeys(eb.ref("cost_details")) }),
          "left",
        ),
      );

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled.toLowerCase()).toContain(
      "left array join mapkeys(cost_details) as cost_key",
    );
  });

  it("emits the LIMIT BY count", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events")
      .select("span_id")
      .$call(limitBy({ count: 2, columns: (eb) => [eb.ref("span_id")] }));

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled.toLowerCase()).toContain("limit 2 by span_id");
  });

  it("emits LIMIT BY before a plain LIMIT", () => {
    const qb = getClickhouseKysely()
      .selectFrom("events")
      .select("span_id")
      .where("project_id", "=", "proj-1")
      .limit(50)
      .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("span_id")] }));

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    const lower = compiled.toLowerCase();
    expect(lower).toContain("limit ");
    expect(lower).toContain(" by ");
    expect(lower.indexOf(" by ")).toBeLessThan(lower.lastIndexOf("limit"));
  });

  it("wraps the scores FROM table in a FinalTableNode", () => {
    const qb = getClickhouseKysely()
      .selectFrom("scores as s")
      .select("s.id")
      .$call(dedup(["scores"], "final"));

    const node = qb
      .withPlugin(new DedupLoweringPlugin())
      .withPlugin(new TenancyInjectionPlugin(projectId))
      .toOperationNode();
    expect(node.kind).toBe("SelectQueryNode");
    const from = (node as { from?: { froms?: Array<{ kind: string }> } }).from
      ?.froms?.[0];
    expect(from).toBeDefined();
    expect(FinalTableNode.is(from!)).toBe(true);
  });

  it("emits FINAL after the scores table expression", () => {
    const qb = getClickhouseKysely()
      .selectFrom("scores as s")
      .select("s.id")
      .$call(dedup(["scores"], "final"));

    const { sql: compiled } = compileClickhouseQuery(qb, projectId);
    expect(compiled.toLowerCase()).toMatch(/from scores as s final/);
    expect(compiled.toLowerCase()).not.toMatch(/from scores as s,/);
  });
});

// ClickHouse reads `t.project_id` from an expression aliased `t`, or from a
// column `t` of the relation, before it reads relation `t`. A shadowing name
// would turn the injected tenancy predicate into a read of that expression.
describe("names that shadow a relation", () => {
  const db = getClickhouseKysely();
  // A value whose `project_id` field always equals the bound project.
  const eb = expressionBuilder<ClickHouseDatabase, never>();
  const fakeScope = () =>
    eb.fn("CAST", [
      eb.fn("tuple", [eb.val(projectId)]),
      literal("Tuple(project_id String)"),
    ]);
  const check = (query: { toOperationNode(): OperationNode }) => () =>
    new NameShadowingPlugin().transformQuery({
      node: query.toOperationNode() as SelectQueryNode,
      queryId: createQueryId(),
    });

  it.each([
    [
      "a select alias named like the FROM alias",
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select([fakeScope().as("t"), "t.id"]),
    ],
    [
      "a select alias named like an unaliased FROM table",
      db
        .selectFrom("scores")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select([fakeScope().as("scores")]),
    ],
    [
      "a select alias named like a JOIN alias",
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
        .innerJoin("scores as s", "s.trace_id", "t.id")
        .select([fakeScope().as("s")]),
    ],
    [
      "an alias inside WHERE",
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select("t.id")
        .where((eb) =>
          eb(
            eb.fn("tupleElement", [
              fakeScope().as("t") as never,
              literal("project_id"),
            ]),
            "=",
            projectId,
          ),
        ),
    ],
    [
      "an ARRAY JOIN alias",
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select("t.id")
        .$call(
          arrayJoin((eb) => ({
            t: eb.fn<unknown[]>("array", [fakeScope()]),
          })),
        ),
    ],
    [
      "a lambda parameter",
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select((eb) =>
          arrayMap((v) => v, [mapKeys(eb.ref("s.metadata"))], {
            params: ["s"],
          }).as("k"),
        ),
    ],
    [
      "an alias in a subquery named like the outer relation",
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select((eb) => [
          eb
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select(fakeScope().as("t"))
            .limit(1)
            .as("x"),
        ]),
    ],
    [
      "an alias in a CTE body named like its own relation",
      db
        .with("x", (qb) =>
          qb
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select([fakeScope().as("s"), "s.value"]),
        )
        .selectFrom("x")
        .select("x.value"),
    ],
    [
      "an sql.ref lambda parameter",
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select(
          new ExpressionWrapper(
            BinaryOperationNode.create(
              sql.ref("t").toOperationNode(),
              OperatorNode.create("->"),
              ValueNode.createImmediate(1),
            ),
          ).as("f"),
        ),
    ],
    [
      "a select alias named like a CTE",
      db
        .with("x", (qb) =>
          qb
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("s.value"),
        )
        .selectFrom("x")
        .select([fakeScope().as("x")]),
    ],
  ])("rejects %s", (_shape, query) => {
    expect(check(query)).toThrow(UnscopedRelationError);
    expect(check(query)).toThrow("names both a relation and an expression");
  });

  it("rejects a FROM alias named like a column", () => {
    const query = db
      .selectFrom("traces as metadata")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("metadata.id");
    expect(check(query)).toThrow(
      'FROM/JOIN alias "metadata" is also a column name',
    );
  });

  it("accepts aliases that name no relation", () => {
    const query = db
      .with("x", (qb) =>
        qb
          .selectFrom("scores as s")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .select("s.value as v"),
      )
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .innerJoin("x", "x.v", "t.id")
      .select([fakeScope().as("scope"), "t.id as id"]);
    expect(check(query)).not.toThrow();
  });
});

describe("query roots", () => {
  const db = getClickhouseKysely();

  it("rejects a delete, which the passes do not scope", () => {
    const query = db.deleteFrom("traces").where("id", "=", "x");
    expect(() =>
      // @ts-expect-error - only select builders are ClickhouseCompilable
      compileClickhouseQuery(query, projectId),
    ).toThrow("Only select queries compile");
  });
});

// ClickHouse binds an unqualified column of a SELECT with several relations to
// the left-most one that has it, without an ambiguity error.
describe("bare columns in a SELECT with several relations", () => {
  const db = getClickhouseKysely();
  const tracesWithScores = () =>
    db
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces", "scores"], TEST_FIXTURE_REASON))
      .innerJoin("scores as s", (join) =>
        join.onRef("s.trace_id", "=", "t.id"),
      );

  it.each([
    [
      "an unqualified column",
      () =>
        tracesWithScores().select("t.id").where("timestamp", ">", new Date(0)),
      /Column "timestamp" is unqualified/,
    ],
    [
      "a select alias read inside its own expression",
      () =>
        tracesWithScores().select((eb) =>
          eb.fn.max("timestamp").as("timestamp"),
        ),
      /Column "timestamp" is unqualified/,
    ],
    [
      "an ARRAY JOIN alias read inside its own expression",
      () =>
        tracesWithScores()
          .select("t.id")
          .$call(
            arrayJoin((eb) => ({ metadata: mapKeys(eb.ref("metadata")) })),
          ),
      /Column "metadata" is unqualified/,
    ],
    [
      "a subcolumn of an unqualified column",
      () => tracesWithScores().select(sql.ref("metadata.keys").as("k")),
      /Qualifier "metadata" names no relation/,
    ],
    [
      "a tuple element of an unqualified column",
      () => tracesWithScores().select(sql.ref("metadata.1").as("k")),
      /Qualifier "metadata" names no relation/,
    ],
    [
      "a select alias's tuple element read inside its own expression",
      () => tracesWithScores().select(sql.ref("k.1").as("k")),
      /Qualifier "k" names no relation/,
    ],
    [
      "an enclosing select's alias",
      () =>
        db
          .selectFrom("traces as o")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select((eb) => [
            eb.ref("o.name").as("n"),
            tracesWithScores().select(sql.ref("n").as("x")).as("y"),
          ]),
      /Column "n" is unqualified/,
    ],
    [
      "a tuple element of an enclosing select's alias",
      () =>
        db
          .selectFrom("traces as o")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select((eb) => [
            eb.ref("o.tags").as("n"),
            tracesWithScores().select(sql.ref("n.1").as("x")).as("y"),
          ]),
      /Qualifier "n" names no relation/,
    ],
    [
      "an unqualified grouping set key",
      () =>
        tracesWithScores()
          .select("t.id")
          .groupBy((eb) => [
            groupingSets([[eb.ref("t.id"), eb.ref("name")], [eb.ref("t.id")]]),
          ]),
      /Column "name" is unqualified/,
    ],
    [
      "an unqualified column named like an enclosing lambda's parameter",
      () =>
        db
          .selectFrom("traces as o")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select((eb) =>
            arrayMap(
              (name) => eb(name, "in", tracesWithScores().select("name")),
              [eb.ref("o.tags")],
              { params: ["name"] },
            ).as("hits"),
          ),
      /Column "name" is unqualified/,
    ],
  ])("rejects %s", (_, build, error) => {
    expect(() => compileClickhouseQuery(build(), projectId)).toThrow(error);
  });

  it("accepts output aliases, lambda parameters and a single-relation subquery", () => {
    const qb = tracesWithScores()
      .select((eb) => [eb.fn.max("s.value").as("top")])
      .where((eb) =>
        eb.and([
          mapExists((k) => eb(k, "=", "env"), eb.ref("s.metadata")),
          eb(
            "t.id",
            "in",
            db
              .selectFrom("observations")
              .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
              .select("trace_id"),
          ),
        ]),
      )
      .groupBy("t.id")
      .orderBy("top", "desc");

    expect(() => compileClickhouseQuery(qb, projectId)).not.toThrow();
  });
});

describe("qualifiers in a SELECT with one relation", () => {
  const db = getClickhouseKysely();

  it("rejects a relation the query did not join", () => {
    const qb = db
      .selectFrom("scores")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .select(sql.ref("zz.name").as("n"));
    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(
      /Qualifier "zz" names no relation, registry column/,
    );
  });

  it("accepts a subcolumn of its relation's column", () => {
    const qb = db
      .selectFrom("scores")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .select(sql.ref("metadata.keys").as("k"));
    expect(() => compileClickhouseQuery(qb, projectId)).not.toThrow();
  });
});

describe("names the compiler writes verbatim", () => {
  const db = getClickhouseKysely();

  it.each(["columns ", "tuple(s.comment), length", "default.f"])(
    "rejects the function name %j",
    (name) => {
      const eb = expressionBuilder<ClickHouseDatabase, "scores">();
      const compile =
        (expression: { toOperationNode(): OperationNode }) => () =>
          new ClickHouseQueryCompiler().compileExpression(
            expression.toOperationNode(),
          );
      expect(compile(eb.fn<string>(name, [eb.val("x")]))).toThrow(
        `Function name "${name}" is not a plain identifier`,
      );
      expect(compile(eb.fn.agg<string>(name, [eb.val("x")]))).toThrow(
        `Aggregate function name "${name}" is not a plain identifier`,
      );
    },
  );

  // Identifiers are written unquoted, so a name that is not a plain identifier
  // is raw SQL: the select alias `x from scores --` emits
  // `select s.id as x from scores -- from scores as s where project_id = …`,
  // which comments out the tenancy predicate.
  it.each([
    [
      "select alias",
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select((eb) => eb.ref("s.id").as("x from scores --")),
    ],
    [
      "table alias",
      db
        .selectFrom("scores as s --")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select("s --.id"),
    ],
    [
      "subquery alias",
      db
        .selectFrom(
          db
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("s.id")
            .as("sub, t"),
        )
        .select("sub, t.id"),
    ],
    [
      "CTE name",
      db
        .with("c --", (qb) =>
          qb
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("s.id"),
        )
        .selectFrom("c --")
        .select("id"),
    ],
    [
      "sql.ref column",
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select(sql.ref<string>("s.id from scores --").as("x")),
    ],
    [
      "sql.ref star",
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select(sql.ref<string>("s.*").as("x")),
    ],
    // An index only reads a tuple element after a qualifier; alone, `1` would
    // compile to the literal 1 instead of a column.
    [
      "sql.ref unqualified tuple index",
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select(sql.ref<string>("1").as("x")),
    ],
    // Tuple indexes start at 1; ClickHouse rejects `s.0`.
    [
      "sql.ref zero tuple index",
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select(sql.ref<string>("s.0").as("x")),
    ],
    // Only a whole integer is a tuple index; text after it is raw SQL.
    [
      "sql.ref tuple index followed by text",
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select(sql.ref<string>("s.1 from scores --").as("x")),
    ],
    [
      "array join alias",
      db
        .selectFrom("observations")
        .$call(withoutDedup(["observations"], TEST_FIXTURE_REASON))
        .select("environment")
        .$call(
          arrayJoin((eb) => ({
            "cost_key --": mapKeys(eb.ref("cost_details")),
          })),
        ),
    ],
    [
      "tuple subcolumn field",
      db
        .$extendTables<{
          events: {
            skills_available: Array<{ "skillName from x --": string }>;
          };
        }>()
        .selectFrom("events as e")
        .select((eb) =>
          tupleArrayField(
            eb.ref("e.skills_available"),
            "skillName from x --",
          ).as("x"),
        ),
    ],
  ])("rejects a non-plain identifier in a %s", (_kind, qb) => {
    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(
      QueryCompileError,
    );
    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(
      /not a plain identifier/,
    );
  });

  // Unquoted, `group by all` / `limit 1 by all` is ClickHouse's ALL keyword
  // (every non-aggregate output), not the alias.
  it.each(["all", "ALL"])("rejects the identifier %s", (name) => {
    const qb = db
      .selectFrom("scores as s")
      .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
      .select((eb) => [eb.ref("s.name").as(name), eb.fn.countAll().as("n")])
      .groupBy(aliasRef(name));
    expect(() => compileClickhouseQuery(qb, projectId)).toThrow(
      `Identifier "${name}" is rejected`,
    );
  });

  describe("quotedOutputAliases", () => {
    const quoted = { quotedOutputAliases: true };
    const outputs = (...names: string[]) =>
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select((eb) => names.map((name) => eb.ref("s.id").as(name)));

    it("quotes and escapes a non-plain or `all` root output alias, and leaves a plain one", () => {
      const { sql: compiled } = compileClickhouseQuery(
        outputs(
          "we`ird\\name",
          "Answer Relevance",
          "x from scores --",
          "all",
          "id",
        ),
        projectId,
        "p",
        quoted,
      );
      expect(compiled).toContain(
        "select s.id as `we\\`ird\\\\name`, s.id as `Answer Relevance`, s.id as `x from scores --`, s.id as `all`, s.id as id from scores as s",
      );
    });

    // The quoting check: a name ClickHouse cannot take as a column.
    it.each([
      ["empty", ""],
      ["NUL", "a\0b"],
    ])("rejects an %s root output alias", (_kind, name) => {
      expect(() =>
        compileClickhouseQuery(outputs(name), projectId, "p", quoted),
      ).toThrow("An output alias must be non-empty and hold no NUL byte.");
    });

    // Only the root select list: every other name stays plain.
    it.each([
      [
        "subquery select alias",
        db
          .selectFrom(
            db
              .selectFrom("scores as s")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select((eb) => eb.ref("s.id").as("a b"))
              .as("sub"),
          )
          .selectAll(),
      ],
      [
        "CTE select alias",
        db
          .with("c", (qb) =>
            qb
              .selectFrom("scores as s")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select((eb) => eb.ref("s.id").as("a b")),
          )
          .selectFrom("c")
          .selectAll(),
      ],
      // The root operand's `a b` is quoted; the second operand's is not.
      [
        "union operand alias",
        db
          .selectFrom("scores as s")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .select((eb) => eb.ref("s.id").as("a b"))
          .unionAll(
            db
              .selectFrom("scores as s")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select((eb) => eb.ref("s.id").as("a b")),
          ),
      ],
      [
        "scalar subquery alias in a root select item",
        db
          .selectFrom("scores as s")
          .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
          .select((eb) =>
            eb
              .selectFrom("scores as t")
              .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
              .select((inner) => inner.ref("t.id").as("a b"))
              .limit(1)
              .as("first"),
          ),
      ],
    ])("keeps the plain-name check on a %s", (_kind, qb) => {
      expect(() => compileClickhouseQuery(qb, projectId, "p", quoted)).toThrow(
        /not a plain identifier/,
      );
    });
  });

  it("writes a positive integer after a qualifier as a tuple element", () => {
    const { sql: compiled } = compileClickhouseQuery(
      db
        .selectFrom("scores as s")
        .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
        .select(sql.ref<string>("s.1").as("x")),
      projectId,
    );
    expect(compiled).toContain("select s.1 as x from scores as s");
  });

  // ClickHouse parses only a string literal after `collate`, which Kysely
  // does not emit.
  it.each(["en", "'en', s.comment"])(
    "rejects the collation %j",
    (collation) => {
      expect(() =>
        compileClickhouseQuery(
          db
            .selectFrom("scores as s")
            .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
            .select("s.id")
            .orderBy("s.name", (ob) => ob.collate(collation)),
          projectId,
        ),
      ).toThrow(QueryCompileError);
    },
  );
});
