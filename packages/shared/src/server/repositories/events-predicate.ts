/**
 * Lowers a `Predicate` over the events source (`src/query-ast/`) to Kysely
 * expressions over a query that reads events as `e`, and its free-text
 * `search` to a separate expression.
 *
 * - `compileEventsPredicate` / `compileEventsSearch` render either as
 *   `{ sql, params, requiresEventsFull }` for the raw-SQL builders: after the
 *   project condition, the SQL `FilterList` and `eventSearchCondition` emit
 *   for the same filter (`events-predicate.golden.test.ts`).
 * - A trace-level field (`traceIsPublic`) lowers to
 *   `e.trace_id [NOT] IN (<subquery>)`; {@link LoweringContext} bounds the
 *   subquery.
 * - A condition's `target` is host-owned and ignored here.
 *
 * Out of scope, they throw:
 * - score and comment fields: they need a join or aggregation the host query
 *   owns, which a WHERE-only condition cannot express;
 * - `positionInTrace`: a window over the trace, not a row condition.
 *
 * `lowerFieldCondition` lowers one condition over any host query, from a
 * lowering whose value that query's builder builds: the same templates for
 * the dashboard score views, which read `scores` and joined relations.
 */
import { expressionBuilder, type Expression, type SqlBool } from "kysely";

import { InvalidRequestError } from "../../errors/InvalidRequestError";
import { FTS_MATCH_OPERATOR } from "../../interfaces/filters";
import {
  TRACING_SEARCH_TYPE_REQUIRED_MESSAGE,
  TracingSearchType,
} from "../../interfaces/search";
import {
  type Predicate,
  type PredicateCondition,
  type PredicateSearch,
} from "../../query-ast/predicate";
import {
  eventsPredicateSource,
  resolvePredicateSourceField,
} from "../../query-ast/sources";
import { convertDateToClickhouseDateTime } from "../clickhouse/client";
import { compileClickhouseCondition } from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import { QueryCompileError } from "../query-ast/errors";
import type { ClickHouseDatabase } from "../query-ast/schema";
import {
  arrayDistinct,
  arrayExists,
  arraySlice,
  empty,
  endsWith,
  firstMetadataValue,
  has,
  hasAll,
  hasAllTokens,
  hasAny,
  literal,
  lower,
  mapContains,
  mapValue,
  metadataSubstringPrefilter,
  metadataTokenPrefilter,
  notEmpty,
  position,
  startsWith,
  toFloat64OrNull,
  tokens,
  typedValue,
  utcDateTime,
} from "../query-ast/extensions";
import {
  clickhouseAsciiLower,
  FTS_HAS_ALL_TOKENS_MAX_SEARCH_TOKENS,
  hasFtsSearchToken,
  toJsonUnicodeEscaped,
} from "../utils/searchText";
import { escapeSqlLikePattern } from "../utils/sqlLike";
import {
  eventsFieldLowering,
  type EventsFieldLowering,
  type EventsPredicateFieldLowering,
  type FieldLowering,
  type ScalarFieldLowering,
  type TraceMembershipFieldLowering,
} from "./events-predicate-fields";
import {
  observationsToTraceLowerBound,
  startTimeBoundsOf,
} from "./events-row-selection";
import { scopedToEvents, type EventsExpressionBuilder } from "./events-selects";

/** A boolean expression for a WHERE clause. */
export type Condition = Expression<SqlBool>;

/**
 * Combines values a host query's builder already built (`ops(a, "=", b)`,
 * `ops.and`, `ops.val`); it reads no relation of its own, so the lowerings
 * share it across hosts.
 */
const ops = expressionBuilder<Record<string, never>, never>();

/** A condition type of `PredicateCondition`, narrowed to its value. */
type ConditionOf<T extends PredicateCondition["type"]> = Extract<
  PredicateCondition,
  { type: T }
>;

const DEFAULT_NUMBER_BIND_TYPE = "Decimal128(12)";
const STRING_ARRAY = "Array(String)";
const FTS_MATCH_TOKEN_ERROR = "`matches` requires at least one search token.";

/**
 * `predicate` as a condition over `e`. An empty `and` matches every row, an
 * empty `or` none.
 */
export const lowerEventsPredicate = scopedToEvents(
  (eb, predicate: Predicate): Condition =>
    single(eb, lowerNode(eb, predicate, loweringContextOf(predicate))),
);

/**
 * What a trace-level condition reads from the predicate around it:
 * `traceStartTimeFrom`, the earliest `start_time` an event of a trace with a
 * matching row can have (the predicate's top-level `startTime` lower bound,
 * widened by the observations-to-trace interval), or `undefined` without one.
 */
type LoweringContext = { traceStartTimeFrom: Date | undefined };

