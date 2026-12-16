// The dedup-choice pass alone: every relation slot a perRead table can sit
// in, every way to state its dedup, and each statement it cannot honour.

import { describe, expect, it } from "vitest";

import {
  compileClickhouseCondition,
  type ClickhouseCompilable,
} from "./compile";
import { DedupChoicePlugin } from "./dedupChoice";
import { getClickhouseKysely } from "./dialect";
import { dedup, limitBy, withoutDedup } from "./extensions";
import { applyPassOnly } from "./__tests__/passHarness";
import { DEDUP_SPECS, type DedupSpec } from "./schema";
import { TEST_FIXTURE_REASON } from "./__tests__/testFixtureReason";

const projectId = "project-1";
const reason = TEST_FIXTURE_REASON;
const db = () => getClickhouseKysely();
const check = (query: ClickhouseCompilable) => () =>
  applyPassOnly(query, new DedupChoicePlugin());

/** Runs `run` with `scores` declared `spec`, then restores the registry's. */
function withScoresSpec(spec: DedupSpec, run: () => void): void {
  const registry = DEDUP_SPECS.scores;
  DEDUP_SPECS.scores = spec;
  try {
    run();
  } finally {
    DEDUP_SPECS.scores = registry;
  }
}

describe("dedup choice: stated reads compile", () => {
  it.each([
    [
      "dedup latest",
      db()
        .selectFrom("scores as s")
        .$call(dedup(["scores"], "latest"))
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
  ] as const)("%s", (_name, query) => {
    expect(check(query)).not.toThrow();
  });
});

describe("dedup choice: an unstated read throws", () => {
  // `toThrow` with a string matches a substring of the error message.
  const unstated = (item: string) => `reads ${item} without stating its dedup`;

  it("names the alias and every fix", () => {
    expect(check(db().selectFrom("scores as s").select("s.id"))).toThrow(
      /reads scores as s without stating its dedup.*dedup\(\["scores"\], "final"\).*dedup\(\["scores"\], "latest"\).*withoutDedup\(\["scores"\]/,
    );
  });

  it("offers no latest fix for a table without a latest key", () => {
    expect(
      check(db().selectFrom("topic_assignments").select("trace_id")),
    ).toThrow(
      /dedup\(\["topic_assignments"\], "final"\)\), or \.\$call\(withoutDedup/,
    );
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

  // A caller LIMIT BY collapses whatever rows reach it, so it states nothing.
  it("a caller LIMIT 1 BY over the key under ORDER BY the version", () => {
    expect(
      check(
        db()
          .selectFrom("scores as s")
          .orderBy("s.event_ts", "desc")
          .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.id")] }))
          .select("s.id"),
      ),
    ).toThrow(
      /reads scores as s without stating its dedup.*Its LIMIT BY states no dedup/,
    );
  });

  it.each([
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
        .$call(dedup(["scores"], "final"))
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

describe("dedup choice: a statement it cannot honour throws", () => {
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

  it("withoutDedup on a table declared none", () => {
    withScoresSpec({ strategy: "none" }, () => {
      expect(
        check(
          db()
            .selectFrom("scores")
            .$call(withoutDedup(["scores"], reason))
            .select("id"),
        ),
      ).toThrow(
        'withoutDedup(["scores"], …) names scores, whose dedup is none',
      );
    });
  });

  it("latest on a table that declares no latest key", () => {
    withScoresSpec({ strategy: "perRead" }, () => {
      expect(
        check(
          db()
            .selectFrom("scores")
            .$call(dedup(["scores"], "latest"))
            .select("id"),
        ),
      ).toThrow(
        'dedup(["scores"], "latest") names scores, which declares no latest key',
      );
    });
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
    ).toThrow(
      'withoutDedup(["scores"], …) names scores, which this select does not read',
    );
  });

  it("final on a table this select does not read", () => {
    expect(
      check(
        db()
          .selectFrom("scores")
          .$call(dedup(["scores", "traces"], "final"))
          .select("id"),
      ),
    ).toThrow(
      'dedup(["traces"], "final") names traces, which this select does not read',
    );
  });

  // JSON.parse returns `any`, the only way past dedup's mode type.
  it("a mode dedup does not know", () => {
    expect(() => dedup(["scores"], JSON.parse('"Latest"'))).toThrow(
      'dedup(…, "Latest"): the mode is "final" or "latest".',
    );
  });

  it("two statements on one table", () => {
    expect(
      check(
        db()
          .selectFrom("scores")
          .$call(dedup(["scores"], "final"))
          .$call(withoutDedup(["scores"], reason))
          .select("id"),
      ),
    ).toThrow(
      'scores is named by both dedup(["scores"], "final") and withoutDedup(["scores"], …) on this select',
    );
  });
});

describe("dedup choice: entry points", () => {
  it("compileClickhouseCondition rejects latest, which reads through a subquery", () => {
    expect(() =>
      compileClickhouseCondition(
        db()
          .selectFrom("scores")
          .where("name", "=", "x")
          .$call(dedup(["scores"], "latest")),
        projectId,
        "f_",
      ),
    ).toThrow(
      'compileClickhouseCondition cannot compile dedup(["scores"], "latest")',
    );
  });
});
