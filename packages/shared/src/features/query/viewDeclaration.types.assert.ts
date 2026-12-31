import type { AstViewDeclaration, SqlTextViewDeclaration } from "./types";

type AstDimension = AstViewDeclaration["dimensions"][string];
type AstMeasure = AstViewDeclaration["measures"][string];
type SqlTextMeasure = SqlTextViewDeclaration["measures"][string];

const accepts = <T>(value: T): T => value;

/**
 * Compile-time assertions that each declaration kind carries only the SQL
 * text its builder reads. Never called at runtime; `tsc` is the test, and
 * every `@ts-expect-error` must stay a real error. knip treats
 * `*types.assert.ts` as an entry, so nothing needs to import it.
 */
export function viewDeclarationTypeAssertions(): void {
  accepts<AstMeasure>({ alias: "count" });
  accepts<AstDimension>({ alias: "name", pairExpand: { valueAlias: "value" } });
  accepts<SqlTextMeasure>({
    sql: "count(*)",
    alias: "count",
    aggregationOverrides: { sum: { queryAggregation: "sum" } },
  });

  // @ts-expect-error an AST view's measure has no SQL text
  accepts<AstMeasure>({ alias: "count", sql: "count(*)" });
  // @ts-expect-error an AST view's dimension has no SQL text
  accepts<AstDimension>({ alias: "name", sql: "name" });
  accepts<AstDimension>({
    alias: "name",
    // @ts-expect-error an AST view's pairExpand has no values SQL text
    pairExpand: { valuesSql: "values", valueAlias: "value" },
  });
  accepts<SqlTextMeasure>({
    sql: "count(*)",
    alias: "count",
    // @ts-expect-error `buildSqlText` ignores an override's `reads`
    aggregationOverrides: { sum: { reads: "latest" } },
  });
}