function loweringContextOf(predicate: Predicate): LoweringContext {
  // A lone condition is either the bound or the trace-level condition, never
  // both, so only a conjunction carries a bound for one.
  const from =
    predicate.kind === "and" ? startTimeBoundsOf(predicate).from : undefined;
  return {
    traceStartTimeFrom:
      from === undefined
        ? undefined
        : observationsToTraceLowerBound(new Date(from)),
  };
}

/**
 * The free-text `search` as a condition over `e`, OR-ed over its scopes.
 * Throws `InvalidRequestError` for an empty text, an empty scope list or a
 * scope outside `TracingSearchType`, and `QueryCompileError` when the scopes
 * have no search column in `eventsPredicateSource.searchScopes`.
 */
export const lowerEventsSearch = scopedToEvents(
  (eb, search: PredicateSearch): Condition => {
    const disjuncts = searchDisjuncts(eb, checkSearch(search));
    // Parenthesized also when there is one disjunct.
    return disjuncts.length === 1 ? eb.parens(disjuncts[0]) : eb.or(disjuncts);
  },
);

/**
 * One placeholder prefix per splice point, so the same filter yields the same
 * SQL text on every call and the predicate and the search, spliced into one
 * query, never share a name. A host query splices at most one of each.
 */
const PREDICATE_PARAM_PREFIX = "evpred_";
const SEARCH_PARAM_PREFIX = "evsearch_";

/**
 * A builder typed like the one of `selectFrom("events as e")`, detached from
 * any query. The bridge hands each conjunct it builds to its own `where`;
 * a caller builds `extraEventsConditions` with it, inside a function.
 * Those conditions must be `e.`-qualified.
 */
export const eventsExpressionBuilder = (): EventsExpressionBuilder =>
  expressionBuilder<{ e: ClickHouseDatabase["events"] }, "e">();

/** A condition's SQL text, binds, and whether it must read `events_full`. */
export type CompiledEventsCondition = {
  sql: string;
  params: Record<string, unknown>;
  requiresEventsFull: boolean;
};

/** The events select a bridge condition is compiled from. */
const eventsConditionQuery = () =>
  getClickhouseKysely().selectFrom("events as e");

/**
 * `predicate` as SQL over events read as `e` in `projectId`, for the raw-SQL
 * builders. The SQL, in order:
 * - the project condition the tenancy pass injects;
 * - the `FilterList` text of the predicate's conjuncts;
 * - `extraEventsConditions`, built over `e` by the caller.
 *
 * With neither, `true`: never empty, so callers splice `AND ${sql}`. Placeholders are named
 * `evpred_<n>`; `requiresEventsFull` is the routing pass's verdict.
 */
export function compileEventsPredicate(
  predicate: Predicate,
  projectId: string,
  extraEventsConditions: readonly Condition[] = [],
): CompiledEventsCondition {
  const parts = [
    ...lowerNode(
      eventsExpressionBuilder(),
      predicate,
      loweringContextOf(predicate),
    ),
    ...extraEventsConditions,
  ];
  // One `where` per conjunct chains them with AND and no enclosing
  // parentheses, like `FilterList`. An empty conjunction still needs a WHERE
  // for `compileClickhouseCondition` to add the project scoping to.
  let query = eventsConditionQuery();
  for (const part of parts.length === 0 ? [literal(true)] : parts) {
    query = query.where(part);
  }
  return compileClickhouseCondition(query, projectId, PREDICATE_PARAM_PREFIX);
}

/**
 * `search` as SQL over events read as `e` in `projectId`, for the raw-SQL
 * builders: the project condition the tenancy pass injects, then the
 * parenthesized disjunction `eventSearchCondition` emits after its `AND`.
 * `requiresEventsFull` is the routing pass's verdict.
 * Placeholders are named `evsearch_<n>`.
 */
export function compileEventsSearch(
  search: PredicateSearch,
  projectId: string,
): CompiledEventsCondition {
  const query = eventsConditionQuery().where((eb) =>
    lowerEventsSearch(eb, search),
  );
  return compileClickhouseCondition(query, projectId, SEARCH_PARAM_PREFIX);
}

/**
 * The conjuncts `node` lowers to: one per condition of a conjunction,
 * flattened, so `and(a, b)` yields the conjuncts `a` and `b`. Every
 * condition lowers to exactly one conjunct.
 */
function lowerNode(
  eb: EventsExpressionBuilder,
  node: Predicate,
  context: LoweringContext,
): Condition[] {
  switch (node.kind) {
    case "and":
      return node.children.flatMap((child) => lowerNode(eb, child, context));
    case "or":
      return node.children.length === 0
        ? [literal(false)]
        : [
            eb.or(
              node.children.map((child) =>
                single(eb, lowerNode(eb, child, context)),
              ),
            ),
          ];
    case "not":
      // SQL three-valued logic: rows where the inner condition is NULL are
      // dropped, not matched.
      return [
        eb.not(eb.parens(single(eb, lowerNode(eb, node.child, context)))),
      ];
    case "condition":
      return lowerCondition(eb, node, context);
  }
}

