// The dedup-choice pass alone: every relation slot a perRead table can sit
// in, every way to state its dedup, and each withoutDedup misuse.

import { describe, expect, it } from "vitest";

import {
  compileClickhouseCondition,
  compileClickhouseQuery,
  type ClickhouseCompilable,
} from "./compile";
import { DedupChoicePlugin } from "./dedupChoice";
import { getClickhouseKysely } from "./dialect";
import { limitBy, useFinal, withoutDedup } from "./extensions";
import { applyPassOnly } from "./__tests__/passHarness";
import { DEDUP_SPECS, type PerReadDedupTable } from "./schema";

/** The registry declarations, restored after a test redeclares a table. */
const REGISTRY_SPECS = { ...DEDUP_SPECS };

const projectId = "project-1";
const reason = "test fixture";
const db = () => getClickhouseKysely();
const check = (query: ClickhouseCompilable) => () =>
  applyPassOnly(query, new DedupChoicePlugin());

const isPerRead = (table: string): table is PerReadDedupTable =>
  REGISTRY_SPECS[table]?.strategy === "perRead";

const PER_READ_TABLES = Object.keys(REGISTRY_SPECS).filter(isPerRead);

describe("dedup choice: stated reads compile", () => {
  it.each([
    [
      "a LIMIT BY on a select reading only that table",
      db()
        .selectFrom("scores as s")
        .orderBy("s.event_ts", "desc")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.id")] }))
        .select("s.id"),
    ],
    [
      "a LIMIT 1 BY over the second key of a table, and another column",
      db()
        .selectFrom("topic_assignments")
        .orderBy("created_at", "desc")
        .orderBy("trace_id")
        .$call(
          limitBy({
            count: 1,
            columns: (eb) => [
              eb.ref("facet_id"),
              eb.ref("rule_id"),
              eb.ref("trace_id"),
              eb.ref("environment"),
            ],
          }),
        )
        .select("trace_id"),
    ],
    [
      "two withoutDedup calls, merged",
      db()
        .selectFrom("traces as t")
        .innerJoin("scores as s", (join) =>
          join.onRef("s.trace_id", "=", "t.id"),
        )
        .$call(withoutDedup(["traces"], reason))
        .$call(withoutDedup(["scores"], "another reason"))
        .select("s.id"),
    ],
    [
      "one withoutDedup entry for both items of a self-join",
      db()
        .selectFrom("traces as a")
        .innerJoin("traces as b", (join) => join.onRef("b.id", "=", "a.id"))
        .$call(withoutDedup(["traces"], reason))
        .select("a.id"),
    ],
    [
      "FINAL on one perRead table, withoutDedup on the other",
      db()
        .selectFrom("traces as t")
        .innerJoin("scores as s", (join) =>
          join.onRef("s.trace_id", "=", "t.id"),
        )
        .$call(useFinal(["scores"]))
        .$call(withoutDedup(["traces"], reason))
        .select("s.id"),
    ],
  ] as const)("%s", (_name, query) => {
    expect(check(query)).not.toThrow();
  });
});

