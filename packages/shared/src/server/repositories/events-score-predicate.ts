/**
 * Lowers score conditions of the events source (`scores_avg`,
 * `score_categories`, `score_booleans` and their `trace_` variants) to Kysely
 * conditions over the score aggregates an events row selection joins:
 * `__lf_s`, the observation scores, and `__lf_ts`, the trace scores
 * ({@link ScoreAggregatesExpressionBuilder}). Rejects with `QueryCompileError`
 * a condition on any other field (the caller sorts score fields apart) and one
 * that reads an aggregate the query does not join; with `InvalidRequestError`
 * a condition type the field does not take. Every score field takes `null`.
 *
 * The observation-score fields are level-agnostic: a condition on one matches
 * a score at observation (`__lf_s`) or trace (`__lf_ts`) level, so a
 * trace-level score, which only lands in `__lf_ts`, still matches a filter on
 * the unified Scores column. The `trace_` fields read `__lf_ts` only.
 */
import { expressionBuilder, type ExpressionBuilder } from "kysely";

import { InvalidRequestError } from "../../errors/InvalidRequestError";
import type { PredicateCondition } from "../../query-ast/predicate";
import {
  eventsPredicateSource,
  type PredicateSourceField,
  resolvePredicateSourceField,
} from "../../query-ast/sources";
import { QueryCompileError } from "../query-ast/errors";
import {
  arrayFilter,
  empty,
  has,
  hasAny,
  literal,
  tupleElement,
  typedValue,
} from "../query-ast/extensions";
import type { Condition } from "./events-predicate";
import {
  type ScoreArrays,
  scoreBooleanEntryParam,
  scoreCategoryEntriesParam,
} from "./events-score-aggregates";

/** The aggregate columns a condition reads, as the aggregates type them. */
type ScoreAggregateColumns = Pick<
  ScoreArrays,
  "scores_avg" | "score_categories" | "score_booleans"
>;

/**
 * The expression builder of a query that joins the score aggregates `R`
 * (observation aggregate `__lf_s`, trace aggregate `__lf_ts`), each with
 * {@link ScoreAggregateColumns}:
 *
 * - default (`"__lf_s" | "__lf_ts"`): fits `events as e left join
 *   __lf_scores_agg as __lf_s … left join __lf_trace_scores_agg as __lf_ts …`;
 * - `<"__lf_ts">`: also fits a query that joins only `__lf_ts`; one without
 *   `__lf_ts` fits neither;
 * - `<"__lf_s">`: fits a query that joins only `__lf_s`, but only a `null`
 *   condition on an observation-score field lowers on it; every other
 *   condition reads `__lf_ts` too and throws.
 *
 * It checks the aliases and their column names, not the column types; the
 * aggregates' return types check those.
 */
export type ScoreAggregatesExpressionBuilder<
  R extends ScoreRelation = ScoreRelation,
> = ExpressionBuilder<{ [K in R]: ScoreAggregateColumns }, R>;

/** Combines values the query's builder built; reads no relation itself. */
const ops = expressionBuilder<Record<string, never>, never>();

/** Score condition types, in error-message order. */
const SCORE_CONDITION_TYPES = [
  "numberObject",
  "categoryOptions",
  "booleanObject",
] as const;
/** The condition types a score field takes, one per field. */
type ScoreConditionType = (typeof SCORE_CONDITION_TYPES)[number];

/** A condition of one of the {@link ScoreConditionType}s. */
type ScoreCondition = Extract<PredicateCondition, { type: ScoreConditionType }>;

const isScoreCondition = (
  condition: PredicateCondition,
): condition is ScoreCondition =>
  (SCORE_CONDITION_TYPES as readonly string[]).includes(condition.type);

/**
 * A score aggregate an events row selection joins, by alias. The `__lf_`
 * prefix is one no export score column takes, so a score name never shadows
 * it (`events-batch-export-format.ts`).
 */
type ScoreRelation = "__lf_s" | "__lf_ts";

/** A {@link SCORE_FIELDS} entry. */
type ScoreField = {
  column: keyof ScoreAggregateColumns;
  relations: ReadonlyArray<ScoreRelation>;
};

