/**
 * Raw-SQL twin of the query-AST `sumMapValuesWhereKeyContains`, for string
 * SQL (column mappings, dashboard data model, raw repository queries). Emits
 * the same text the AST helper compiles to:
 * `arraySum(mapValues(mapFilter(x -> positionCaseInsensitive(x.1, 'input') > 0, map)))`.
 * `map` is inlined verbatim, so pass only code-defined SQL.
 */
export const sumMapValuesWhereKeyContainsSql = (
  map: string,
  needle: "input" | "output",
): string =>
  `arraySum(mapValues(mapFilter(x -> positionCaseInsensitive(x.1, '${needle}') > 0, ${map})))`;
