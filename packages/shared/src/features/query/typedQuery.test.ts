// Type-level checks of the typed dashboard queries: each `@ts-expect-error`
// line is a field, filter column or filter value the view and version reject,
// so typecheck fails if the types start accepting it. The last case runs: a
// `view` on the query object must not replace the view the fields were typed
// for.
import { describe, expect, it } from "vitest";
import {
  dashboardQuery,
  mappedViewFilters,
  type TypedQuery,
} from "./typedQuery";
import { type ViewVersion } from "./types";

const queryWindow = {
  timeDimension: null,
  fromTimestamp: "2026-01-01T00:00:00.000Z",
  toTimestamp: "2026-01-02T00:00:00.000Z",
  orderBy: null,
};

describe("TypedQuery", () => {
  it("accepts fields the view has and rejects the rest", () => {
    const _query: TypedQuery<"observations", "v2"> = {
      ...queryWindow,
      view: "observations",
      dimensions: [{ field: "traceName" }],
      metrics: [{ measure: "traceId", aggregation: "uniq" }],
      filters: [
        { column: "type", operator: "=", value: "SPAN", type: "string" },
        {
          column: "start_time",
          operator: ">",
          value: new Date(),
          type: "datetime",
        },
      ],
      // @ts-expect-error `observations` has no `bogus` dimension
      entityDimension: { field: "bogus" },
    };

    const _wrongFields: TypedQuery<"traces", "v1"> = {
      ...queryWindow,
      view: "traces",
      // @ts-expect-error `traces` names its trace-name dimension `name`
      dimensions: [{ field: "traceName" }],
      // @ts-expect-error `traces` has no `timeToFirstToken` measure
      metrics: [{ measure: "timeToFirstToken", aggregation: "avg" }],
      filters: [
        // @ts-expect-error no `…Name` fallback: the filter column is `name`
        { column: "traceName", operator: "=", value: "a", type: "string" },
      ],
    };
  });

  it("rejects a v2-only field on v1 and on a run-time version", () => {
    dashboardQuery("v2", "observations", {
      ...queryWindow,
      dimensions: [],
      metrics: [{ measure: "traceId", aggregation: "uniq" }],
      filters: [],
    });
    dashboardQuery("v1", "observations", {
      ...queryWindow,
      dimensions: [],
      // @ts-expect-error `traceId` is a measure of v2 observations only
      metrics: [{ measure: "traceId", aggregation: "uniq" }],
      filters: [],
    });
    // A function result, so tsc keeps the union instead of narrowing to "v1"
    const runTimeVersion = (): ViewVersion => "v1";
    dashboardQuery(runTimeVersion(), "observations", {
      ...queryWindow,
      // @ts-expect-error `isRootObservation` is a dimension of v2 observations only
      dimensions: [{ field: "isRootObservation" }],
      metrics: [],
      filters: [],
    });
    dashboardQuery(runTimeVersion(), "traces", {
      ...queryWindow,
      dimensions: [],
      metrics: [],
      filters: [
        // @ts-expect-error `timestamp` is the time dimension of v1 traces only
        {
          column: "timestamp",
          operator: ">",
          value: new Date(),
          type: "datetime",
        },
      ],
    });
  });

  it("checks literal filter columns and takes mapped filters unchecked", () => {
    const globalFilters = mappedViewFilters([
      { column: "anyColumn", operator: "=", value: "a", type: "string" },
    ]);
    dashboardQuery("v2", "observations", {
      ...queryWindow,
      dimensions: [],
      metrics: [],
      filters: [
        ...globalFilters,
        {
          column: "isRootObservation",
          operator: "=",
          value: true,
          type: "boolean",
        },
        {
          column: "metadata",
          operator: "=",
          key: "region",
          value: "eu",
          type: "stringObject",
        },
      ],
    });
    // A rejected literal is probed without mapped filters: next to a spread,
    // tsc reports it on every element instead of on the literal.
    dashboardQuery("v2", "observations", {
      ...queryWindow,
      dimensions: [],
      metrics: [],
      filters: [
        // @ts-expect-error `usageType` is a `pairExpand` dimension, which no filter can target
        { column: "usageType", operator: "=", value: "input", type: "string" },
        // @ts-expect-error a `string` filter takes a string value
        { column: "type", operator: "=", value: 1, type: "string" },
      ],
    });
    dashboardQuery("v2", "billable-units", {
      ...queryWindow,
      dimensions: [],
      metrics: [],
      filters: [
        // @ts-expect-error billable units take no `metadata` filter
        {
          column: "metadata",
          operator: "=",
          key: "region",
          value: "eu",
          type: "stringObject",
        },
      ],
    });
  });

  it("keeps the view it checked the fields against", () => {
    const parts = {
      ...queryWindow,
      view: "traces",
      dimensions: [],
      metrics: [],
      filters: [],
    };

    expect(dashboardQuery("v2", "observations", parts).view).toBe(
      "observations",
    );
  });
});