/** One condition from conjuncts: `true` for none, parenthesized for several. */
function single(eb: EventsExpressionBuilder, parts: Condition[]): Condition {
  if (parts.length === 0) return literal(true);
  if (parts.length === 1) return parts[0];
  return eb.and(parts);
}

const invalidFilterError = (condition: PredicateCondition) =>
  new InvalidRequestError(
    `Invalid filter '${condition.type}' '${condition.op}' for column '${condition.field.id}'.`,
  );

/**
 * The registry field and lowering of `condition`. Throws
 * `InvalidRequestError` for an unknown field or an operator the field does
 * not take (`null` conditions apply to every field, as in `FilterList`), and
 * `QueryCompileError` for a field or type compiled elsewhere.
 */
function resolveCondition(condition: PredicateCondition): {
  lowering: EventsPredicateFieldLowering;
} {
  if (condition.type === "positionInTrace") {
    throw new QueryCompileError(
      "positionInTrace conditions select events by their place in the trace; compile them outside the row predicate.",
    );
  }
  const field = resolvePredicateSourceField(
    eventsPredicateSource,
    condition.field.id,
  );
  if (!field) {
    throw new InvalidRequestError(
      `Column ${condition.field.id} does not match a UI / CH table mapping.`,
    );
  }
  if (
    condition.type !== "null" &&
    !field.operators[condition.type]?.includes(condition.op)
  ) {
    throw invalidFilterError(condition);
  }
  const lowering = eventsFieldLowering(field.id);
  if (!lowering) {
    throw new QueryCompileError(
      `Conditions on '${field.id}' have no events predicate lowering; score and comment conditions compile through their own filters.`,
    );
  }
  return { lowering };
}

const loweringKindError = (condition: PredicateCondition) =>
  new QueryCompileError(
    `'${condition.type}' conditions on '${condition.field.id}' need a lowering of another value kind.`,
    "missing_lowering",
  );

function lowerCondition(
  eb: EventsExpressionBuilder,
  condition: PredicateCondition,
  context: LoweringContext,
): Condition[] {
  const { lowering } = resolveCondition(condition);
  return lowering.kind === "traceMembership"
    ? [lowerTraceMembership(eb, lowering, condition, context)]
    : lowerEventsField(eb, lowering, condition);
}

/**
 * A `boolean` condition on a trace-level field: `= true` / `<> false` as
 * `e.trace_id IN (<trace ids>)`, `= false` / `<> true` as `NOT IN`. Throws
 * `InvalidRequestError` for any other condition type (`null`).
 */
function lowerTraceMembership(
  eb: EventsExpressionBuilder,
  lowering: TraceMembershipFieldLowering,
  condition: PredicateCondition,
  context: LoweringContext,
): Condition {
  if (condition.type !== "boolean") throw invalidFilterError(condition);
  const member = (condition.op === "=") === condition.value;
  return eb(
    "e.trace_id",
    member ? "in" : "not in",
    traceIdsWhere(lowering, context.traceStartTimeFrom),
  );
}

/**
 * The ids of the traces with an event that satisfies `lowering.event`,
 * scanning events that start at or after `startTimeFrom`, or the project's
 * whole history without it.
 */
function traceIdsWhere(
  lowering: TraceMembershipFieldLowering,
  startTimeFrom: Date | undefined,
) {
  const ids = getClickhouseKysely()
    .selectFrom("events as shared_ev")
    .select("shared_ev.trace_id")
    .where(lowering.event(expressionBuilder()));
  return startTimeFrom === undefined
    ? ids
    : ids.where("shared_ev.start_time", ">=", utcDateTime(startTimeFrom));
}

/**
 * `condition` as conjuncts over `e`, comparing the value `lowering` gives;
 * `condition.field.id` is not looked up. For a host whose fields have their
 * own lowerings (the dashboard observations view), which checks that a
 * field takes the condition's type and operator. A type the lowering's value
 * kind does not take throws `QueryCompileError`, as do the condition types no
 * lowering takes (`categoryOptions`, `booleanObject`, `positionInTrace`, …).
 */
export const lowerEventsFieldCondition = scopedToEvents(
  (
    eb,
    lowering: EventsFieldLowering,
    condition: PredicateCondition,
  ): Condition[] => lowerEventsField(eb, lowering, condition),
);

