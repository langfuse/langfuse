import { describe, expect, it, vi } from "vitest";

import { LISTABLE_SCORE_TYPES } from "../../../domain/scores";
import { getViewDeclaration } from "../dataModel";
import {
  SCORES_LISTABLE_COUNT_VIEW,
  views,
  viewsV2,
  type QueryType,
} from "../types";
import { QueryBuilder } from "./queryBuilder";
import { shouldSkipScoresDedup } from "../../../server/clickhouse/queryOptions";

// QueryBuilder.build checks the OTEL FINAL optimization before filter lowering.
// Mock it so this stays unit-level and does not need ClickHouse.
vi.mock("../../../server/clickhouse/queryOptions", async (importOriginal) => ({
  SKIP_SCORES_DEDUP_REASON: (
    await importOriginal<
      typeof import("../../../server/clickhouse/queryOptions")
    >()
  ).SKIP_SCORES_DEDUP_REASON,
  shouldSkipObservationsFinal: vi.fn().mockResolvedValue(false),
  shouldSkipScoresDedup: vi.fn().mockReturnValue(false),
  shouldAllowLargeGroupings: vi.fn().mockReturnValue(false),
}));

const baseQuery = {
  view: SCORES_LISTABLE_COUNT_VIEW,
  dimensions: [],
  metrics: [{ measure: "count", aggregation: "count" }],
  filters: [],
  timeDimension: { granularity: "hour" },
  fromTimestamp: "2025-01-01T00:00:00.000Z",
  toTimestamp: "2025-01-02T00:00:00.000Z",
  orderBy: null,
} as unknown as QueryType;

describe("scores-listable-count view (internal-only, powers ScoresOutlierStrip's Count mode)", () => {
  it("is not part of the public views enum", () => {
    expect(views.options).not.toContain(SCORES_LISTABLE_COUNT_VIEW);
    expect(viewsV2.options).not.toContain(SCORES_LISTABLE_COUNT_VIEW);
  });

  it("scopes its segment to every listable score type", () => {
    const view = getViewDeclaration(SCORES_LISTABLE_COUNT_VIEW, "v1");
    expect(view.segments).toEqual([
      {
        column: "data_type",
        operator: "any of",
        value: [...LISTABLE_SCORE_TYPES],
        type: "stringOptions",
      },
    ]);
    // CORRECTION scores are intentionally excluded — they aren't a listable type.
    expect(view.segments[0]?.value).not.toContain("CORRECTION");
  });

  it("exposes only a count measure — no value measure, on purpose", () => {
    const view = getViewDeclaration(SCORES_LISTABLE_COUNT_VIEW, "v1");
    expect(Object.keys(view.measures)).toEqual(["count"]);
  });

  it("compiles a query whose count is unguarded (covers every listable type)", async () => {
    const { query: compiledQuery, parameters } = await new QueryBuilder(
      undefined,
      "v1",
    ).build(baseQuery, "test-project");

    expect(compiledQuery).toMatch(/count\(\(1\)\) as count_count/);
    expect(compiledQuery).not.toContain("countIf");
    expect(compiledQuery).toContain("scores_listable_count.data_type IN");
    // The segment's data_type allow-list is a bound parameter, not inlined SQL.
    const dataTypeParam = Object.values(parameters).find(
      (value) =>
        Array.isArray(value) &&
        LISTABLE_SCORE_TYPES.every((t) => value.includes(t)),
    );
    expect(dataTypeParam).toEqual([...LISTABLE_SCORE_TYPES]);
    expect(dataTypeParam).not.toContain("CORRECTION");
  });
});

describe("scores views for projects that skip scores dedup", () => {
  // v1 reads `scores <view alias>`, v2 the unaliased `scores`.
  it.each([
    ["v1", "scores-numeric", "FROM scores scores_numeric"],
    ["v1", "scores-categorical", "FROM scores scores_categorical"],
    ["v1", "scores-boolean", "FROM scores scores_boolean"],
    ["v1", SCORES_LISTABLE_COUNT_VIEW, "FROM scores scores_listable_count"],
    ["v2", "scores-numeric", "from scores where"],
    ["v2", "scores-categorical", "from scores where"],
    ["v2", "scores-boolean", "from scores where"],
  ] as const)(
    "%s %s reads the scores table without FINAL",
    async (version, view, from) => {
      vi.mocked(shouldSkipScoresDedup).mockReturnValueOnce(true);

      const { query: compiledQuery } = await new QueryBuilder(
        undefined,
        version,
      ).build({ ...baseQuery, view }, "test-project");

      expect(compiledQuery).toContain(from);
      expect(compiledQuery).not.toMatch(/\bfinal\b/i);
    },
  );
});

describe("scores views without relation joins", () => {
  // dataModel.ts declares a separate count measure for each of these views.
  it.each([
    "scores-numeric",
    "scores-categorical",
    "scores-boolean",
    SCORES_LISTABLE_COUNT_VIEW,
  ] as const)(
    "%s aggregates per time bucket without a per-id subquery",
    async (view) => {
      const { query: compiledQuery } = await new QueryBuilder(
        undefined,
        "v2",
      ).build({ ...baseQuery, view }, "test-project");

      expect(compiledQuery).not.toMatch(/from\s*\(/i);
      expect(compiledQuery).not.toMatch(/group by\s+\w+\.project_id/i);
      expect(compiledQuery).toMatch(/group by time_dimension/i);
    },
  );

  it.each(["v1", "v2"] as const)(
    "%s scores-numeric aggregates score values directly",
    async (version) => {
      const { query: compiledQuery } = await new QueryBuilder(
        undefined,
        version,
      ).build(
        {
          ...baseQuery,
          view: "scores-numeric",
          metrics: [
            { measure: "value", aggregation: "avg" },
            { measure: "value", aggregation: "min" },
            { measure: "value", aggregation: "max" },
          ],
        } as QueryType,
        "test-project",
      );

      expect(compiledQuery).not.toMatch(/from\s*\(/i);
      expect(compiledQuery).not.toContain("any(");
      expect(compiledQuery).toMatch(
        /avg\(\(?(scores\.)?value\)?\) as avg_value/,
      );
      expect(compiledQuery).toMatch(
        /min\(\(?(scores\.)?value\)?\) as min_value/,
      );
      expect(compiledQuery).toMatch(
        /max\(\(?(scores\.)?value\)?\) as max_value/,
      );
    },
  );

  // A join can match several rows per score (events_core is read without
  // FINAL), so the per-id subquery has to stay to count each score once.
  it.each(["v1", "v2"] as const)(
    "%s keeps the per-id subquery when a dimension joins a trace table",
    async (version) => {
      const { query: compiledQuery } = await new QueryBuilder(
        undefined,
        version,
      ).build(
        {
          ...baseQuery,
          view: "scores-numeric",
          dimensions: [{ field: "traceName" }],
        } as QueryType,
        "test-project",
      );

      expect(compiledQuery).toMatch(/inner join/i);
      expect(compiledQuery).toMatch(/from\s*\(/i);
      expect(compiledQuery).toMatch(/group by\s+\w+\.project_id, \w+\.id/i);
    },
  );
});
