import type { InferResult } from "kysely";
import { describe, expect, expectTypeOf, it } from "vitest";

import { conditionFromFilter } from "../../query-ast/filterStateCodec";
import type { PredicateCondition } from "../../query-ast/predicate";
import { compileClickhouseQuery } from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import { QueryCompileError } from "../query-ast/errors";
import { withoutDedup } from "../query-ast/extensions";
import {
  type EventsScorePlanInput,
  type EventsScoreSelect,
  eventsScoreSelects,
  eventsScoreSortExpression,
  joinEventsScores,
  planEventsScores,
  whereEventsScores,
  withEventsScoreAggregates,
} from "./events-score-selection";

const keyed = (column: string, key: string) =>
  conditionFromFilter({
    type: "numberObject",
    column,
    operator: ">",
    key,
    value: 0.5,
  });
const nullCondition = conditionFromFilter({
  type: "null",
  column: "scores_avg",
  operator: "is null",
  value: "",
});

/** A filter-only plan input: no sort, no score select. */
const filterOnly: EventsScorePlanInput<never> = {
  conditions: [],
  sort: undefined,
  selects: [],
  observationJoin: "onObservation",
  startTimeFrom: new Date("2026-01-02T00:00:00.000Z"),
  skipDedup: true,
};

/** The events query every step of the selection builds for `input`. */
const compile = <S extends EventsScoreSelect>(
  input: EventsScorePlanInput<S>,
) => {
  const plan = planEventsScores(input);
  const sort = eventsScoreSortExpression(plan);
  return compileClickhouseQuery(
    withEventsScoreAggregates(getClickhouseKysely(), plan)
      .selectFrom("events as e")
      .$call((qb) => joinEventsScores(qb, plan))
      .select("e.span_id")
      .select(eventsScoreSelects(plan))
      .$call((qb) => whereEventsScores(qb, plan))
      .$if(sort !== undefined, (qb) => qb.orderBy(sort!, "desc")),
    "project",
  );
};

describe("planEventsScores", () => {
  it("emits the tuples only on the level a select reads them from", () => {
    const { sql } = compile({
      ...filterOnly,
      selects: ["score_categories_tuples", "trace_scores_avg"],
    });

    expect(sql.match(/as score_categories_tuples/g)).toHaveLength(2);
    expect(sql).toContain(
      "s.score_categories_tuples as score_categories_tuples, ts.scores_avg as trace_scores_avg",
    );
  });

  it("rejects a condition on a field that is not a score field", () => {
    const notScore: PredicateCondition = conditionFromFilter({
      type: "string",
      column: "name",
      operator: "=",
      value: "x",
    });

    expect(() =>
      planEventsScores({
        ...filterOnly,
        conditions: [nullCondition, notScore],
      }),
    ).toThrow(
      new QueryCompileError(
        "'name' is not a score field of the events source.",
      ),
    );
  });

  it("keeps a later CTE and an earlier join of the caller in the builder type", () => {
    const plan = planEventsScores({
      ...filterOnly,
      conditions: [keyed("scores_avg", "quality")],
      selects: ["scores_avg"],
    });
    const query = withEventsScoreAggregates(getClickhouseKysely(), plan)
      .with("qualifying_obs", (qb) =>
        qb.selectFrom("events as e").select("e.span_id"),
      )
      .selectFrom("events as e")
      .innerJoin("traces as t", "t.id", "e.trace_id")
      .$call((qb) => joinEventsScores(qb, plan))
      .select(["e.span_id as id", "t.id as trace_id"])
      .select(eventsScoreSelects(plan))
      .where("e.span_id", "in", (eb) =>
        eb.selectFrom("qualifying_obs").select("span_id"),
      )
      .$call(withoutDedup(["traces"], "the join only shapes the builder type"));

    expectTypeOf<keyof InferResult<typeof query>[number]>().toEqualTypeOf<
      "id" | "trace_id" | "scores_avg"
    >();
    expect(compileClickhouseQuery(query, "project").sql).toContain(
      "inner join traces as t on t.id = e.trace_id and t.project_id = {p1:String} left join scores_agg as s",
    );
  });
});
