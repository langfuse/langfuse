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

const isCachedInputKeySql = (key: string): string =>
  `(positionCaseInsensitive(${key}, 'cached') > 0 OR positionCaseInsensitive(${key}, 'cache_read') > 0)`;

/**
 * Raw-SQL twin of `cachedInputOf` (`events-predicate-fields.ts`): the sum of
 * `map`'s cached-input entries, NULL when it has none. `map` is inlined
 * verbatim, so pass only code-defined SQL.
 */
export const sumCachedInputMapValuesSql = (map: string): string =>
  `if(mapExists((k, v) -> ${isCachedInputKeySql("k")}, ${map}), arraySum(mapValues(mapFilter(x -> ${isCachedInputKeySql("x.1")}, ${map}))), NULL)`;
