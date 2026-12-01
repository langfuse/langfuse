import { describe, expect, it } from "vitest";

import { billableUnitsView, getViewDeclaration } from "../dataModel";
import { SCORES_LISTABLE_COUNT_VIEW, views, viewVersions } from "../types";
import { QueryCompileError } from "../../../server/query-ast/errors";
import { astViewsByDeclaration, defineAstView } from "./astViewQuery";
import type { BillableUnitsDb } from "./billableUnitsRegistry";
import { eventsTracesAstView } from "./eventsTracesQuery";
import { AST_VIEWS } from "./queryBuilder";

describe("AST view dispatch", () => {
  // Fails when a view moves onto or off the query AST, and when the
  // declaration `getViewDeclaration` returns is not the object an AST view
  // serves (a copy falls back to SQL text).
  it("leaves exactly these declarations off the AST view map", () => {
    const onSqlText = viewVersions.options.flatMap((version) =>
      [...views.options, SCORES_LISTABLE_COUNT_VIEW]
        .filter((name) => !AST_VIEWS.has(getViewDeclaration(name, version)))
        .map((name) => `${version}:${name}`),
    );
    expect(onSqlText).toEqual([
      "v1:traces",
      "v1:observations",
      "v1:scores-numeric",
      "v1:scores-categorical",
      "v1:scores-boolean",
      "v1:scores-listable-count",
    ]);
  });

  it("throws for a declaration that two AST views serve", () => {
    expect(() =>
      astViewsByDeclaration([eventsTracesAstView, eventsTracesAstView]),
    ).toThrow('View "events_traces" is served by two AST views.');
  });

  // The driver's guard for a plan of level `two` on a view without
  // `perEntity`. The query has no filters, metrics or dimensions, and the
  // guard runs right after `plan`, so only `plan` runs.
  it("throws for a level-two plan on a view without perEntity", () => {
    const unreachable = () => {
      throw new Error("not called");
    };
    const singleOnly = defineAstView<BillableUnitsDb, "b", never>({
      serves: [billableUnitsView],
      lowerFilter: unreachable,
      plan: () => ({ level: "two" }),
      source: unreachable,
      dimension: unreachable,
      measure: unreachable,
      bucketValues: unreachable,
    });
    const build = () =>
      singleOnly.build(
        {
          view: "billable-units",
          dimensions: [],
          metrics: [],
          filters: [],
          timeDimension: null,
          fromTimestamp: "2026-01-07T00:00:00.000Z",
          toTimestamp: "2026-01-07T06:00:00.000Z",
          orderBy: null,
        },
        billableUnitsView,
        {
          projectId: "project",
          version: "v2",
          chartConfig: undefined,
          enableSingleLevelOptimization: false,
          skipScoresFinal: false,
          rootEventConditionMaxWindowHours: 0,
        },
      );
    expect(build).toThrow(QueryCompileError);
    expect(build).toThrow(
      'View "billable_units" has no perEntity, so its plan cannot be level two.',
    );
  });
});
