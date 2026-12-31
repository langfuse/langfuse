// Pins that the v2 observations AST registry declares the same entries as
// eventsObservationsView, and that every entry compiles. Needs no ClickHouse;
// eventsObservationsRegistry.golden.test.ts runs entries on local ClickHouse.

import { describe, expect, it } from "vitest";

import { compileClickhouseQuery } from "../../../server/query-ast/compile";
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import { QueryCompileError } from "../../../server/query-ast/errors";
import {
  arrayJoin,
  literal,
  withoutDedup,
} from "../../../server/query-ast/extensions";
import type { ClickHouseDatabase } from "../../../server/query-ast/schema";
import { eventsObservationsView } from "../dataModel";
import type { ViewDeclarationType } from "../types";
import { type AliasableExpression, type ExpressionBuilder } from "kysely";
import { eventsObservationsAstView } from "./eventsObservationsQuery";
import {
  EVENTS_OBSERVATIONS_DIMENSIONS,
  EVENTS_OBSERVATIONS_MEASURES,
  aggregationSlot,
  eventsObservationsScoresJoin,
} from "./eventsObservationsRegistry";
import { TEST_FIXTURE_REASON } from "../../../server/query-ast/__tests__/testFixtureReason";

// select … from events_truncated as e left join scores on <join>
// (with no WHERE filter, `events_truncated` routes to `events_core`, the
// view's `baseCte`)
const baseQuery = () =>
  getClickhouseKysely()
    .selectFrom("events_truncated as e")
    .$call(withoutDedup(["scores"], TEST_FIXTURE_REASON))
    .leftJoin("scores", (join) => join.on(eventsObservationsScoresJoin));

/** Builder of {@link baseQuery}'s select list. */
type QueryBuilder = ExpressionBuilder<
  {
    e: ClickHouseDatabase["events_truncated"];
    scores: ClickHouseDatabase["scores"];
  },
  "e" | "scores"
>;

type Case = {
  /** Plain-identifier output name of the case. */
  key: string;
  build: (eb: QueryBuilder) => AliasableExpression<unknown>;
};

const view: ViewDeclarationType = eventsObservationsView;

/** One case per registry entry, at the two-level query's level. */
function registryCases(): Case[] {
  const cases: Case[] = [];
  for (const [name, entry] of Object.entries(EVENTS_OBSERVATIONS_DIMENSIONS)) {
    cases.push({
      key: `dimension_${name}`,
      build: (eb) => entry.expression(eb),
    });
    const pairExpand = "pairExpand" in entry ? entry.pairExpand : undefined;
    if (pairExpand) {
      cases.push({
        key: `pair_values_${name}`,
        build: (eb) => pairExpand.values(eb),
      });
    }
  }
  for (const [name, entry] of Object.entries(EVENTS_OBSERVATIONS_MEASURES)) {
    cases.push({
      key: `measure_${name}`,
      build: (eb) =>
        "aggs" in entry ? entry.expression(eb, "two") : entry.expression(eb),
    });
  }
  cases.push({
    key: "scores_join",
    build: (eb) => eventsObservationsScoresJoin(eb),
  });
  return cases;
}

