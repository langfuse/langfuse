// Pins the SQL `dedup(…, "latest")` lowers to, alone and with every pass.

import { AndNode, createQueryId, OrNode, WhereNode } from "kysely";
import { assert, describe, expect, it } from "vitest";

import { compileClickhouseQuery, type ClickhouseCompilable } from "./compile";
import { DedupLoweringPlugin } from "./dedup";
import { getClickhouseKysely } from "./dialect";
import { dedup, withoutDedup } from "./extensions";
import {
  isClickHouseSelectQueryNode,
  type ClickHouseSelectQueryNode,
} from "./nodes";
import { applyPassOnly, renderPassOutput } from "./__tests__/passHarness";
import { DEDUP_SPECS, TABLE_COLUMN_TYPES } from "./schema";
import { TEST_FIXTURE_REASON } from "./__tests__/testFixtureReason";

const db = () => getClickhouseKysely();

/** SQL of `query` after the lowering pass alone, no tenancy scope. */
function lowered(query: ClickhouseCompilable): string {
  return renderPassOutput(applyPassOnly(query, new DedupLoweringPlugin())).sql;
}

/** `<q>.<column>, …` over every column `schema.ts` declares for `table`. */
function columns(q: string, table: string): string {
  return Object.keys(TABLE_COLUMN_TYPES[table])
    .map((name) => `${q}.${name}`)
    .join(", ");
}

/** `select <q>.<column>, … from <from> where <key> in (<seek>) order by … limit 1 by <key>`. */
function scoresLatest(q: string, seekWhere: string): string {
  const key = `toDate(${q}.timestamp), ${q}.name, ${q}.id`;
  const where = seekWhere === "" ? "" : ` where ${seekWhere}`;
  const from = q === "scores" ? "scores" : `scores as ${q}`;
  return `(select ${columns(q, "scores")} from ${from} where (${key}) in (select distinct toDate(${q}.timestamp) as key_1, ${q}.name, ${q}.id from ${from}${where}) order by ${q}.event_ts desc limit 1 by ${key}) as ${q}`;
}

