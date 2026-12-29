// Pins what tsc can't check between the v2 traces AST registry and
// eventsTracesView: per-trace values and aggregation override reads.

import { describe, expect, it } from "vitest";

import { eventsTracesView } from "../dataModel";
import { QueryCompileError } from "../../../server/query-ast/errors";
import { type ViewDeclarationType } from "../types";
import {
  EVENTS_TRACES_DIMENSIONS,
  eventsTracesDimension,
  eventsTracesMeasure,
} from "./eventsTracesRegistry";

const view: ViewDeclarationType = eventsTracesView;

describe("v2 traces registry", () => {
  it("gives a per-trace value to exactly the dimensions the view aggregates", () => {
    // Two copies decide one dimension: `aggregatedPerEntity` in the view
    // forces two levels, `perTrace` is what the inner select then reads.
    const withPerTrace = Object.keys(EVENTS_TRACES_DIMENSIONS).filter(
      (name) => eventsTracesDimension(name).perTrace,
    );
    const aggregated = Object.entries(view.dimensions)
      .filter(([, declaration]) => declaration.aggregatedPerEntity)
      .map(([name]) => name);
    expect(withPerTrace).toEqual(aggregated);
  });

  it("has an expression for every value an aggregation override reads", () => {
    for (const [name, measure] of Object.entries(view.measures)) {
      for (const { reads } of Object.values(
        measure.aggregationOverrides ?? {},
      )) {
        if (reads === undefined) continue;
        expect(
          () => eventsTracesMeasure(name, reads),
          `${name} reads ${reads}`,
        ).not.toThrow();
      }
    }
  });

  it("rejects a read the measure has no override for", () => {
    expect(() => eventsTracesMeasure("uniqueUserIds", "missing")).toThrow(
      QueryCompileError,
    );
  });
});