describe("dedup choice: an unstated read throws", () => {
  const unstated = (item: string) =>
    new RegExp(`reads ${item} without stating its dedup`);

  it.each(PER_READ_TABLES)("a FROM of %s", (table) => {
    expect(
      check(
        db()
          .selectFrom(table)
          .select((eb) => eb.fn.countAll().as("n")),
      ),
    ).toThrow(unstated(table));
  });

  it("names the alias and every fix", () => {
    expect(check(db().selectFrom("scores as s").select("s.id"))).toThrow(
      /reads scores as s without stating its dedup.*useFinal\(\["scores"\]\).*LIMIT 1 BY over \(id\).*withoutDedup\(\["scores"\]/,
    );
  });

  it("an inner JOIN", () => {
    expect(
      check(
        db()
          .selectFrom("events as e")
          .innerJoin("scores as s", (join) =>
            join.onRef("s.trace_id", "=", "e.trace_id"),
          )
          .select("e.span_id"),
      ),
    ).toThrow(unstated("scores as s"));
  });

  it("the JOIN when only the FROM states its dedup", () => {
    expect(
      check(
        db()
          .selectFrom("traces as t")
          .innerJoin("scores as s", (join) =>
            join.onRef("s.trace_id", "=", "t.id"),
          )
          .$call(withoutDedup(["traces"], reason))
          .select("s.id"),
      ),
    ).toThrow(unstated("scores as s"));
  });

  // The LIMIT BY collapses the joined rows, not the table's versions.
  it("a LIMIT BY on a select with a JOIN", () => {
    expect(
      check(
        db()
          .selectFrom("scores as s")
          .innerJoin("events as e", (join) =>
            join.onRef("e.trace_id", "=", "s.trace_id"),
          )
          .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.id")] }))
          .select("s.id"),
      ),
    ).toThrow(
      /reads scores as s without stating its dedup.*LIMIT BY does not count: this select reads more than scores/,
    );
  });

  // Each LIMIT BY returns old versions of a score (scores keys: (id)).
  it.each([
    [
      "LIMIT 5 BY",
      db()
        .selectFrom("scores as s")
        .$call(limitBy({ count: 5, columns: (eb) => [eb.ref("s.id")] }))
        .select("s.id"),
      /only LIMIT 1 BY keeps one version/,
    ],
    [
      "a LIMIT BY after GROUP BY",
      db()
        .selectFrom("scores as s")
        .groupBy("s.id")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.id")] }))
        .select("s.id"),
      /grouped or DISTINCT output rows/,
    ],
    [
      "a LIMIT BY after DISTINCT",
      db()
        .selectFrom("scores as s")
        .distinct()
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.id")] }))
        .select("s.id"),
      /grouped or DISTINCT output rows/,
    ],
    [
      "a LIMIT BY over no key",
      db()
        .selectFrom("scores as s")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.name")] }))
        .select("s.id"),
      /its columns include no key of scores/,
    ],
    [
      "a LIMIT BY after DISTINCT ON",
      db()
        .selectFrom("scores as s")
        .distinctOn("s.id")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.id")] }))
        .select("s.id"),
      /grouped or DISTINCT output rows/,
    ],
    [
      "a LIMIT BY over part of a key",
      db()
        .selectFrom("topic_assignments")
        .$call(
          limitBy({
            count: 1,
            columns: (eb) => [eb.ref("facet_id"), eb.ref("trace_id")],
          }),
        )
        .select("trace_id"),
      /its columns include no key of topic_assignments/,
    ],
    [
      "a LIMIT BY over the outer select's key column",
      db()
        .selectFrom("traces as t")
        .$call(useFinal(["traces"]))
        .where("t.id", "in", (eb) =>
          eb
            .selectFrom("scores as s")
            .$call(
              limitBy({ count: 1, columns: (inner) => [inner.ref("t.id")] }),
            )
            .select("s.trace_id"),
        )
        .select("t.id"),
      /its columns include no key of scores/,
    ],
    [
      "a LIMIT 1 BY over a key with no ORDER BY",
      db()
        .selectFrom("scores as s")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.id")] }))
        .select("s.id"),
      /ORDER BY does not lead with event_ts DESC/,
    ],
    [
      "a LIMIT 1 BY over a key under ORDER BY the version ascending",
      db()
        .selectFrom("scores as s")
        .orderBy("s.event_ts", "asc")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.id")] }))
        .select("s.id"),
      /ORDER BY does not lead with event_ts DESC/,
    ],
    [
      "a LIMIT 1 BY over a key under ORDER BY another column first",
      db()
        .selectFrom("topics")
        .orderBy("name", "desc")
        .orderBy("created_at", "desc")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("id")] }))
        .select("id"),
      /ORDER BY does not lead with created_at DESC/,
    ],
  ] as const)("%s", (_name, query, why) => {
    expect(check(query)).toThrow(why);
  });

  it.each([
    [
      "a CTE body",
      db()
        .with("x", (qb) => qb.selectFrom("scores").select("id"))
        .selectFrom("x")
        .select("x.id"),
    ],
    [
      "a FROM subquery body",
      db()
        .selectFrom((eb) => eb.selectFrom("scores").select("id").as("sub"))
        .select("sub.id"),
    ],
    [
      "an IN subquery",
      db()
        .selectFrom("events as e")
        .where("e.trace_id", "in", (eb) =>
          eb.selectFrom("scores").select("trace_id"),
        )
        .select("e.span_id"),
    ],
    [
      "a scalar subquery",
      db()
        .selectFrom("events as e")
        .select((eb) =>
          eb
            .selectFrom("scores")
            .select((inner) => inner.fn.countAll().as("n"))
            .as("n"),
        ),
    ],
    [
      "a union operand",
      db()
        .selectFrom("scores")
        .$call(useFinal(["scores"]))
        .select("id")
        .unionAll(db().selectFrom("scores").select("id")),
    ],
    [
      "a CTE body read through withoutDedup on the outer select",
      db()
        .with("x", (qb) => qb.selectFrom("scores").select("id"))
        .selectFrom("x")
        .innerJoin("traces as t", (join) => join.onRef("t.id", "=", "x.id"))
        .$call(withoutDedup(["traces"], reason))
        .select("x.id"),
    ],
  ] as const)("%s", (_name, query) => {
    expect(check(query)).toThrow(unstated("scores"));
  });
});

