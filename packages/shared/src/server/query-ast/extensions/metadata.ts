/**
 * Reads of the parallel `metadata_names` / `metadata_values` arrays and
 * their skip-index prefilters.
 */
import {
  ColumnNode,
  ExpressionWrapper,
  FunctionNode,
  ReferenceNode,
  ValueNode,
  type Expression,
  type OperationNode,
  type SqlBool,
} from "kysely";
import {
  ArrayIndexNode,
  MetadataPrefilterNode,
  asOperationNode,
  type MetadataPrefilterTarget,
} from "../nodes";
import { FTS_HAS_ALL_TOKENS_MAX_SEARCH_TOKENS } from "../../utils/searchText";
import { escapeSqlLikePattern } from "../../utils/sqlLike";
import { QueryCompileError } from "../errors";
import {
  type OperationNodeSource,
  toNode,
  subscript,
  type ChExpression,
  functionCall,
} from "./builders";
import { literal } from "./values";
import { tokens } from "./strings";
import { arrayDistinct, arraySlice, arrayReverse } from "./arrays";
import { mapFromArrays } from "./maps";

/** ClickHouse `indexOf(array, element)`: 1-based position, 0 when absent. */
function indexOf<T>(
  array: Expression<T[]>,
  element: Expression<T>,
): ChExpression<number> {
  return functionCall("indexOf", [array, element]);
}

/** ClickHouse `arrayStringConcat(array)`: the elements joined without a separator. */
function arrayStringConcat(array: Expression<string[]>): ChExpression<string> {
  return functionCall("arrayStringConcat", [array]);
}

/**
 * Events metadata as a map: `mapFromArrays(arrayReverse(names),
 * arrayReverse(values))`. Both arrays are reversed so that, for a key stored
 * twice, the last entry wins.
 */
export function metadataMap(
  names: Expression<string[]>,
  values: Expression<string[]>,
): ChExpression<Record<string, string>> {
  return mapFromArrays(arrayReverse(names), arrayReverse(values));
}

/**
 * Lower `metadata[key]` to a subscript of {@link metadataMap} over the events
 * `metadata_names` / `metadata_values` columns, so the last entry of a
 * duplicated key wins:
 *
 *     mapFromArrays(arrayReverse(names), arrayReverse(values))[key]
 *
 * Keys follow {@link mapValue}: a string is bound, a
 * `literal(...)` is inlined. `names` / `values` must be one relation's
 * `metadata_names` / `metadata_values` refs; anything else throws.
 */
export function metadataValue(
  names: Expression<string[]>,
  values: Expression<string[]>,
  key: string | Expression<string>,
): ChExpression<string> {
  assertMetadataColumns("metadataValue", names, values);
  return subscript<string>(metadataMap(names, values), key, true);
}

/**
 * The first entry of `key` in the events metadata, `values[indexOf(names,
 * key)]`, `''` without the key. A metadata lookup for events routing like
 * {@link metadataValue}, with the same argument rules.
 */
export function firstMetadataValue(
  names: Expression<string[]>,
  values: Expression<string[]>,
  key: Expression<string>,
): ChExpression<string> {
  assertMetadataColumns("firstMetadataValue", names, values);
  return new ExpressionWrapper(
    asOperationNode(
      ArrayIndexNode.create(
        values.toOperationNode(),
        indexOf(names, key).toOperationNode(),
        true,
      ),
    ),
  );
}

/**
 * The text-index prefilter of a metadata `=` or `matches` on `search`:
 * `hasAllTokens(values, arraySlice(arrayDistinct(tokens(search)), 1, 64))`.
 * Marked with that comparison: events routing keeps it on `events_core`
 * only beside a sibling `=` that stays there. `values` must be one
 * relation's `metadata_values` ref.
 */
export function metadataTokenPrefilter(
  values: Expression<string[]>,
  search: string,
  operator: "=" | "matches",
): ChExpression<SqlBool> {
  const searchTokens = arraySlice(
    arrayDistinct(tokens(new ExpressionWrapper(ValueNode.create(search)))),
    literal(1),
    literal(FTS_HAS_ALL_TOKENS_MAX_SEARCH_TOKENS),
  );
  return metadataPrefilter(values, "hasAllTokens", [values, searchTokens], {
    operator,
    value: search,
  });
}

/**
 * The ngram-index prefilter of a metadata substring comparison on `search`:
 * `like(arrayStringConcat(values), '%search%')`, the pattern escaped and
 * bound. Marked like {@link metadataTokenPrefilter}, kept on `events_core`
 * only beside a sibling `starts with` that stays there.
 */
export function metadataSubstringPrefilter(
  values: Expression<string[]>,
  search: string,
  operator: "contains" | "starts with" | "ends with",
): ChExpression<SqlBool> {
  const pattern = ValueNode.create(`%${escapeSqlLikePattern(search)}%`);
  return metadataPrefilter(
    values,
    "like",
    [arrayStringConcat(values), pattern],
    { operator, value: search },
  );
}

/**
 * `fn(args)`, marked as the prefilter of `target`. `values` must be
 * `q.metadata_values` ({@link assertMetadataValuesColumn}).
 */
function metadataPrefilter(
  values: Expression<string[]>,
  fn: string,
  args: ReadonlyArray<OperationNodeSource>,
  target: MetadataPrefilterTarget,
): ChExpression<SqlBool> {
  assertMetadataValuesColumn(values);
  return new ExpressionWrapper(
    MetadataPrefilterNode.create(
      FunctionNode.create(fn, args.map(toNode)),
      target,
    ),
  );
}

/**
 * Throws unless `values` is `q.metadata_values`: routing does not walk a
 * vouched prefilter, so its arguments may read nothing else.
 */
function assertMetadataValuesColumn(values: Expression<string[]>): void {
  if (qualifierOf(values.toOperationNode(), "metadata_values") === undefined) {
    throw new QueryCompileError(
      'Metadata prefilters read the metadata values of one relation: pass eb.ref("e.metadata_values").',
    );
  }
}

/**
 * Throws unless `names` / `values` are `q.metadata_names` / `q.metadata_values`
 * of one qualifier `q`. The routing pass trusts the lookup's marker and does
 * not walk these arguments, so they may read nothing else.
 */
function assertMetadataColumns(
  helper: string,
  names: Expression<string[]>,
  values: Expression<string[]>,
): void {
  const namesOf = qualifierOf(names.toOperationNode(), "metadata_names");
  const valuesOf = qualifierOf(values.toOperationNode(), "metadata_values");
  if (namesOf === undefined || namesOf !== valuesOf) {
    throw new QueryCompileError(
      `${helper} reads the metadata columns of one relation: pass eb.ref("e.metadata_names") and eb.ref("e.metadata_values").`,
    );
  }
}

/** `e` for the reference `e.<column>`; undefined for anything else. */
function qualifierOf(node: OperationNode, column: string): string | undefined {
  if (
    !ReferenceNode.is(node) ||
    !ColumnNode.is(node.column) ||
    node.column.column.name !== column
  ) {
    return undefined;
  }
  return node.table?.table.identifier.name;
}
