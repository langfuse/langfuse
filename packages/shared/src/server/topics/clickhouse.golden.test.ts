// Golden SQL for the Topics lookups in topics/clickhouse.ts.

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  capturedQueries,
  clickhouseFormatAvailable,
  normalizeCapturedQueries,
  queueQueryResult,
  resetCaptures,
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
import { selectTopicTracePreview } from "../repositories/topic-trace-preview";

const FIXED_PROJECT_ID = "golden-project";
const FIXED_RANGE = {
  from: new Date("2026-01-01T00:00:00.000Z"),
  to: new Date("2026-01-02T00:00:00.000Z"),
};

const describeWithClickhouse = clickhouseFormatAvailable()
  ? describe
  : describe.skip;

if (!clickhouseFormatAvailable()) {
  console.warn(
    "[golden-harness] `clickhouse format` unavailable — skipping golden SQL tests. Install clickhouse-local to run them.",
  );
}

describeWithClickhouse("golden: topics lookups", () => {
  beforeEach(resetCaptures);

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
});