/**
 * The conjuncts of {@link lowerEventsFieldCondition}: a metadata lowering
 * takes the metadata conditions, any other goes to
 * {@link lowerFieldCondition}.
 */
function lowerEventsField(
  eb: EventsExpressionBuilder,
  lowering: EventsFieldLowering,
  condition: PredicateCondition,
): Condition[] {
  return lowering.kind === "metadata"
    ? lowerMetadataCondition(eb, condition)
    : lowerFieldCondition(eb, lowering, condition);
}

/**
 * `condition` as conjuncts over any host query, comparing the value
 * `lowering` builds with that query's expression builder `eb`; the
 * condition's field id is not looked up. The dashboard score views lower
 * their filters on `scores` and joined relations through it, and
 * {@link lowerEventsFieldCondition} its non-metadata lowerings.
 *
 * - A scalar lowering dispatches on `condition.type`; a type its value kind
 *   does not take throws `QueryCompileError`, as do the condition types no
 *   scalar lowering takes (`categoryOptions`, `stringObject`,
 *   `booleanObject`, `positionInTrace`, …).
 * - A `mapMetadata` lowering takes `stringObject` conditions on one key of a
 *   `Map(String, String)` column ({@link lowerMapMetadataCondition}).
 */
export function lowerFieldCondition<B>(
  eb: B,
  lowering: FieldLowering<B>,
  condition: PredicateCondition,
): Condition[] {
  if (lowering.kind === "mapMetadata") {
    return lowerMapMetadataCondition(lowering.map(eb), condition);
  }
  switch (condition.type) {
    case "string":
      return lowerString(eb, textLowering(lowering, condition), condition);
    case "stringOptions":
      return [lowerStringOptions(eb, lowering, condition)];
    case "arrayOptions":
      if (lowering.kind !== "array") throw loweringKindError(condition);
      return lowerArrayOptions(eb, lowering, condition);
    case "number":
      return [
        ops(
          lowering.value(eb),
          condition.op,
          typedValue(
            condition.value.toString(),
            lowering.numberBindType ?? DEFAULT_NUMBER_BIND_TYPE,
          ),
        ),
      ];
    case "datetime":
      // Precision 3 is the value's: a `Date` holds milliseconds. ClickHouse
      // compares it exactly against the `DateTime64(6)` columns.
      return [
        ops(
          lowering.value(eb),
          condition.op,
          typedValue(
            convertDateToClickhouseDateTime(new Date(condition.value)),
            "DateTime64(3, 'UTC')",
          ),
        ),
      ];
    case "boolean":
      return [
        ops(
          lowering.value(eb),
          condition.op,
          typedValue(condition.value, "Boolean"),
        ),
      ];
    case "null":
      return [lowerNull(eb, lowering, condition)];
    case "categoryOptions":
    case "stringObject":
    case "numberObject":
    case "booleanObject":
    case "positionInTrace":
      throw new QueryCompileError(
        `'${condition.type}' conditions on '${condition.field.id}' are not lowered.`,
      );
  }
}

/**
 * A `stringObject` condition on one key of a `Map(String, String)` column
 * `map`, as `FilterList` renders it on a map: the key must be present
 * (`mapContains(map, k)`, else the lookup reads `''`), then `map[k]` is
 * compared; `is not set` is `not (mapContains(map, k))`. A `numberObject`
 * condition compares `toFloat64OrNull(map[k])`, so a value that does not
 * parse matches nothing. Throws `InvalidRequestError` for an empty
 * `contains` / `starts with` / `ends with` value, and `QueryCompileError`
 * for `matches` (a map has no text index) and for any other condition type.
 */
function lowerMapMetadataCondition(
  map: Expression<Record<string, string>>,
  condition: PredicateCondition,
): Condition[] {
  const keyed = checkMetadataKeyCondition(condition);
  const hasKey = mapContains(map, ops.val(keyed.field.key));
  const entry = mapValue(map, keyed.field.key);
  if (keyed.type === "numberObject") {
    return numericEntryConditions(hasKey, entry, keyed.op, keyed.value);
  }
  if (keyed.op === FTS_MATCH_OPERATOR) {
    throw new QueryCompileError(
      `'${keyed.type}' '${keyed.op}' conditions on a metadata map are not lowered.`,
    );
  }
  const { op, value: search } = keyed;
  const bound = ops.val(search);
  switch (op) {
    case "=":
      return [hasKey, ops(entry, "=", bound)];
    case "contains":
      return [hasKey, ops(position(entry, bound), ">", literal(0))];
    case "does not contain":
      return [hasKey, ops(position(entry, bound), "=", literal(0))];
    case "starts with":
      return [hasKey, ops.parens(startsWith(entry, bound))];
    case "ends with":
      return [hasKey, ops.parens(endsWith(entry, bound))];
    case "is set":
      return [hasKey];
    case "is not set":
      return [ops.not(ops.parens(hasKey))];
  }
}