/**
 * A score field, by events source field id: the aggregate column it reads,
 * and the score aggregates, its own level first: both levels for the
 * observation-score fields, `__lf_ts` for the `trace_` fields. Condition types and
 * operators are checked against the resolved source field.
 */
const SCORE_FIELDS: Record<string, ScoreField> = {
  scores_avg: { column: "scores_avg", relations: ["__lf_s", "__lf_ts"] },
  score_categories: {
    column: "score_categories",
    relations: ["__lf_s", "__lf_ts"],
  },
  score_booleans: {
    column: "score_booleans",
    relations: ["__lf_s", "__lf_ts"],
  },
  trace_scores_avg: { column: "scores_avg", relations: ["__lf_ts"] },
  trace_score_categories: {
    column: "score_categories",
    relations: ["__lf_ts"],
  },
  trace_score_booleans: { column: "score_booleans", relations: ["__lf_ts"] },
};

const NUMBER_BIND_TYPE = "Decimal128(12)";

/**
 * Lowers `condition`, a score condition of the events source, over the score
 * aggregates `joined` (`R`, the aliases `eb`'s query joins).
 *
 * - `joined`: `["__lf_s", "__lf_ts"]` for the batch export, `["__lf_ts"]` for
 *   a query joining trace scores only.
 * - An observation-score condition is the union of the condition on `__lf_s`
 *   and on `__lf_ts`:
 *   - OR for an existence check (numeric operators, `any of`, boolean `=`);
 *   - AND for an exclusion (`none of`, boolean `<>`): a score must be missing
 *     at both levels (De Morgan), not at one.
 *
 * Errors:
 * - `QueryCompileError`: a field that is not a score field.
 * - `QueryCompileError`: a condition reading an aggregate missing from
 *   `joined`: any observation-score condition on a query that joins only
 *   `__lf_ts`; any but a `null` one on a query that joins only `__lf_s`.
 * - `InvalidRequestError`: a condition type or operator the field does not
 *   take.
 * - Type error at `eb`: a `joined` alias the query lacks; Kysely reports it
 *   deep in its builder types.
 */
export const lowerEventsScoreCondition = <R extends ScoreRelation>(
  eb: ScoreAggregatesExpressionBuilder<NoInfer<R>>,
  condition: PredicateCondition,
  joined: ReadonlyArray<R>,
): Condition => {
  const { field, column, relations } = scoreFieldOf(condition);
  if (condition.type === "null") {
    // A null condition reads its field's own level only.
    const [relation] = joinedRelationsOf(
      condition,
      relations.slice(0, 1),
      joined,
    );
    return lowerNullOn(eb, relation, column, condition.op);
  }
  const scoreCondition = scoreConditionOf(field, condition);
  const levels = joinedRelationsOf(condition, relations, joined);
  if (levels.length === 1) {
    return lowerOn(eb, levels[0], scoreCondition);
  }
  const exclusion =
    (scoreCondition.type === "categoryOptions" &&
      scoreCondition.op === "none of") ||
    (scoreCondition.type === "booleanObject" && scoreCondition.op === "<>");
  const conditions = levels.map((relation) =>
    ops.parens(lowerOn(eb, relation, scoreCondition)),
  );
  return exclusion ? ops.and(conditions) : ops.or(conditions);
};

/**
 * `relations`, the score aggregates `condition` reads, narrowed to `joined`.
 * Throws `QueryCompileError` for one missing from `joined` (a caller bug: the
 * caller joins what its filters read).
 */
function joinedRelationsOf<R extends ScoreRelation>(
  condition: PredicateCondition,
  relations: ReadonlyArray<ScoreRelation>,
  joined: ReadonlyArray<R>,
): R[] {
  return relations.map((relation) => {
    if (!isJoined(joined, relation)) {
      throw new QueryCompileError(
        `'${condition.field.id}' reads the score aggregate '${relation}', which the query does not join.`,
      );
    }
    return relation;
  });
}

/** Whether `relation` is one of `joined`, narrowing it to their type. */
function isJoined<R extends ScoreRelation>(
  joined: ReadonlyArray<R>,
  relation: ScoreRelation,
): relation is R {
  return joined.some((alias) => alias === relation);
}

