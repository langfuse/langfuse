// Runs ./query.ts: writes the compiled SQL and the returned rows to ./out.
// Skipped unless ./out exists (gitignored; ./run.sh creates it), so CI never runs it.
import { existsSync, writeFileSync } from "fs";
import { join } from "path";

import { describe, expect, it } from "vitest";

import {
  clickhouseFormatAvailable,
  formatSql,
} from "../../repositories/__tests__/goldenHarness";
import { compileClickhouseQuery } from "../compile";
import { queryClickhouseAst } from "../exec";
import { PROJECT_ID, query } from "./query";

const OUT = join(__dirname, "out");

const typeOf = (v: unknown) => {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
};

describe.skipIf(!existsSync(OUT))("query playground", () => {
  it("compiles to SQL", () => {
    const { sql, params } = compileClickhouseQuery(query, PROJECT_ID);
    const pretty = clickhouseFormatAvailable() ? formatSql(sql) : sql;
    writeFileSync(
      join(OUT, "query.sql"),
      `${pretty}\n\n-- params\n-- ${JSON.stringify(params, null, 2).replace(/\n/g, "\n-- ")}\n`,
    );
    expect(sql).toContain("project_id");
  });

  it("runs against local ClickHouse", async () => {
    const rows = await queryClickhouseAst(query, {
      projectId: PROJECT_ID,
      tags: { route: "playground" },
    });
    // The wire format: each value as ClickHouse's JSON output types it
    // (DateTime and 64-bit integers arrive as strings).
    const types = rows[0]
      ? Object.fromEntries(
          Object.entries(rows[0]).map(([k, v]) => [k, typeOf(v)]),
        )
      : {};
    writeFileSync(
      join(OUT, "rows.json"),
      JSON.stringify({ rowCount: rows.length, types, rows }, null, 2) + "\n",
    );
  });
});
