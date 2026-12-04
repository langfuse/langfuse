import { expect, it } from "vitest";
import { rowsToSignal } from "./metricsQuery";
import type { QueryRequest } from "./patch/queryRequest";

const latency: Extract<QueryRequest, { op: "metrics" }> = {
  op: "metrics",
  measure: "latency",
  aggregation: "avg",
  rangeDays: 14,
  timeSeries: false,
  granularity: "day",
  metadataKey: "gen_ai.agent.name",
  filterValue: "Support",
  column: "",
  columnValue: "",
  dimension: "",
};

it("treats an empty average as zero", () => {
  // ClickHouse returns one row with a null average when no span matches the key.
  expect(rowsToSignal(latency, [{ avg_latency: null }])).toEqual({
    t: "number",
    v: 0,
  });
  expect(rowsToSignal(latency, [{ avg_latency: 7925.4 }])).toEqual({
    t: "number",
    v: 7925.4,
  });
});
