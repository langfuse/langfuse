import { AggregateFunctionNode, SelectionNode, sql } from "kysely";
import { describe, expect, it, vi } from "vitest";

import {
  compileClickhouseQuery,
  renderClickhouseExpression,
  type ClickhouseCompilable,
} from "./compile";
import { DedupLoweringPlugin } from "./dedup";
import { getClickhouseKysely } from "./dialect";
import { assertNoStar, StarRejectionPlugin } from "./stars";
import { applyPassOnly, renderPassOutput } from "./__tests__/passHarness";

// The star rejection pass alone: no `*` but `count(*)` passes, in any
// select or slot.

const db = getClickhouseKysely();

function starsOnly(query: ClickhouseCompilable): string {
  return renderPassOutput(applyPassOnly(query, new StarRejectionPlugin())).sql;
}

describe("star rejection pass alone", () => {
  // starText: each node kind a star parses to.
  it.each<[string, string, () => ClickhouseCompilable]>([
    // SelectAllNode
    ["selectAll()", "*", () => db.selectFrom("scores").selectAll()],
    // ReferenceNode whose column is a SelectAllNode
    [
      'selectAll("s")',
      "s.*",
      () => db.selectFrom("scores as s").selectAll("s"),
    ],
    // ReferenceNode whose column is a ColumnNode named `*`
    [
      'sql.ref("s.*")',
      "s.*",
      () => db.selectFrom("scores as s").select(sql.ref("s.*").as("x")),
    ],
    // ReferenceNode without a table, its column named `*`
    [
      'sql.ref("*")',
      "*",
      () => db.selectFrom("scores as s").select(sql.ref("*").as("x")),
    ],
  ])("rejects %s", (_name, star, build) => {
    expect(() => starsOnly(build())).toThrow(
      `${star} is not allowed: a star hides the columns`,
    );
  });

  it.each<[string, () => ClickhouseCompilable]>([
    [
      'count("s") (count(s.*))',
      () =>
        db
          .selectFrom("scores as s")
          .select((eb) => eb.fn.countAll("s").as("n")),
    ],
    // isCountStar: the clauses of count(*) are walked.
    [
      "the FILTER of count(*)",
      () =>
        db
          .selectFrom("scores as s")
          .select((eb) =>
            eb.fn
              .countAll()
              .filterWhere(sql.ref<string>("s.*"), "=", "x")
              .as("n"),
          ),
    ],
  ])("rejects a star in %s", (_name, build) => {
    expect(() => starsOnly(build())).toThrow(
      "is not allowed: a star hides the columns",
    );
  });

  // isCountStar: only `count` reads no column with a `*` argument.
  it("rejects a star argument of another aggregate", () => {
    expect(() =>
      assertNoStar(
        AggregateFunctionNode.create("uniq", [SelectionNode.createSelectAll()]),
      ),
    ).toThrow("* is not allowed");
  });

  it("keeps count(*)", () => {
    expect(
      starsOnly(
        db.selectFrom("scores as s").select((eb) => eb.fn.countAll().as("n")),
      ),
    ).toBe("select count(*) as n from scores as s");
  });

  // A bound value is data, even when it looks like a node.
  it.each<[string, () => ClickhouseCompilable, string]>([
    [
      "a value",
      () =>
        db
          .selectFrom("scores as s")
          .select((eb) =>
            eb.val({ kind: "ReferenceNode", column: null }).as("v"),
          ),
      "select {p1:String} as v from scores as s",
    ],
    [
      "an in list",
      () =>
        db
          .selectFrom("scores as s")
          .select("s.id")
          .where("s.id", "in", [{ kind: "SelectAllNode" } as never]),
      "select s.id from scores as s where s.id in ({p1:Array(String)})",
    ],
  ])("keeps a bound object shaped like a star in %s", (_, query, expected) => {
    expect(starsOnly(query())).toBe(expected);
  });
});

describe("star rejection in production", () => {
  // renderNode runs no pass, so it calls the check itself.
  it("rejects a star in a rendered expression", () => {
    expect(() => renderClickhouseExpression(sql.ref("e.*"))).toThrow(
      "e.* is not allowed",
    );
  });

  // The star pass runs first, so a star a later pass emits (here the dedup
  // lowering) is caught after the last pass.
  it("rejects a star a later pass emits", () => {
    const spy = vi
      .spyOn(DedupLoweringPlugin.prototype, "transformQuery")
      .mockImplementation((args) => ({
        ...args.node,
        selections: [SelectionNode.createSelectAll()],
      }));
    try {
      expect(() =>
        compileClickhouseQuery(
          db.selectFrom("events as e").select("e.span_id"),
          "proj",
        ),
      ).toThrow("* is not allowed");
    } finally {
      spy.mockRestore();
    }
  });
});
