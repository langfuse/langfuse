import { describe, expect, it } from "vitest";

import { conditionFromFilter } from "../../query-ast/filterStateCodec";
import type { FilterCondition } from "../../types";
import { compileClickhouseQuery } from "../query-ast/compile";
import { getClickhouseKysely } from "../query-ast/dialect";
import { QueryCompileError } from "../query-ast/errors";
import {
  observationScoresAggregate,
  traceScoresAggregate,
} from "./events-score-aggregates";
import { lowerEventsScoreCondition } from "./events-score-predicate";

const options = { startTimeFrom: null, skipDedup: true };

/** Events with only the observation score aggregate joined, as `__lf_s`. */
const observationScoresOnly = () =>
  getClickhouseKysely()
    .with("__lf_scores_agg", (qb) => observationScoresAggregate(qb, options))
    .selectFrom("events as e")
    .leftJoin("__lf_scores_agg as __lf_s", "__lf_s.observation_id", "e.span_id")
    .select("e.span_id");

/** Events with only the trace score aggregate joined, as `__lf_ts`. */
const traceScoresOnly = () =>
  getClickhouseKysely()
    .with("__lf_trace_scores_agg", (qb) => traceScoresAggregate(qb, options))
    .selectFrom("events as e")
    .leftJoin(
      "__lf_trace_scores_agg as __lf_ts",
      "__lf_ts.trace_id",
      "e.trace_id",
    )
    .select("e.span_id");

const numberFilter = (column: string): FilterCondition => ({
  type: "numberObject",
  column,
  operator: ">",
  key: "quality",
  value: 0.5,
});

describe("lowerEventsScoreCondition on a query that joins one score aggregate", () => {
  // The check: every aggregate the condition reads is in `joined`.
  it("rejects an observation-score condition, which reads `__lf_s` and `__lf_ts`, when only `__lf_ts` is joined", () => {
    const condition = conditionFromFilter(numberFilter("scores_avg"));

    expect(() =>
      traceScoresOnly().where((eb) =>
        lowerEventsScoreCondition(eb, condition, ["__lf_ts"]),
      ),
    ).toThrow(
      new QueryCompileError(
        "'scores_avg' reads the score aggregate '__lf_s', which the query does not join.",
      ),
    );
  });

  // A `null` condition reads its field's own level only.
  it("lowers a null condition on an observation-score field when only `__lf_s` is joined", () => {
    const condition = conditionFromFilter({
      type: "null",
      column: "scores_avg",
      operator: "is not null",
      value: "",
    });

    const { sql } = compileClickhouseQuery(
      observationScoresOnly().where((eb) =>
        lowerEventsScoreCondition(eb, condition, ["__lf_s"]),
      ),
      "project",
    );

    expect(sql).toContain("__lf_s.scores_avg is not null");
  });
});
