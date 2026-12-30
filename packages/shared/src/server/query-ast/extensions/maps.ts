/**
 * Map functions and JSON serialization.
 */
import { type Expression, type SqlBool } from "kysely";
import {
  subscript,
  type ChExpression,
  binaryOperation,
  functionCall,
} from "./builders";
import { literal } from "./values";
import { positionCaseInsensitive } from "./strings";
import { arraySum } from "./arrays";
import { mapFilter } from "./lambdas";
import { tupleElement } from "./tuples";

/** ClickHouse `mapKeys(map)`. */
export function mapKeys(
  map: Expression<Record<string, unknown>>,
): ChExpression<string[]> {
  return functionCall("mapKeys", [map]);
}

/** ClickHouse `mapValues(map)`. */
export function mapValues<V>(
  map: Expression<Record<string, V>>,
): ChExpression<V[]> {
  return functionCall("mapValues", [map]);
}

/**
 * ClickHouse `mapContains(map, key)`: the map has an entry for `key`.
 *
 * @knipignore Keep this query compiler wrapper; it currently has only test callers.
 */
export function mapContains(
  map: Expression<Record<string, unknown>>,
  key: Expression<string>,
): ChExpression<SqlBool> {
  return functionCall("mapContains", [map, key]);
}

/**
 * `map[key]` subscript. A string key is bound; pass `literal(...)` for a code
 * constant so it is inlined.
 */
export function mapValue<V = number>(
  map: Expression<Record<string, V>>,
  key: string | Expression<string>,
): ChExpression<V> {
  return subscript(map, key, false);
}

/**
 * Sum of the map values whose key contains `needle`, case-insensitively:
 * `arraySum(mapValues(mapFilter(x -> positionCaseInsensitive(x.1, needle) > 0, map)))`,
 * the lambda parameter named as {@link mapFilter} names it. Pass a code
 * constant as `literal(...)` so it is inlined.
 */
export function sumMapValuesWhereKeyContains(
  map: Expression<Record<string, number>>,
  needle: Expression<string>,
): ChExpression<number> {
  return arraySum(
    mapValues(
      mapFilter(
        (entry) =>
          binaryOperation<SqlBool>(
            positionCaseInsensitive(tupleElement(entry, "1"), needle),
            ">",
            literal(0),
          ),
        map,
      ),
    ),
  );
}

/** ClickHouse `length(map)`: the number of entries in a map. */
export function mapLength(
  map: Expression<Record<string, unknown>>,
): ChExpression<number> {
  return functionCall("length", [map]);
}

/** ClickHouse `toJSONString(expression)`. */
export function toJSONString(
  expression: Expression<unknown>,
): ChExpression<string> {
  return functionCall("toJSONString", [expression]);
}

/** ClickHouse `mapFromArrays(keys, values)`. */
export function mapFromArrays<V>(
  keys: Expression<string[]>,
  values: Expression<V[]>,
): ChExpression<Record<string, V>> {
  return functionCall("mapFromArrays", [keys, values]);
}

/** ClickHouse `map()`: an empty map. */
export function emptyMap<V>(): ChExpression<Record<string, V>> {
  return functionCall("map", []);
}
