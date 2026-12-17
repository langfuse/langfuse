// Golden SQL for the `billable-units` view, driven through
// `executeQuery(..., version, singleLevel)` so the chartConfig threading into
// QueryBuilder is pinned as prod sees it.
//
// Cases cover query shapes, not query inputs: one case per distinct SQL
// structure (GROUP BY, the time and entity buckets, WITH FILL, ORDER BY,
// LIMIT, the zero-metric count), each WHERE template the filter lowering
// emits, and each rejection the view raises.
//
// v1 and v2 resolve the same declaration, so cases run on v2; the base case
// and the legacy-mode rejection assert v1 renders the same.
//
// Not reachable on this view, so no case: a two-level query (the view is
// always single-level), joins, FINAL or dedup, ARRAY JOIN, the events_core ->
// events_full switch (the only table is `billable_events`) and `*Name` or
// `metadata` filter fallbacks (both rejected).
//
// `ingested_at` is `DateTime('UTC')`, and the window and datetime filters
// bind it as `DateTime('UTC')`, in the whole seconds that keep the rows of
// the exact comparison (`ingestedAtCondition`); WITH FILL bounds stay
// `DateTime64(3, 'UTC')`.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { env } from "../../../env";
import { granularities, type QueryType, type ViewVersion } from "../types";
import {
  capturedQueries,
  clickhouseFormatAvailable,
  normalizeCapturedQueries,
  resetCaptures,
} from "../../../server/repositories/__tests__/goldenHarness";

