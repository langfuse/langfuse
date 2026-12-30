// Golden SQL for the Topics lookups in topics/clickhouse.ts and the facet
// flow counts in repositories/topic-results.ts.

import { expect, it, vi } from "vitest";

import {
  capturedQueries,
  describeGolden,
  normalizeCapturedQueries,
  queueQueryResult,
} from "../repositories/__tests__/goldenHarness";

// Record the exec seam instead of hitting ClickHouse. The factory is hoisted
// above imports, so it pulls the harness in via dynamic import.
vi.mock("../repositories/clickhouse", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../repositories/clickhouse")>();
  const { buildClickhouseMock } =
    await import("../repositories/__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

// No Redis: the summary readiness cache always misses.
vi.mock("../redis/redis", () => ({ redis: null }));

import {
  getTopicDefinitions,
  getTopicNames,
  getTopicTraceUnitTimeRange,
  hasStoredTopicSummaries,
  hasTopicEmbeddings,
} from "./clickhouse";
import { getTopicFacetFlowCounts } from "../repositories/topic-results";
import { selectTopicTracePreview } from "../repositories/topic-trace-preview";

const FIXED_PROJECT_ID = "golden-project";
const FIXED_RANGE = {
  from: new Date("2026-01-01T00:00:00.000Z"),
  to: new Date("2026-01-02T00:00:00.000Z"),
};

describeGolden("golden: topics lookups", () => {
  it("counts matching traces without returning examples", async () => {
    await selectTopicTracePreview({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_RANGE,
      filter: [],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("samples matching traces and checks pinned summary versions", async () => {
    queueQueryResult([{ matched: 100_000, sampled: 10_000 }]);
    await selectTopicTracePreview({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_RANGE,
      filter: [
        {
          column: "traceName",
          type: "stringOptions",
          operator: "any of",
          value: ["support"],
        },
      ],
      sampling: 0.1,
      sampleLimit: 2,
      facets: [{ facetId: "golden-facet", version: 2 }],
      embeddingConfig: { embeddingModel: "test", embeddingDimensions: 256 },
    });
    const queries = normalizeCapturedQueries(capturedQueries);
    // Escape the sampling domain separator so the snapshot stays a text file.
    for (const { params } of queries) {
      for (const [key, value] of Object.entries(params)) {
        if (typeof value === "string")
          params[key] = value.replaceAll("\0", "\\0");
      }
    }
    expect(queries).toMatchSnapshot();
  });

  it("getTopicDefinitions ids=one", async () => {
    await getTopicDefinitions(
      FIXED_PROJECT_ID,
      ["golden-topic-version"],
      FIXED_RANGE,
    );
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getTopicDefinitions ids=empty", async () => {
    await getTopicDefinitions(FIXED_PROJECT_ID, [], FIXED_RANGE);
    expect(capturedQueries).toHaveLength(0);
  });

  it("getTopicNames ids=one", async () => {
    await getTopicNames(
      FIXED_PROJECT_ID,
      ["golden-topic-version"],
      FIXED_RANGE,
    );
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getTopicNames ids=empty", async () => {
    await getTopicNames(FIXED_PROJECT_ID, [], FIXED_RANGE);
    expect(capturedQueries).toHaveLength(0);
  });

  it("hasTopicEmbeddings", async () => {
    await hasTopicEmbeddings(FIXED_PROJECT_ID, {
      embeddingModel: "golden-model",
      embeddingDimensions: 256,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // The excluded internal environments are code constants, inlined into the
  // SQL as literals.
  it("hasStoredTopicSummaries cache=miss", async () => {
    await hasStoredTopicSummaries(FIXED_PROJECT_ID);
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getTopicTraceUnitTimeRange", async () => {
    await getTopicTraceUnitTimeRange(
      FIXED_PROJECT_ID,
      ["golden-trace"],
      FIXED_RANGE,
    );
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // Each facet binds its own run, window and topic buckets; facet-c's window
  // differs. Every facet's buckets sum to the same 10 traces.
  it("getTopicFacetFlowCounts facets=three", async () => {
    queueQueryResult([
      { pair: 1, source: "a1", target: "b1", count: 5 },
      { pair: 1, source: "a1", target: "unassigned", count: 2 },
      { pair: 1, source: "other", target: "b1", count: 1 },
      { pair: 1, source: "unassigned", target: "b1", count: 2 },
      { pair: 2, source: "b1", target: "c1", count: 6 },
      { pair: 2, source: "b1", target: "unassigned", count: 2 },
      { pair: 2, source: "unassigned", target: "c1", count: 1 },
      { pair: 2, source: "unassigned", target: "other", count: 1 },
    ]);
    const counts = await getTopicFacetFlowCounts({
      projectId: FIXED_PROJECT_ID,
      facets: [
        {
          facetId: "facet-a",
          runId: "run-a",
          window: FIXED_RANGE,
          buckets: new Map([
            ["topic-a1", "a1"],
            ["topic-a2", "a1"],
          ]),
        },
        {
          facetId: "facet-b",
          runId: "run-b",
          window: FIXED_RANGE,
          buckets: new Map([["topic-b1", "b1"]]),
        },
        {
          facetId: "facet-c",
          runId: "run-c",
          window: {
            from: new Date("2025-12-25T00:00:00.000Z"),
            to: FIXED_RANGE.to,
          },
          buckets: new Map([["topic-c1", "c1"]]),
        },
      ],
      otherBucket: "other",
      unassignedBucket: "unassigned",
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
    expect(counts.buckets).toEqual([
      { facetId: "facet-a", bucket: "a1", count: 7 },
      { facetId: "facet-a", bucket: "other", count: 1 },
      { facetId: "facet-a", bucket: "unassigned", count: 2 },
      { facetId: "facet-b", bucket: "b1", count: 8 },
      { facetId: "facet-b", bucket: "unassigned", count: 2 },
      { facetId: "facet-c", bucket: "c1", count: 7 },
      { facetId: "facet-c", bucket: "unassigned", count: 2 },
      { facetId: "facet-c", bucket: "other", count: 1 },
    ]);
    expect(counts.pairs).toHaveLength(8);
    expect(counts.pairs[4]).toEqual({
      sourceFacetId: "facet-b",
      sourceBucket: "b1",
      targetFacetId: "facet-c",
      targetBucket: "c1",
      count: 6,
    });
  });

  // One facet has no neighbour: it keeps pair 1 for its bucket counts.
  it("getTopicFacetFlowCounts facets=one", async () => {
    queueQueryResult([
      { pair: 1, source: "a1", target: "", count: 3 },
      { pair: 1, source: "unassigned", target: "", count: 1 },
    ]);
    const counts = await getTopicFacetFlowCounts({
      projectId: FIXED_PROJECT_ID,
      facets: [
        {
          facetId: "facet-a",
          runId: "run-a",
          window: FIXED_RANGE,
          buckets: new Map([["topic-a1", "a1"]]),
        },
      ],
      otherBucket: "other",
      unassignedBucket: "unassigned",
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
    expect(counts).toEqual({
      buckets: [
        { facetId: "facet-a", bucket: "a1", count: 3 },
        { facetId: "facet-a", bucket: "unassigned", count: 1 },
      ],
      pairs: [],
    });
  });
});
