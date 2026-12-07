import { describe, expect, it } from "vitest";

import { getClickhouseKysely } from "./dialect";
import { QueryCompileError } from "./errors";
import { DuplicateOutputNamePlugin } from "./outputNames";
import { applyPassOnly } from "./__tests__/passHarness";

// The duplicate output name pass alone: two select-list items of one select
// under one alias must be the same expression, as ClickHouse requires.

const db = getClickhouseKysely();

describe("duplicate output name pass alone", () => {
  it("rejects two different expressions under one alias", () => {
    const query = db
      .selectFrom("traces as t")
      .select((eb) => [
        eb.ref("t.id").as("x"),
        eb.ref("t.environment").as("x"),
      ]);
    const apply = () => applyPassOnly(query, new DuplicateOutputNamePlugin());
    expect(apply).toThrow(QueryCompileError);
    expect(apply).toThrow(
      `Output name "x" names two different select-list items (1 and 2 of 2) in the select from "t"`,
    );
  });

  it("keeps one expression under one alias twice, and unaliased items ClickHouse keys apart", () => {
    const query = db
      .selectFrom("traces as t")
      .innerJoin("scores as s", "s.trace_id", "t.id")
      .select(["t.id as x", "t.id as x", "t.id", "s.id"]);
    const node = query.toOperationNode();
    expect(applyPassOnly(query, new DuplicateOutputNamePlugin())).toBe(node);
  });
});
