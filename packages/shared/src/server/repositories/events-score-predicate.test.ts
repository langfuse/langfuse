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

const options = { startTimeFrom: null, skipDedup: true, tupleEncoding: false };

/** Events with only the observation score aggregate joined, as `s`. */
const observationScoresOnly = () =>
  getClickhouseKysely()
    .with("scores_agg", (qb) => observationScoresAggregate(qb, options))
    .selectFrom("events as e")
    .leftJoin("scores_agg as s", "s.observation_id", "e.span_id")
    .select("e.span_id");

/** Events with only the trace score aggregate joined, as `ts`. */
const traceScoresOnly = () =>
  getClickhouseKysely()
    .with("trace_scores_agg", (qb) => traceScoresAggregate(qb, options))
    .selectFrom("events as e")
    .leftJoin("trace_scores_agg as ts", "ts.trace_id", "e.trace_id")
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
  it("rejects an observation-score condition, which reads `s` and `ts`, when only `ts` is joined", () => {
    const condition = conditionFromFilter(numberFilter("scores_avg"));

    expect(() =>
      traceScoresOnly().where((eb) =>
        lowerEventsScoreCondition(eb, condition, ["ts"]),
      ),
    ).toThrow(
      new QueryCompileError(
        "'scores_avg' reads the score aggregate 's', which the query does not join.",
      ),
    );
  });

  // A `null` condition reads its field's own level only.
  it("lowers a null condition on an observation-score field when only `s` is joined", () => {
    const condition = conditionFromFilter({
      type: "null",
      column: "scores_avg",
      operator: "is not null",
      value: "",
    });

    const { sql } = compileClickhouseQuery(
      observationScoresOnly().where((eb) =>
        lowerEventsScoreCondition(eb, condition, ["s"]),
      ),
      "project",
    );

    expect(sql).toContain("s.scores_avg is not null");
  });
});
