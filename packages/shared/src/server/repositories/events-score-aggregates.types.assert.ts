import { expressionBuilder, type Expression } from "kysely";

import type { PredicateCondition } from "../../query-ast/predicate";
import { getClickhouseKysely } from "../query-ast/dialect";
import {
  concat,
  groupArrayIf,
  groupUniqArrayIf,
  has,
  hasAll,
  hasAny,
  literal,
  lowerUTF8,
  tuple,
  typedValue,
} from "../query-ast/extensions";
import {
  type ScoreArrays,
  traceScoresAggregate,
} from "./events-score-aggregates";
import {
  lowerEventsScoreCondition,
  type ScoreAggregatesExpressionBuilder,
} from "./events-score-predicate";

/**
 * Compile-time assertions that the score aggregates' encodings and the
 * partial-join builder type hold: a plain string where an encoded entry
 * belongs, a reordered `scores_avg` tuple, or a score condition on a query
 * that lacks an alias it names fails `tsc`. Never called at runtime; every
 * `@ts-expect-error` must stay a real error. knip treats `*types.assert.ts`
 * as an entry, so nothing needs to import it.
 */
export function scoreAggregateTypeAssertions(condition: PredicateCondition) {
  const db = getClickhouseKysely();
  const options = { startTimeFrom: null, skipDedup: false };
  const rows = expressionBuilder<
    {
      __lf_tmp: {
        name: string;
        data_type: string;
        string_value: string | null;
        avg_value: number;
      };
    },
    "__lf_tmp"
  >();
  const isBoolean = rows("data_type", "=", literal("BOOLEAN"));

  // Producer side: the column types an aggregate's return type checks.
  // @ts-expect-error a plain `concat` is not a `ScoreBooleanEntry`
  const booleans: Expression<ScoreArrays["score_booleans"]> = groupUniqArrayIf(
    concat(rows.ref("name"), literal(":"), lowerUTF8(rows.ref("string_value"))),
    isBoolean,
  );
  // @ts-expect-error `avg_value` and `string_value` swapped
  const averages: Expression<ScoreArrays["scores_avg"]> = groupArrayIf(
    tuple(
      rows.ref("name"),
      rows.ref("string_value"),
      rows.ref("data_type"),
      rows.ref("avg_value"),
    ),
    isBoolean,
  );

  // Consumer side: a filter's bind against a branded column passed first.
  const filters = (eb: ScoreAggregatesExpressionBuilder) => [
    has(
      eb.ref("__lf_ts.score_booleans"),
      // @ts-expect-error a plain string bind is not a `ScoreBooleanEntry`
      typedValue<string>("a:true", "String"),
    ),
    hasAny(
      eb.ref("__lf_s.score_categories"),
      // @ts-expect-error plain strings are not `ScoreCategoryEntry`s
      typedValue<string[]>(["a:b"], "Array(String)"),
    ),
    hasAll(
      eb.ref("__lf_s.score_categories"),
      // @ts-expect-error plain strings are not `ScoreCategoryEntry`s
      typedValue<string[]>(["a:b"], "Array(String)"),
    ),
  ];

  // A nullable element or `Array(Nullable(String))` against an
  // `Array(String)` type-checks, as ClickHouse accepts it.
  const strings = typedValue<string[]>(["a"], "Array(String)");
  const nullables = [
    has(strings, typedValue<string | null>(null, "Nullable(String)")),
    hasAny(
      strings,
      typedValue<(string | null)[]>([null], "Array(Nullable(String))"),
    ),
    hasAll(
      strings,
      typedValue<(string | null)[]>([null], "Array(Nullable(String))"),
    ),
  ];

  // Partial joins: `joined` names only aliases the query joins.
  const traceScoresOnly = db
    .with("__lf_trace_scores_agg", (qb) => traceScoresAggregate(qb, options))
    .selectFrom("events as e")
    .leftJoin(
      "__lf_trace_scores_agg as __lf_ts",
      "__lf_ts.trace_id",
      "e.trace_id",
    )
    .select("e.span_id");
  traceScoresOnly.where((eb) =>
    // @ts-expect-error the query does not join `__lf_s`
    lowerEventsScoreCondition(eb, condition, ["__lf_s", "__lf_ts"]),
  );
  db.selectFrom("events as e")
    .select("e.span_id")
    // @ts-expect-error the query joins no score aggregate
    .where((eb) => lowerEventsScoreCondition(eb, condition, ["__lf_ts"]));

  return [booleans, averages, filters, nullables];
}