/** `(value = '' OR value IS NULL)` */
const isEmptyOrNull = (value: Expression<unknown>) =>
  ops.or([ops(value, "=", literal("")), ops(value, "is", null)]);

/**
 * `hasAllTokens(lower(text), arraySlice(arrayDistinct(tokens(lower(search))), 1, 64))`:
 * the text-index prefilter of an input/output match.
 */
const textTokenPrefilter = (
  text: Expression<string>,
  search: Expression<string>,
) =>
  hasAllTokens(
    lower(text),
    arraySlice(
      arrayDistinct(tokens(lower(search))),
      literal(1),
      literal(FTS_HAS_ALL_TOKENS_MAX_SEARCH_TOKENS),
    ),
  );

/** `lower(value) LIKE lower(pattern)`: the ngram-index prefilter. */
const ngramLike = (value: Expression<string>, pattern: string) =>
  ops(lower(value), "like", lower(ops.val(pattern)));

/**
 * `({p:Array(String)})`, the operand of `IN`. Typed as one string, as Kysely
 * types a one-column subquery operand.
 */
const inList = (values: string[]) =>
  ops.parens(typedValue<string>(values, STRING_ARRAY));

/** A string-valued lowering (`string` or `nullableString`) over builder `B`. */
type TextLowering<B> = Extract<
  ScalarFieldLowering<B>,
  { kind: "string" | "nullableString" }
>;

/**
 * `lowering` of a string-valued field, over the host builder `B`. Throws
 * `QueryCompileError` when the source field takes string conditions its
 * lowering's value kind does not.
 */
function textLowering<B>(
  lowering: ScalarFieldLowering<B>,
  condition: PredicateCondition,
): TextLowering<B> {
  if (lowering.kind === "string" || lowering.kind === "nullableString") {
    return lowering;
  }
  throw loweringKindError(condition);
}

/**
 * `condition` on a string field, its value built with the host builder
 * `eb` of type `B`. An empty value under `=`, `contains`,
 * `starts with` or `ends with` matches empty-or-NULL on an
 * `emptyEqualsNull` field. Indexed columns add an ngram or text-token
 * prefilter. `matches` throws unless the field is text-indexed.
 */
function lowerString<B>(
  eb: B,
  lowering: TextLowering<B>,
  condition: ConditionOf<"string">,
): Condition[] {
  const { op, value: search } = condition;
  const value = lowering.value(eb);
  // Index facts and the non-null value they read; only string columns have
  // them.
  const indexed = lowering.kind === "string" ? lowering : undefined;
  const bound = ops.val(search);
  if (
    lowering.emptyEqualsNull &&
    search === "" &&
    (op === "=" ||
      op === "contains" ||
      op === "starts with" ||
      op === "ends with")
  ) {
    return [isEmptyOrNull(value)];
  }
  // Substring operators prefilter on the ngram index for a non-empty value.
  const withNgram = (pattern: string, exact: Condition): Condition =>
    indexed?.ngramIndexed && search.length > 0
      ? ops.and([ngramLike(indexed.value(eb), pattern), exact])
      : exact;
  const escaped = escapeSqlLikePattern(search);

  switch (op) {
    case "=": {
      const exact = ops(value, "=", bound);
      if (indexed?.textIndexed) {
        return [
          hasFtsSearchToken(search)
            ? ops.and([exact, textTokenPrefilter(indexed.value(eb), bound)])
            : exact,
        ];
      }
      return [
        indexed?.ngramIndexed
          ? ops.and([ops(lower(indexed.value(eb)), "=", lower(bound)), exact])
          : exact,
      ];
    }
    case "contains":
      return [
        withNgram(`%${escaped}%`, ops(position(value, bound), ">", literal(0))),
      ];
    case "does not contain": {
      const absent = ops(position(value, bound), "=", literal(0));
      // '' counts as NULL, so an empty value must not match.
      return [
        lowering.emptyEqualsNull
          ? ops.and([ops(value, "!=", literal("")), absent])
          : absent,
      ];
    }
    case "starts with":
      return [withNgram(`${escaped}%`, startsWith(value, bound))];
    case "ends with":
      return [withNgram(`%${escaped}`, endsWith(value, bound))];
    case "is not empty":
      return [
        ops.and([ops(value, "!=", literal("")), ops(value, "is not", null)]),
      ];
    case FTS_MATCH_OPERATOR: {
      if (!hasFtsSearchToken(search)) {
        throw new InvalidRequestError(FTS_MATCH_TOKEN_ERROR);
      }
      // The source admits `matches` on text-indexed fields only.
      if (!indexed?.textIndexed) throw loweringKindError(condition);
      const text = indexed.value(eb);
      return [
        ops.and([
          ops(position(lower(text), lower(bound)), ">", literal(0)),
          textTokenPrefilter(text, bound),
        ]),
      ];
    }
  }
}