describe("dedup lowering alone", () => {
  it("wraps a FROM item and copies its own conjuncts into the seek", () => {
    expect(
      lowered(
        db()
          .selectFrom("scores as s")
          .$call(dedup(["scores"], "latest"))
          .select("s.id")
          .where("s.value", ">", 1)
          .where("s.name", "=", "a"),
      ),
    ).toBe(
      `select s.id from ${scoresLatest("s", "s.value > {p1:Float64} and s.name = {p2:String}")} where s.value > {p1:Float64} and s.name = {p2:String}`,
    );
  });

  it("aliases an unaliased table as its name", () => {
    expect(
      lowered(
        db()
          .selectFrom("scores")
          .$call(dedup(["scores"], "latest"))
          .select("scores.id")
          .where("scores.value", ">", 1),
      ),
    ).toBe(
      `select scores.id from ${scoresLatest("scores", "scores.value > {p1:Float64}")} where scores.value > {p1:Float64}`,
    );
  });

  it("keys a single-table key by its declared items", () => {
    expect(
      lowered(
        db()
          .selectFrom("traces as t")
          .$call(dedup(["traces"], "latest"))
          .select("t.id"),
      ),
    ).toBe(
      `select t.id from (select ${columns("t", "traces")} from traces as t where (toDate(t.timestamp), t.id) in (select distinct toDate(t.timestamp) as key_1, t.id from traces as t) order by t.event_ts desc limit 1 by toDate(t.timestamp), t.id) as t`,
    );
  });

  // `s.trace_id = t.id` and `t.name` read another relation.
  it("copies no conjunct that reads another relation", () => {
    expect(
      lowered(
        db()
          .selectFrom("traces as t")
          .innerJoin("scores as s", (join) =>
            join.onRef("s.trace_id", "=", "t.id").on("s.name", "=", "a"),
          )
          .$call(dedup(["scores"], "latest"))
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select("s.id")
          .where("t.name", "=", "x"),
      ),
    ).toBe(
      `select s.id from traces as t inner join ${scoresLatest("s", "s.name = {p1:String}")} on s.trace_id = t.id and s.name = {p1:String} where t.name = {p2:String}`,
    );
  });

  // A bare name can bind to a select alias, which the seek does not have.
  it("copies no conjunct with a bare name", () => {
    expect(
      lowered(
        db()
          .selectFrom("scores as s")
          .$call(dedup(["scores"], "latest"))
          .select("s.id")
          .where("value", ">", 1),
      ),
    ).toBe(
      `select s.id from ${scoresLatest("s", "")} where value > {p1:Float64}`,
    );
  });

  // Inside the subquery `s` is its own `scores as s`; correlated, it would
  // be the wrapped item's.
  it("copies no conjunct with a subquery", () => {
    expect(
      lowered(
        db()
          .selectFrom("scores as s")
          .$call(dedup(["scores"], "latest"))
          .select("s.id")
          .where("s.trace_id", "in", (eb) =>
            eb.selectFrom("scores as s").select("s.trace_id"),
          ),
      ),
    ).toBe(
      `select s.id from ${scoresLatest("s", "")} where s.trace_id in (select s.trace_id from scores as s)`,
    );
  });

  // `a and b or c` reads `(a and b) or c`: one conjunct, copied whole.
  it("keeps an AND that compiles flat around an OR whole", () => {
    const node: ClickHouseSelectQueryNode = db()
      .selectFrom("scores as s")
      .$call(dedup(["scores"], "latest"))
      .select("s.id")
      .where("s.value", ">", 1)
      .where("s.name", "=", "a")
      .where("s.name", "=", "b")
      .toOperationNode();
    const where = node.where?.where;
    assert(where && AndNode.is(where) && AndNode.is(where.left));
    const flat: ClickHouseSelectQueryNode = {
      ...node,
      where: WhereNode.create(
        AndNode.create(
          where.left.left,
          OrNode.create(where.left.right, where.right),
        ),
      ),
    };
    const out = new DedupLoweringPlugin().transformQuery({
      node: flat,
      queryId: createQueryId(),
    });
    expect(renderPassOutput(out).sql).toBe(
      `select s.id from ${scoresLatest("s", "(s.value > {p1:Float64} and s.name = {p2:String} or s.name = {p3:String})")} where s.value > {p1:Float64} and s.name = {p2:String} or s.name = {p3:String}`,
    );
  });

  it("splits a bracketed AND and keeps an OR whole", () => {
    expect(
      lowered(
        db()
          .selectFrom("scores as s")
          .$call(dedup(["scores"], "latest"))
          .select("s.id")
          .where((eb) =>
            eb.and([
              eb("s.value", ">", 1),
              eb.or([eb("s.name", "=", "a"), eb("s.name", "=", "b")]),
            ]),
          ),
      ),
    ).toBe(
      `select s.id from ${scoresLatest("s", "s.value > {p1:Float64} and (s.name = {p2:String} or s.name = {p3:String})")} where (s.value > {p1:Float64} and (s.name = {p2:String} or s.name = {p3:String}))`,
    );
  });

  // A WHERE conjunct can hold on the defaults of a null-extended row, so it
  // narrows the seek only of an item no join null-extends.
  // The join methods differ only in join type, so `innerJoin` stands in for
  // the types of all four.
  describe("seek-safe conjuncts per join type", () => {
    const joined = (
      join: "innerJoin" | "leftJoin" | "rightJoin" | "fullJoin",
    ) =>
      db()
        .selectFrom("traces as t")
        [join as "innerJoin"]("scores as s", (on) =>
          on.onRef("s.trace_id", "=", "t.id").on("s.name", "=", "a"),
        )
        .$call(dedup(["scores"], "latest"))
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select("s.id")
        .where("s.value", ">", 1);

    it.each([
      ["inner", "innerJoin", "s.value > {p1:Float64} and s.name = {p2:String}"],
      ["left", "leftJoin", "s.name = {p1:String}"],
      ["right", "rightJoin", "s.value > {p1:Float64}"],
      ["full", "fullJoin", ""],
    ] as const)("a %s join item", (_name, join, seek) => {
      const sql = lowered(joined(join));
      const seekWhere = seek === "" ? "" : ` where ${seek}`;
      expect(sql).toContain(
        `from scores as s${seekWhere}) order by s.event_ts desc`,
      );
    });

    it.each([
      ["inner", "innerJoin", "s.value > {p1:Float64}"],
      ["left", "leftJoin", "s.value > {p1:Float64}"],
      ["right", "rightJoin", ""],
      ["full", "fullJoin", ""],
    ] as const)("a FROM item under a later %s join", (_name, join, seek) => {
      const sql = lowered(
        db()
          .selectFrom("scores as s")
          [join as "innerJoin"]("traces as t", (on) =>
            on.onRef("t.id", "=", "s.trace_id"),
          )
          .$call(dedup(["scores"], "latest"))
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select("s.id")
          .where("s.value", ">", 1),
      );
      const seekWhere = seek === "" ? "" : ` where ${seek}`;
      expect(sql).toContain(
        `from scores as s${seekWhere}) order by s.event_ts desc`,
      );
    });
  });

  it("consumes the final and latest entries and keeps the others", () => {
    const node = applyPassOnly(
      db()
        .selectFrom("traces as t")
        .innerJoin("scores as s", (join) =>
          join.onRef("s.trace_id", "=", "t.id"),
        )
        .innerJoin("observations as o", (join) =>
          join.onRef("o.trace_id", "=", "t.id"),
        )
        .$call(dedup(["scores"], "latest"))
        .$call(dedup(["observations"], "final"))
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select("s.id"),
      new DedupLoweringPlugin(),
    );
    assert(isClickHouseSelectQueryNode(node));
    expect(node.dedup?.entries).toEqual([
      { table: "traces", mode: "none", reason: TEST_FIXTURE_REASON },
    ]);
  });

  // Each select lowers its own entries, however deeply it is nested.
  it("lowers the entries of a CTE body and a FROM subquery", () => {
    const sql = lowered(
      db()
        .with("x", (qb) =>
          qb
            .selectFrom("scores as s")
            .$call(dedup(["scores"], "final"))
            .select("s.trace_id"),
        )
        .selectFrom((eb) =>
          eb
            .selectFrom("traces as t")
            .$call(dedup(["traces"], "latest"))
            .select("t.id")
            .where("t.name", "=", "a")
            .as("sub"),
        )
        .innerJoin("x", (join) => join.onRef("x.trace_id", "=", "sub.id"))
        .select("sub.id"),
    );
    expect(sql).toContain("from scores as s final");
    expect(sql).toContain(
      "where (toDate(t.timestamp), t.id) in (select distinct toDate(t.timestamp) as key_1, t.id from traces as t where t.name = {p1:String})",
    );
  });

  // Only a pass run alone gets here: dedupChoice.ts rejects it first.
  it("throws on a latest entry over a table that declares no latest key", () => {
    const registry = DEDUP_SPECS.scores;
    DEDUP_SPECS.scores = { strategy: "perRead" };
    try {
      expect(() =>
        lowered(
          db()
            .selectFrom("scores as s")
            .$call(dedup(["scores"], "latest"))
            .select("s.id"),
        ),
      ).toThrow('dedup(["scores"], "latest") names a table with no latest key');
    } finally {
      DEDUP_SPECS.scores = registry;
    }
  });
});