// Record the exec seam instead of hitting ClickHouse.
vi.mock("../../../server/repositories/clickhouse", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../server/repositories/clickhouse")
    >();
  const { buildClickhouseMock } =
    await import("../../../server/repositories/__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

// build() otherwise asks Redis whether the project is an OTEL user.
vi.mock("../../../server/clickhouse/queryOptions", () => ({
  shouldSkipObservationsFinal: vi.fn().mockResolvedValue(false),
  shouldSkipScoresDedup: vi.fn().mockReturnValue(false),
  shouldAllowLargeGroupings: vi.fn().mockReturnValue(false),
}));

import { executeQuery } from "./queryExecutor";

const PROJECT = "golden-project";
const FROM = "2026-01-07T00:00:00.000Z";
const TO_6H = "2026-01-07T06:00:00.000Z";

type Filter = QueryType["filters"][number];

// No dimension, no bucket, no filter: tenancy and the window are the WHERE.
const BASE: QueryType = {
  view: "billable-units",
  dimensions: [],
  metrics: [{ measure: "count", aggregation: "count" }],
  filters: [],
  timeDimension: null,
  fromTimestamp: FROM,
  toTimestamp: TO_6H,
  orderBy: null,
};

/** Runs one billable-units query through the exec mock; returns the golden. */
async function golden(
  overrides: Partial<QueryType>,
  version: ViewVersion = "v2",
  singleLevel = false,
) {
  resetCaptures();
  await executeQuery(PROJECT, { ...BASE, ...overrides }, version, singleLevel);
  return normalizeCapturedQueries(capturedQueries);
}

/** The error class and message `golden(...)` rejects with. */
async function rejection(
  overrides: Partial<QueryType>,
  version: ViewVersion = "v2",
): Promise<string> {
  try {
    await golden(overrides, version);
  } catch (error) {
    if (error instanceof Error) {
      return `${error.constructor.name}: ${error.message}`;
    }
    throw error;
  }
  throw new Error("expected the query to be rejected");
}

const describeWithClickhouse = clickhouseFormatAvailable()
  ? describe
  : describe.skip;

if (!clickhouseFormatAvailable()) {
  console.warn(
    "[golden-harness] `clickhouse format` unavailable — skipping golden SQL tests. Install clickhouse-local to run them.",
  );
}

const ENV_ANY_OF: Filter = {
  column: "environment",
  type: "stringOptions",
  operator: "any of",
  value: ["production"],
};

// One per WHERE template `billableUnitsFilterCondition` emits. `string =` on
// `unitType`, the rest on `environment`: both dimensions share the template.
// `stringOptions any of` is in the base case.
const FILTERS: ReadonlyArray<[string, Filter]> = [
  [
    "null environment is-null",
    { column: "environment", type: "null", operator: "is null", value: "" },
  ],
  [
    "null environment is-not-null",
    {
      column: "environment",
      type: "null",
      operator: "is not null",
      value: "",
    },
  ],
  // A second `ingested_at` predicate beside the window.
  [
    "datetime ingested_at>=",
    {
      column: "ingested_at",
      type: "datetime",
      operator: ">=",
      value: new Date("2026-01-07T01:00:00.000Z"),
    },
  ],
  // The other datetime operators. `ingested_at` holds whole seconds, so a
  // whole-second bound is the one the strict operators exclude; a sub-second
  // bound and a bound outside the `DateTime` range (1970 to 2106) on the
  // side that keeps every row round or clamp.
  ...(
    [
      [">", "whole-second", "2026-01-07T01:00:00.000Z"],
      ["<=", "whole-second", "2026-01-07T05:00:00.000Z"],
      ["<", "whole-second", "2026-01-07T05:00:00.000Z"],
      [">", "sub-second", "2026-01-07T01:00:00.500Z"],
      ["<", "sub-second", "2026-01-07T05:00:00.500Z"],
      [">", "before-1970", "1900-01-01T00:00:00.000Z"],
      ["<=", "after-2106", "2200-01-01T00:00:00.000Z"],
    ] as const
  ).map(([operator, bound, value]): [string, Filter] => [
    `datetime ingested_at${operator} ${bound}`,
    {
      column: "ingested_at",
      type: "datetime",
      operator,
      value: new Date(value),
    },
  ]),
  // Bounds outside the `DateTime` range (1970 to 2106) that keep no row.
  [
    "datetime ingested_at>= after-2106",
    {
      column: "ingested_at",
      type: "datetime",
      operator: ">=",
      value: new Date("2200-01-01T00:00:00.000Z"),
    },
  ],
  [
    "datetime ingested_at<= before-1970",
    {
      column: "ingested_at",
      type: "datetime",
      operator: "<=",
      value: new Date("1900-01-01T00:00:00.000Z"),
    },
  ],
  [
    "stringOptions environment none-of",
    {
      column: "environment",
      type: "stringOptions",
      operator: "none of",
      value: ["dev"],
    },
  ],
  [
    "string unitType=",
    { column: "unitType", type: "string", operator: "=", value: "trace" },
  ],
  ...(
    [
      "contains",
      "does not contain",
      "starts with",
      "ends with",
      "is not empty",
    ] as const
  ).map((operator): [string, Filter] => [
    `string environment ${operator.replaceAll(" ", "-")}`,
    {
      column: "environment",
      type: "string",
      operator,
      value: operator === "is not empty" ? "" : "dev",
    },
  ]),
];

describeWithClickhouse("golden: executeQuery billable-units", () => {
  const originalSingleLevel =
    env.LANGFUSE_ENABLE_SINGLE_LEVEL_QUERY_OPTIMIZATION;
  const originalWriteMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;

  // The env flag ORs into the argument; pin it off so the argument decides.
  beforeAll(() => {
    env.LANGFUSE_ENABLE_SINGLE_LEVEL_QUERY_OPTIMIZATION = "false";
  });
  afterAll(() => {
    env.LANGFUSE_ENABLE_SINGLE_LEVEL_QUERY_OPTIMIZATION = originalSingleLevel;
    env.LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
  });
  beforeEach(resetCaptures);

  describe("shape", () => {
    // One declaration serves both versions, so v1 renders the v2 SQL.
    it("build base dims=unitType bucket=time filter=environment any-of", async () => {
      const query: Partial<QueryType> = {
        dimensions: [{ field: "unitType" }],
        filters: [ENV_ANY_OF],
        timeDimension: { granularity: "hour" },
      };
      const v2 = await golden(query, "v2");
      expect(await golden(query, "v1")).toEqual(v2);
      expect(v2).toMatchSnapshot();
    });

    // No GROUP BY at all.
    it("build dims=none bucket=none filters=none", async () => {
      expect(await golden({})).toMatchSnapshot();
    });

    // The view ignores the single-level flag: it is always single-level.
    it("build singleLevel=true", async () => {
      const multiLevel = await golden({}, "v2", false);
      expect(await golden({}, "v2", true)).toEqual(multiLevel);
    });

    it("build dims=unitType,environment", async () => {
      expect(
        await golden({
          dimensions: [{ field: "unitType" }, { field: "environment" }],
        }),
      ).toMatchSnapshot();
    });
  });

  describe("metrics", () => {
    it("build metric=uniq", async () => {
      expect(
        await golden({ metrics: [{ measure: "count", aggregation: "uniq" }] }),
      ).toMatchSnapshot();
    });

    // Legacy oddity: no metric renders `uniq(tuple(...)) as count`, not the
    // other views' `count(*) as count`. A unit has a ledger row per
    // ingestion, so `count(*)` would count rows; kept on purpose.
    it("build metrics=none", async () => {
      expect(await golden({ metrics: [] })).toMatchSnapshot();
    });

    it("build metrics=count,uniq", async () => {
      expect(
        await golden({
          metrics: [
            { measure: "count", aggregation: "count" },
            { measure: "count", aggregation: "uniq" },
          ],
        }),
      ).toMatchSnapshot();
    });
  });

  describe("bucketing", () => {
    // Each granularity renders its own bucket and WITH FILL step; `auto`
    // resolves to one of them.
    it.each(granularities.options.filter((g) => g !== "auto"))(
      "build bucket=time granularity=%s",
      async (granularity) => {
        expect(
          await golden({ timeDimension: { granularity } }),
        ).toMatchSnapshot();
      },
    );

    // A fill bound before 1970 overflows the 32-bit DateTime bucket, so
    // WITH FILL is dropped.
    it("build bucket=time fill=skipped-overflow", async () => {
      expect(
        await golden({
          timeDimension: { granularity: "day" },
          fromTimestamp: "1969-12-31T00:00:00.000Z",
        }),
      ).toMatchSnapshot();
    });

    // A window with sub-second bounds; `ingested_at` holds whole seconds.
    it("build window=sub-second", async () => {
      expect(
        await golden({
          fromTimestamp: "2026-01-07T00:00:00.500Z",
          toTimestamp: "2026-01-07T06:00:00.500Z",
        }),
      ).toMatchSnapshot();
    });

    // `entity_dimension`, no WITH FILL.
    it("build bucket=entity field=environment", async () => {
      expect(
        await golden({ entityDimension: { field: "environment" } }),
      ).toMatchSnapshot();
    });

    it("build bucket=entity version=v1 throws", async () => {
      expect(
        await rejection({ entityDimension: { field: "environment" } }, "v1"),
      ).toMatchSnapshot();
    });

    it("build bucket=entity field=unknown throws", async () => {
      expect(
        await rejection({ entityDimension: { field: "traceName" } }),
      ).toMatchSnapshot();
    });

    it("build bucket=time+entity throws", async () => {
      expect(
        await rejection({
          timeDimension: { granularity: "hour" },
          entityDimension: { field: "environment" },
        }),
      ).toMatchSnapshot();
    });
  });

  describe("filters", () => {
    it.each(FILTERS)("build filter=%s", async (_name, filter) => {
      expect(await golden({ filters: [filter] })).toMatchSnapshot();
    });

    // User filters in filter order, then the two window conditions.
    it("build filters=unitType,environment", async () => {
      expect(
        await golden({
          filters: [
            {
              column: "unitType",
              type: "string",
              operator: "=",
              value: "trace",
            },
            ENV_ANY_OF,
          ],
        }),
      ).toMatchSnapshot();
    });

    // Rejected by the zod refine on `stringOptionsFilter`.
    it("build filter=stringOptions environment any-of empty throws", async () => {
      expect(
        await rejection({
          filters: [{ ...ENV_ANY_OF, value: [] }],
        }),
      ).toMatchSnapshot();
    });

    it("build filter=stringObject metadata throws", async () => {
      expect(
        await rejection({
          filters: [
            {
              column: "metadata",
              type: "stringObject",
              key: "k",
              operator: "=",
              value: "v",
            },
          ],
        }),
      ).toMatchSnapshot();
    });

    it("build filter=number environment throws", async () => {
      expect(
        await rejection({
          filters: [
            { column: "environment", type: "number", operator: "=", value: 1 },
          ],
        }),
      ).toMatchSnapshot();
    });

    it("build filter=string ingested_at throws", async () => {
      expect(
        await rejection({
          filters: [
            {
              column: "ingested_at",
              type: "string",
              operator: "=",
              value: "x",
            },
          ],
        }),
      ).toMatchSnapshot();
    });

    // A column outside `BILLABLE_UNITS_FILTER_COLUMNS`.
    it("build filter=unknown column traceName throws", async () => {
      expect(
        await rejection({
          filters: [
            {
              column: "traceName",
              type: "string",
              operator: "=",
              value: "x",
            },
          ],
        }),
      ).toMatchSnapshot();
    });
  });

  describe("other clauses", () => {
    // A given ORDER BY drops WITH FILL.
    it("build bucket=time orderBy=metric", async () => {
      expect(
        await golden({
          timeDimension: { granularity: "hour" },
          orderBy: [{ field: "count_count", direction: "desc" }],
        }),
      ).toMatchSnapshot();
    });

    it("build row_limit via chartConfig", async () => {
      expect(
        await golden({
          dimensions: [{ field: "unitType" }],
          chartConfig: { type: "TABLE", row_limit: 25 },
        }),
      ).toMatchSnapshot();
    });
  });

  describe("rejections", () => {
    // The ledger's observations and traces come from the events tables, which
    // a legacy deployment never writes.
    it("build writeMode=legacy throws on v1 and v2", async () => {
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE = "legacy";
      try {
        const v2 = await rejection({}, "v2");
        expect(await rejection({}, "v1")).toEqual(v2);
        expect(v2).toMatchSnapshot();
      } finally {
        env.LANGFUSE_MIGRATION_V4_WRITE_MODE = originalWriteMode;
      }
    });

    it("build dim=unknown throws", async () => {
      expect(
        await rejection({ dimensions: [{ field: "traceName" }] }),
      ).toMatchSnapshot();
    });

    it("build metric=unknown throws", async () => {
      expect(
        await rejection({
          metrics: [{ measure: "latency", aggregation: "avg" }],
        }),
      ).toMatchSnapshot();
    });

    // A `string` measure takes only `count` and `uniq`.
    it("build metric=count agg=sum throws", async () => {
      expect(
        await rejection({
          metrics: [{ measure: "count", aggregation: "sum" }],
        }),
      ).toMatchSnapshot();
    });

    it("build orderBy=unknown throws", async () => {
      expect(
        await rejection({
          orderBy: [{ field: "traceName", direction: "asc" }],
        }),
      ).toMatchSnapshot();
    });
  });
});