/**
 * `condition` on a string field, its value built with the host builder
 * `eb`: `IN` / `NOT IN` a bound list, `''` and NULL as one value on an
 * `emptyEqualsNull` field, and an ngram prefilter on an indexed one.
 */
function lowerStringOptions<B>(
  eb: B,
  lowering: ScalarFieldLowering<B>,
  { op, value: values }: ConditionOf<"stringOptions">,
): Condition {
  const value = lowering.value(eb);
  const list = inList(values);
  const hasEmpty = lowering.emptyEqualsNull && values.includes("");
  if (op === "any of") {
    const listed = ops(value, "in", list);
    const matched =
      lowering.kind === "string" && lowering.ngramIndexed && values.length > 0
        ? ops.and([
            ops(
              lower(lowering.value(eb)),
              "in",
              inList(values.map(clickhouseAsciiLower)),
            ),
            listed,
          ])
        : listed;
    // '' counts as NULL, so listing '' also matches NULL.
    return hasEmpty ? ops.or([matched, ops(value, "is", null)]) : matched;
  }
  const notInList = ops(value, "not in", list);
  if (!lowering.emptyEqualsNull) return notInList;
  // '' counts as NULL: exclude both, or only '' when '' is not listed.
  return ops.and([
    notInList,
    hasEmpty ? ops(value, "is not", null) : ops(value, "!=", literal("")),
  ]);
}

function withGuard(
  guard: Condition | undefined,
  condition: Condition,
  mode: "match" | "absent",
): Condition[] {
  if (!guard) return [condition];
  return mode === "match"
    ? [guard, condition]
    : [ops.or([ops.not(ops.parens(guard)), condition])];
}

function lowerArrayOptions<B>(
  eb: B,
  lowering: Extract<ScalarFieldLowering<B>, { kind: "array" }>,
  { op, value: values }: ConditionOf<"arrayOptions">,
): Condition[] {
  const array = lowering.value(eb);
  const hasPrefix = lowering.valuePrefix !== undefined;
  const list = typedValue<string[]>(
    hasPrefix ? values.map((v) => `${lowering.valuePrefix}${v}`) : values,
    STRING_ARRAY,
  );
  const guard = lowering.guard?.(eb);
  switch (op) {
    case "any of":
      // ClickHouse's bloom_filter skip index on `metadata_names` requires the
      // indexed column as the first argument of `hasAny`.
      return withGuard(
        guard,
        hasPrefix
          ? hasAny(array, list)
          : ops(hasAny(list, array), "=", literal(true)),
        "match",
      );
    case "none of":
      return withGuard(
        guard,
        hasPrefix
          ? ops.not(hasAny(array, list))
          : ops(hasAny(list, array), "=", literal(false)),
        "absent",
      );
    case "all of":
      return withGuard(
        guard,
        ops(hasAll(array, list), "=", literal(true)),
        "match",
      );
  }
}

/**
 * `is [not] null` on a field, its value built with the host builder `eb`:
 * emptiness for an array, `''` or NULL for a `string` or `emptyEqualsNull`
 * field, NULL alone otherwise.
 */
function lowerNull<B>(
  eb: B,
  lowering: ScalarFieldLowering<B>,
  { op }: ConditionOf<"null">,
): Condition {
  // A missing string is '' (or NULL on a nullable one); a missing array is
  // empty, since ClickHouse arrays are never NULL.
  if (lowering.kind === "array") {
    const value = lowering.value(eb);
    const guard = lowering.guard?.(eb);
    if (lowering.valuePrefix === undefined && !guard) {
      return op === "is null" ? empty(value) : notEmpty(value);
    }
    const hasElement =
      lowering.valuePrefix !== undefined
        ? arrayExists(
            (element) =>
              startsWith(
                element as Expression<string>,
                literal(lowering.valuePrefix!),
              ),
            [value],
            { params: ["name"] },
          )
        : notEmpty(value);
    if (op === "is not null") {
      return guard ? ops.and([guard, hasElement]) : hasElement;
    }
    return withGuard(guard, ops.not(hasElement), "absent")[0];
  }
  const value = lowering.value(eb);
  if (lowering.emptyEqualsNull || lowering.kind === "string") {
    return op === "is null"
      ? isEmptyOrNull(value)
      : ops.and([ops(value, "!=", literal("")), ops(value, "is not", null)]);
  }
  return ops(value, op === "is null" ? "is" : "is not", null);
}

type MetadataKeyCondition =
  | ConditionOf<"stringObject">
  | ConditionOf<"numberObject">;

