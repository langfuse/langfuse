// queryClickhouseAst runs compiled query-AST output and nothing else.
import { describe, expect, it, vi } from "vitest";

import { compileClickhouseQuery } from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import { QueryCompileError } from "../query-ast/errors";
import { queryClickhouse } from "./clickhouse";
import { queryClickhouseAst } from "./clickhouseAst";

vi.mock("./clickhouse", () => ({ queryClickhouse: vi.fn(async () => []) }));

const compiled = compileClickhouseQuery(
  getClickhouseKysely().selectFrom("scores").select("environment"),
  "project-a",
);

describe("queryClickhouseAst", () => {
  it("runs the compiled SQL and binds with the caller's options", async () => {
    await queryClickhouseAst({
      compiled,
      tags: { projectId: "project-a", route: "test" },
      preferredClickhouseService: "ReadOnly",
    });

    expect(queryClickhouse).toHaveBeenCalledWith({
      query: compiled.sql,
      params: compiled.params,
      tags: { projectId: "project-a", route: "test" },
      preferredClickhouseService: "ReadOnly",
    });
  });

  it("rejects anything but compile output, in tsc and at runtime", async () => {
    vi.mocked(queryClickhouse).mockClear();
    await expect(
      // @ts-expect-error raw SQL is not compile output
      queryClickhouseAst({ compiled: { sql: "select 1", params: {} } }),
    ).rejects.toThrow(QueryCompileError);
    await expect(
      queryClickhouseAst({
        // @ts-expect-error a spread copy with swapped binds loses the brand
        compiled: { ...compiled, params: { p1: "project-b" } },
      }),
    ).rejects.toThrow(QueryCompileError);
    expect(queryClickhouse).not.toHaveBeenCalled();
  });

  it("rejects an in-place swap of the SQL or a bind", () => {
    const binds: Record<string, unknown> = compiled.params;
    const [tenancyBind] = Object.keys(binds);
    expect(() => {
      binds[tenancyBind] = "project-b";
    }).toThrow(TypeError);
    expect(() => Object.assign(compiled, { sql: "select 1" })).toThrow(
      TypeError,
    );
    expect(compiled.params[tenancyBind]).toBe("project-a");
  });
});
