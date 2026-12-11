import { beforeEach, describe, expect, it, vi } from "vitest";
import { compileEventsPredicate } from "../repositories/events-predicate";
import { compileClickhouseQuery } from "./compile";
import { getClickhouseKysely } from "./dialect";
import { QUERY_COMPILE_ERROR_METRIC } from "./errors";

const recordIncrement = vi.fn();

vi.mock("../instrumentation", () => ({
  recordIncrement: (...args: unknown[]) => recordIncrement(...args),
}));

describe("query compile error metric", () => {
  beforeEach(() => recordIncrement.mockClear());

  it.each([
    [
      "a read of a table outside the registry",
      () =>
        compileClickhouseQuery(
          getClickhouseKysely()
            // @ts-expect-error not a registry table
            .selectFrom("not_a_table")
            .selectAll(),
          "project-1",
        ),
      { error_class: "QueryCompileError", kind: "unscoped_relation" },
    ],
    [
      "a predicate on an unknown field",
      () =>
        compileEventsPredicate(
          {
            kind: "condition",
            type: "string",
            field: { id: "not_a_field" },
            op: "=",
            value: "x",
          },
          "project-1",
        ),
      { error_class: "InvalidRequestError", kind: "unknown_field" },
    ],
  ])("counts %s by error class and kind", (_, compile, tags) => {
    expect(compile).toThrow();
    expect(recordIncrement).toHaveBeenCalledExactlyOnceWith(
      QUERY_COMPILE_ERROR_METRIC,
      1,
      tags,
    );
  });
});