/**
 * Metadata conditions: `stringObject` and numeric `numberObject` on a key,
 * and `null` on the whole map. A key condition requires the key
 * (`has(names, k)`, which a bloom filter on `metadata_names` prunes with) and
 * reads the first entry of a duplicated key, `values[indexOf(names, k)]`.
 */
function lowerMetadataCondition(
  eb: EventsExpressionBuilder,
  condition: PredicateCondition,
): Condition[] {
  if (condition.type === "null") {
    // Absent metadata is an empty names array.
    const names = eb.ref("e.metadata_names");
    return [condition.op === "is null" ? empty(names) : notEmpty(names)];
  }
  const keyed = checkMetadataKeyCondition(condition);
  return keyed.type === "numberObject"
    ? lowerNumericMetadata(eb, keyed)
    : lowerStringMetadata(eb, keyed);
}

/**
 * `condition` as a key condition. Throws `QueryCompileError` for a type the
 * metadata lowering does not take, and `InvalidRequestError` for an empty
 * substring value or a `matches` value without a search token.
 */
function checkMetadataKeyCondition(
  condition: PredicateCondition,
): MetadataKeyCondition {
  if (condition.type === "numberObject") return condition;
  if (condition.type !== "stringObject") {
    throw new QueryCompileError(
      `'${condition.type}' conditions on metadata are not lowered.`,
    );
  }
  const { op, value } = condition;
  if (
    (op === "contains" || op === "starts with" || op === "ends with") &&
    value.length === 0
  ) {
    throw new InvalidRequestError(
      `Empty value is not allowed for metadata '${op}' filters. Use the 'is set' / 'is not set' operators to filter on key presence.`,
    );
  }
  if (op === FTS_MATCH_OPERATOR && !hasFtsSearchToken(value)) {
    throw new InvalidRequestError(FTS_MATCH_TOKEN_ERROR);
  }
  return condition;
}

/**
 * `has(names, k) AND toFloat64OrNull(values[indexOf(names, k)]) <op> v`.
 * A value that does not parse (NULL) matches neither the comparison nor its
 * `not`. `'inf'` and `'1e400'` parse to `inf` and compare as infinity;
 * `'nan'` parses to `nan`, which no comparison matches but `not` does.
 * Reads events_core, whose metadata values are cut at 200 code points, so a
 * longer value parses from its cut. This is an accepted approximation.
 */
function lowerNumericMetadata(
  eb: EventsExpressionBuilder,
  { field, op, value }: ConditionOf<"numberObject">,
): Condition[] {
  const names = eb.ref("e.metadata_names");
  const key = eb.val(field.key);
  const entry = firstMetadataValue(names, eb.ref("e.metadata_values"), key);
  return numericEntryConditions(has(names, key), entry, op, value);
}

/**
 * `presence AND toFloat64OrNull(entry) <op> value`, the numeric comparison of
 * one metadata entry guarded by the presence of its key.
 */
function numericEntryConditions(
  presence: Condition,
  entry: Expression<string>,
  op: ConditionOf<"numberObject">["op"],
  value: number,
): Condition[] {
  return [
    presence,
    ops(toFloat64OrNull(entry), op, typedValue<number>(value, "Float64")),
  ];
}

/**
 * The conjuncts of a string key condition: `has(names, k)`, an index
 * prefilter where one applies, then the comparison of the key's first entry.
 */
function lowerStringMetadata(
  eb: EventsExpressionBuilder,
  { field, op, value: search }: ConditionOf<"stringObject">,
): Condition[] {
  const names = eb.ref("e.metadata_names");
  const values = eb.ref("e.metadata_values");
  const key = eb.val(field.key);
  const hasKey = has(names, key);
  const entry = firstMetadataValue(names, values, key);
  const bound = eb.val(search);

  switch (op) {
    case "=": {
      const equal = eb(entry, "=", bound);
      return hasFtsSearchToken(search)
        ? [hasKey, metadataTokenPrefilter(values, search, op), equal]
        : [hasKey, equal];
    }
    case "contains":
      return [
        hasKey,
        metadataSubstringPrefilter(values, search, op),
        eb(position(entry, bound), ">", literal(0)),
      ];
    case "does not contain":
      return [hasKey, eb(position(entry, bound), "=", literal(0))];
    case "starts with":
      return [
        hasKey,
        metadataSubstringPrefilter(values, search, op),
        eb.parens(startsWith(entry, bound)),
      ];
    case "ends with":
      return [
        hasKey,
        metadataSubstringPrefilter(values, search, op),
        eb.parens(endsWith(entry, bound)),
      ];
    case "is set":
      return [hasKey];
    case "is not set":
      return [eb.not(eb.parens(hasKey))];
    case FTS_MATCH_OPERATOR:
      return [
        hasKey,
        metadataTokenPrefilter(values, search, op),
        eb(position(entry, bound), ">", literal(0)),
      ];
  }
}

