import { sql } from "kysely";
import { describe, expect, it } from "vitest";

import { type ClickhouseCompilable } from "./compile";
import { getClickhouseKysely } from "./dialect";
import { QueryCompileError } from "./errors";
import { DuplicateOutputNamePlugin } from "./outputNames";
import { applyPassOnly } from "./__tests__/passHarness";

// The duplicate output name pass alone: two select-list items of one select
// under one alias must be one expression, written the same way.

const db = getClickhouseKysely();

describe("duplicate output name pass alone", () => {
  it.each<[string, string, () => ClickhouseCompilable]>([
    [
      "the root select",
      `Output name "x" names two different select-list items (1 and 2 of 2) in the select from "t"`,
      () =>
        db
          .selectFrom("traces as t")
          .select((eb) => [
            eb.ref("t.id").as("x"),
            eb.ref("t.environment").as("x"),
          ]),
    ],
    [
      "a FROM subquery",
      `Output name "x" names two different select-list items (1 and 2 of 2) in the select from "s"`,
      () =>
        db
          .selectFrom(
            db
              .selectFrom("scores as s")
              .select(["s.id as x", "s.name as x"])
              .as("q"),
          )
          .select("q.x as y"),
    ],
  ])(
    "rejects two different expressions under one alias in %s",
    (_select, message, build) => {
      const apply = () =>
        applyPassOnly(build(), new DuplicateOutputNamePlugin());
      expect(apply).toThrow(QueryCompileError);
      expect(apply).toThrow(message);
    },
  );

  it("keeps one expression under one alias twice, unaliased items ClickHouse keys apart, and items under non-identifier aliases", () => {
    const query = db
      .selectFrom("traces as t")
      .innerJoin("scores as s", "s.trace_id", "t.id")
      .select((eb) => [
        "t.id as x",
        "t.id as x",
        "t.id",
        "s.id",
        eb.ref("t.id").as(sql.ref("y")),
        eb.ref("s.name").as(sql.ref("z")),
      ]);
    const node = query.toOperationNode();
    expect(applyPassOnly(query, new DuplicateOutputNamePlugin())).toBe(node);
  });
});