describe("dedup choice: a withoutDedup it cannot honour throws", () => {
  it("a blank reason", () => {
    expect(
      check(
        db()
          .selectFrom("scores")
          .$call(withoutDedup(["scores"], "  "))
          .select("id"),
      ),
    ).toThrow(/withoutDedup\(\["scores"\], …\) needs a reason/);
  });

  it("a table declared limitBy", () => {
    DEDUP_SPECS.scores = {
      strategy: "limitBy",
      key: ["id"],
      version: "event_ts",
    };
    try {
      expect(
        check(
          db()
            .selectFrom("scores")
            .$call(withoutDedup(["scores"], reason))
            .select("id"),
        ),
      ).toThrow("withoutDedup names scores, whose dedup is limitBy");
    } finally {
      DEDUP_SPECS.scores = REGISTRY_SPECS.scores;
    }
  });

  // The subquery reads scores; the outer select does not.
  it("a table only a subquery reads", () => {
    expect(
      check(
        db()
          .selectFrom("events as e")
          .where("e.trace_id", "in", (eb) =>
            eb.selectFrom("scores").select("trace_id"),
          )
          .$call(withoutDedup(["scores"], reason))
          .select("e.span_id"),
      ),
    ).toThrow("withoutDedup names scores, which this select does not read");
  });

  it("a table this select also reads with FINAL", () => {
    expect(
      check(
        db()
          .selectFrom("scores")
          .$call(useFinal(["scores"]))
          .$call(withoutDedup(["scores"], reason))
          .select("id"),
      ),
    ).toThrow(
      "withoutDedup names scores, which this select also reads with FINAL",
    );
  });
});

describe("dedup choice: entry points", () => {
  it("compileClickhouseQuery rejects an unstated read and compiles a stated one", () => {
    expect(() =>
      compileClickhouseQuery(db().selectFrom("scores").select("id"), projectId),
    ).toThrow(/reads scores without stating its dedup/);
    expect(
      compileClickhouseQuery(
        db()
          .selectFrom("scores")
          .$call(withoutDedup(["scores"], reason))
          .select("id"),
        projectId,
      ).sql,
    ).toBe("select id from scores where scores.project_id = {p1:String}");
  });

  it("compileClickhouseCondition rejects an unstated read and compiles a stated one", () => {
    const scores = () => db().selectFrom("scores").where("name", "=", "x");
    expect(() => compileClickhouseCondition(scores(), projectId, "f_")).toThrow(
      /reads scores without stating its dedup/,
    );
    expect(
      compileClickhouseCondition(
        scores().$call(withoutDedup(["scores"], reason)),
        projectId,
        "f_",
      ).sql,
    ).toBe("scores.project_id = {f_1:String} and name = {f_2:String}");
  });
});