describe("dedup lowering with every compile pass", () => {
  // Tenancy runs after the lowering, so both generated selects are scoped:
  // another project's newer version of a shared key cannot hide this
  // project's row.
  it("scopes the wrap and the seek to the project", () => {
    expect(
      compileClickhouseQuery(
        db()
          .selectFrom("scores as s")
          .$call(dedup(["scores"], "latest"))
          .select("s.id")
          .where("s.value", ">", 1),
        "proj-1",
      ).sql,
    ).toBe(
      `select s.id from (select ${columns("s", "scores")} from scores as s where s.project_id = {p1:String} and (toDate(s.timestamp), s.name, s.id) in (select distinct toDate(s.timestamp) as key_1, s.name, s.id from scores as s where s.project_id = {p1:String} and s.value > {p2:Float64}) order by s.event_ts desc limit 1 by toDate(s.timestamp), s.name, s.id) as s where s.value > {p2:Float64}`,
    );
  });

  // An execution's cost sums every summary row it wrote, re-written ones too.
  it("compiles a Topics cost sum unwrapped, with column-typed binds", () => {
    const query = getClickhouseKysely()
      .selectFrom("topic_facet_summaries as s")
      .$call(withoutDedup(["topic_facet_summaries"], TEST_FIXTURE_REASON))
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
