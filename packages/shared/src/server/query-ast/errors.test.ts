import { sql } from "kysely";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { compileClickhouseQuery } from "./compile";
import { getClickhouseKysely } from "./dialect";
import { QUERY_COMPILE_ERROR_METRIC } from "./errors";

const recordIncrement = vi.fn();

vi.mock("../instrumentation", () => ({
  recordIncrement: (...args: unknown[]) => recordIncrement(...args),
}));

describe("query compile error metric", () => {
  beforeEach(() => recordIncrement.mockClear());

  it("counts a refused compile once, by kind", () => {
    expect(() =>
      compileClickhouseQuery(
        getClickhouseKysely()
          .selectFrom(sql<{ id: string }>`not_a_table`.as("t"))
          .select("t.id"),
        "project-1",
      ),
    ).toThrow();
    expect(recordIncrement).toHaveBeenCalledExactlyOnceWith(
      QUERY_COMPILE_ERROR_METRIC,
      1,
      { kind: "unscoped_relation" },
    );
  });
});