describe("v2 observations registry", () => {
  it("has an entry for every dimension and measure of the view, in order", () => {
    expect(Object.keys(EVENTS_OBSERVATIONS_DIMENSIONS)).toEqual(
      Object.keys(view.dimensions),
    );
    expect(Object.keys(EVENTS_OBSERVATIONS_MEASURES)).toEqual(
      Object.keys(view.measures),
    );
    expect(Object.keys(view.tableRelations)).toEqual(["scores"]);
  });

  it("declares the view's aggregation slots, measure dependencies and pair-expanded aliases", () => {
    for (const [name, entry] of Object.entries(EVENTS_OBSERVATIONS_MEASURES)) {
      const { aggs, requiresDimension, relationTable } = view.measures[name];
      expect(
        {
          aggs: "aggs" in entry ? entry.aggs : undefined,
          requiresDimension:
            "requiresDimension" in entry ? entry.requiresDimension : undefined,
          relationTable:
            "relationTable" in entry ? entry.relationTable : undefined,
        },
        name,
      ).toEqual({ aggs, requiresDimension, relationTable });
    }
    for (const [name, entry] of Object.entries(
      EVENTS_OBSERVATIONS_DIMENSIONS,
    )) {
      expect(
        "pairExpand" in entry ? entry.pairExpand?.valueAlias : undefined,
        name,
      ).toEqual(view.dimensions[name].pairExpand?.valueAlias);
    }
  });

  it("types every exploded or pair-expanded dimension as an array, and lowers a filter for every other", () => {
    // A check that does not apply to a dimension reads `true`, so every
    // dimension must come out `{ array: true, filter: true }`.
    for (const [name, entry] of Object.entries(
      EVENTS_OBSERVATIONS_DIMENSIONS,
    )) {
      const { explodeArray, pairExpand } = view.dimensions[name];
      expect(
        {
          array: explodeArray || pairExpand ? entry.array : true,
          filter: pairExpand
            ? true
            : "filter" in entry && entry.filter !== undefined,
        },
        name,
      ).toEqual({ array: true, filter: true });
    }
  });

  it("compiles every entry in one query on events_core", () => {
    // The requiresDimension measures read aliases only an ARRAY JOIN defines.
    const query = baseQuery()
      .$call(
        arrayJoin((eb) => ({
          calledToolNames:
            EVENTS_OBSERVATIONS_DIMENSIONS.calledToolNames.expression(eb),
          cost_value:
            EVENTS_OBSERVATIONS_DIMENSIONS.costType.pairExpand.values(eb),
          usage_value:
            EVENTS_OBSERVATIONS_DIMENSIONS.usageType.pairExpand.values(eb),
        })),
      )
      .select((eb: QueryBuilder) =>
        registryCases().map((c) => c.build(eb).as(c.key)),
      );
    const { sql } = compileClickhouseQuery(query, "project-1");
    expect(sql).toContain("from events_core as e");
  });

  it("lowers aiGatewayGroupId arrayOptions filters directly against metadata_names on events_core", () => {
    const built = eventsObservationsAstView.build(
      {
        view: "observations",
        dimensions: [],
        metrics: [{ measure: "totalCost", aggregation: "sum" }],
        filters: [
          {
            column: "aiGatewayGroupId",
            type: "arrayOptions",
            operator: "any of",
            value: ["group-1", "group-2"],
          },
        ],
        timeDimension: null,
        fromTimestamp: "2026-12-01T00:00:00.000Z",
        toTimestamp: "2026-12-08T00:00:00.000Z",
        orderBy: null,
      },
      eventsObservationsView,
      {
        projectId: "project-1",
        extraEventsConditions: [],
        version: "v2",
        chartConfig: undefined,
        enableSingleLevelOptimization: true,
        skipScoresFinal: false,
        rootEventConditionMaxWindowHours: 24,
      },
    );

    expect(built.query).toContain("from events_core as e");
    expect(built.query).toMatch(
      /hasAny\(e\.metadata_names,\s*\{p\d+:Array\(String\)\}\)/,
    );
    expect(built.query).toContain("e.service_name = 'langfuse-ai-gateway'");
    expect(Object.values(built.parameters)).toContainEqual([
      "langfuse.gateway.groups.group-1",
      "langfuse.gateway.groups.group-2",
    ]);

    const notNullBuilt = eventsObservationsAstView.build(
      {
        view: "observations",
        dimensions: [],
        metrics: [{ measure: "count", aggregation: "count" }],
        filters: [
          {
            column: "aiGatewayGroupId",
            type: "null",
            operator: "is not null",
            value: "",
          },
        ],
        timeDimension: null,
        fromTimestamp: "2026-12-01T00:00:00.000Z",
        toTimestamp: "2026-12-08T00:00:00.000Z",
        orderBy: null,
      },
      eventsObservationsView,
      {
        projectId: "project-1",
        extraEventsConditions: [],
        version: "v2",
        chartConfig: undefined,
        enableSingleLevelOptimization: true,
        skipScoresFinal: false,
        rootEventConditionMaxWindowHours: 24,
      },
    );
    expect(notNullBuilt.query).toContain("from events_core as e");
    expect(notNullBuilt.query).toContain("arrayExists(");
    expect(notNullBuilt.query).toContain(
      "startsWith(name, 'langfuse.gateway.groups.')",
    );
    expect(notNullBuilt.query).toContain(
      "e.service_name = 'langfuse-ai-gateway'",
    );
  });

  it("rejects a slot the measure does not declare", () => {
    const apply = () =>
      // @ts-expect-error "agg2" is not a declared slot
      aggregationSlot({ agg1: "any" }, "two")("agg2", literal(1));
    expect(apply).toThrow(QueryCompileError);
    expect(apply).toThrow('Measure has no aggregation slot "agg2".');
  });
});