/**
 * `search`, or `InvalidRequestError` for what `predicateSearchSchema` rejects
 * too: an empty text (it would match every row), an empty scope list, or a
 * scope outside `TracingSearchType` (both would match none).
 */
function checkSearch(search: PredicateSearch): PredicateSearch {
  if (search.text.length === 0) {
    throw new InvalidRequestError("Search text must not be empty.");
  }
  if (search.scopes.length === 0) {
    throw new InvalidRequestError(TRACING_SEARCH_TYPE_REQUIRED_MESSAGE);
  }
  const unknown = search.scopes.filter(
    (scope) => !TracingSearchType.safeParse(scope).success,
  );
  if (unknown.length > 0) {
    throw new InvalidRequestError(
      `Unknown search scope ${JSON.stringify(unknown)}.`,
    );
  }
  return search;
}

/** A search text and its `LIKE '%text%'` pattern. */
type SearchText = { text: string; pattern: string };

const searchText = (text: string): SearchText => ({
  text,
  pattern: `%${escapeSqlLikePattern(text)}%`,
});

/** The search disjuncts one search column contributes. */
type SearchMatcher = (
  eb: EventsExpressionBuilder,
  search: SearchText,
) => Condition[];

/** The search lanes in the order their disjuncts are emitted. */
const SEARCH_LANES: readonly TracingSearchType[] = TracingSearchType.options;

/**
 * `column ILIKE pattern`, AND-ed with the text-index prefilter when the text
 * has a search token.
 */
const ioLike = (
  eb: EventsExpressionBuilder,
  column: Expression<string>,
  { text, pattern }: SearchText,
): Condition => {
  const bound = eb.val(pattern);
  const match = eb(column, "ilike", bound);
  return hasFtsSearchToken(text)
    ? eb.and([match, textTokenPrefilter(column, bound)])
    : match;
};

/**
 * An input/output match: `ioLike` for the text, and again for its
 * `\uXXXX`-escaped form when that differs (JSON written with `ensure_ascii`).
 */
const ioMatcher =
  (column: "e.input" | "e.output"): SearchMatcher =>
  (eb, search) => {
    const escaped = searchText(toJsonUnicodeEscaped(search.text));
    return [
      ioLike(eb, eb.ref(column), search),
      ...(escaped.text !== search.text
        ? [ioLike(eb, eb.ref(column), escaped)]
        : []),
    ];
  };

/**
 * Search matchers per search column of `eventsPredicateSource`: ids by exact
 * equality (their bloom filter and the primary key), names by
 * `lower(col) LIKE lower('%text%')` (their ngram index), input and output by
 * `ioMatcher`.
 */
const SEARCH_MATCHERS: Record<string, SearchMatcher> = {
  span_id: (eb, { text }) => [eb("e.span_id", "=", eb.val(text))],
  trace_id: (eb, { text }) => [eb("e.trace_id", "=", eb.val(text))],
  name: (eb, { pattern }) => [ngramLike(eb.ref("e.name"), pattern)],
  trace_name: (eb, { pattern }) => [ngramLike(eb.ref("e.trace_name"), pattern)],
  user_id: (eb, { pattern }) => [ngramLike(eb.ref("e.user_id"), pattern)],
  session_id: (eb, { pattern }) => [ngramLike(eb.ref("e.session_id"), pattern)],
  input: ioMatcher("e.input"),
  output: ioMatcher("e.output"),
};

/** The matcher of a search column. Throws `QueryCompileError` without one. */
function searchMatcher(column: string): SearchMatcher {
  const matcher = SEARCH_MATCHERS[column];
  if (!matcher) {
    throw new QueryCompileError(`No search matcher for column '${column}'.`);
  }
  return matcher;
}

/**
 * The search disjuncts in `SEARCH_LANES` order, each lane's columns in
 * `eventsPredicateSource.searchScopes` order. Throws `QueryCompileError`
 * when the scopes have no search column.
 */
function searchDisjuncts(
  eb: EventsExpressionBuilder,
  { text, scopes }: PredicateSearch,
): Condition[] {
  const search = searchText(text);
  const disjuncts = SEARCH_LANES.filter((lane) =>
    scopes.includes(lane),
  ).flatMap((lane) =>
    eventsPredicateSource.searchScopes[lane].flatMap((column) =>
      searchMatcher(column)(eb, search),
    ),
  );
  if (disjuncts.length === 0) {
    throw new QueryCompileError(
      `No search column for scopes ${JSON.stringify(scopes)}.`,
    );
  }
  return disjuncts;
}