/**
 * The score field `condition` names, with its {@link SCORE_FIELDS} entry.
 * Throws `QueryCompileError` for a field that is not a score field (a caller
 * bug: callers pass score filters only).
 */
function scoreFieldOf(
  condition: PredicateCondition,
): ScoreField & { field: PredicateSourceField } {
  const field = resolvePredicateSourceField(
    eventsPredicateSource,
    condition.field.id,
  );
  const scoreField = field === undefined ? undefined : SCORE_FIELDS[field.id];
  if (field === undefined || scoreField === undefined) {
    throw new QueryCompileError(
      `'${condition.field.id}' is not a score field of the events source.`,
    );
  }
  return { field, ...scoreField };
}

/**
 * `condition` on `field` narrowed to a {@link ScoreCondition}. Throws
 * `InvalidRequestError` for a condition type or operator the field does not
 * take (a user filter, e.g. `stringOptions` on `score_categories`).
 */
function scoreConditionOf(
  field: PredicateSourceField,
  condition: PredicateCondition,
): ScoreCondition {
  // `isScoreCondition` also rejects `stringOptions`, which the source accepts
  // on categorical fields but `lowerOn` cannot lower.
  if (
    !isScoreCondition(condition) ||
    !field.operators[condition.type]?.includes(condition.op)
  ) {
    throw new InvalidRequestError(
      `Invalid filter '${condition.type}' with operator '${condition.op}' for column '${condition.field.id}'. The column takes ${acceptedConditionsOf(field)}.`,
    );
  }
  return condition;
}

/** The score condition types `field` takes, each with its operators. */
function acceptedConditionsOf(field: PredicateSourceField): string {
  return SCORE_CONDITION_TYPES.flatMap((type) => {
    const operators = field.operators[type];
    return operators ? [`'${type}' (${operators.join(", ")})`] : [];
  }).join(", ");
}

/**
 * A `null` condition with operator `op` on `column` of the score aggregate
 * `relation`. The left-joined score arrays are `[]`, never NULL, so `is null`
 * excludes every row and `is not null` is a no-op. Rendered as the events
 * list renders it, on the field's own aggregate only; becomes `empty` /
 * `notEmpty` once the events list compiles through this lowering too. `R`:
 * the joined aggregates, as in {@link lowerEventsScoreCondition}.
 */
function lowerNullOn<R extends ScoreRelation>(
  eb: ScoreAggregatesExpressionBuilder<R>,
  relation: R,
  column: keyof ScoreAggregateColumns,
  op: Extract<PredicateCondition, { type: "null" }>["op"],
): Condition {
  return ops(
    eb.ref(`${relation}.${column}`),
    op === "is null" ? "is" : "is not",
    null,
  );
}

/** `condition` on the score aggregate `relation`, one of the joined `R`. */
function lowerOn<R extends ScoreRelation>(
  eb: ScoreAggregatesExpressionBuilder<R>,
  relation: R,
  condition: ScoreCondition,
): Condition {
  switch (condition.type) {
    case "numberObject":
      // empty(arrayFilter(x -> x.1 = <key> and x.2 <op> <value>, scores_avg)) = 0
      return ops(
        empty(
          arrayFilter(
            (score) =>
              ops.and([
                ops(
                  tupleElement(score, "1"),
                  "=",
                  typedValue(condition.field.key, "String"),
                ),
                ops(
                  tupleElement(score, "2"),
                  condition.op,
                  typedValue(condition.value, NUMBER_BIND_TYPE),
                ),
              ]),
            [eb.ref(`${relation}.scores_avg`)],
          ),
        ),
        "=",
        literal(0),
      );
    case "categoryOptions": {
      const matches = hasAny(
        eb.ref(`${relation}.score_categories`),
        scoreCategoryEntriesParam(condition.field.key, condition.value),
      );
      return condition.op === "none of" ? ops.not(matches) : matches;
    }
    case "booleanObject": {
      const matches = has(
        eb.ref(`${relation}.score_booleans`),
        scoreBooleanEntryParam(condition.field.key, condition.value),
      );
      return condition.op === "<>" ? ops.not(matches) : matches;
    }
  }
}
