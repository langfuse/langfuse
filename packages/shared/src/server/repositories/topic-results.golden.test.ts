// Golden SQL for getTopicResultCounts: which of its three reads run (unscoped
// summaries, rule-scoped summaries, run assignments) depends on the facets.

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  capturedQueries,
  clickhouseFormatAvailable,
  normalizeCapturedQueries,
  resetCaptures,
} from "./__tests__/goldenHarness";

// Record the exec seam instead of hitting ClickHouse. The factory is hoisted
// above imports, so it pulls the harness in via dynamic import.
vi.mock("./clickhouse", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./clickhouse")>();
  const { buildClickhouseMock } = await import("./__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

import { getTopicResultCounts } from "../index";

const FIXED_PROJECT_ID = "golden-project";
const FIXED_WINDOW = {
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

describeWithClickhouse("golden: topic-results.getTopicResultCounts", () => {
  beforeEach(resetCaptures);

  it("getTopicResultCounts facets=none", async () => {
    const counts = await getTopicResultCounts({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_WINDOW,
      facets: [],
    });
    expect(counts).toEqual([]);
    expect(capturedQueries).toHaveLength(0);
  });

  // Unscoped summaries only; a facet without a run reads no assignments.
  it("getTopicResultCounts facets=unscoped-no-run", async () => {
    await getTopicResultCounts({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_WINDOW,
      facets: [{ facetId: "golden-facet", version: 2, runId: null }],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // The assignments read keeps `clustering_run_id != ''` beside the
  // `IN {runIds}` that already excludes the empty id: kept for byte parity.
  it("getTopicResultCounts facets=unscoped-run", async () => {
    await getTopicResultCounts({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_WINDOW,
      facets: [{ facetId: "golden-facet", version: 2, runId: "golden-run" }],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getTopicResultCounts facets=scoped-run", async () => {
    await getTopicResultCounts({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_WINDOW,
      facets: [
        {
          facetId: "golden-facet",
          version: 2,
          runId: "golden-run",
          ruleId: "golden-rule",
        },
      ],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // A scoped facet without a run still runs the rule-scoped read, with an
  // empty `scopedRunIds` array in the assignment subquery's IN.
  it("getTopicResultCounts facets=scoped-no-run", async () => {
    await getTopicResultCounts({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_WINDOW,
      facets: [
        {
          facetId: "golden-facet",
          version: 2,
          runId: null,
          ruleId: "golden-rule",
        },
      ],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getTopicResultCounts facets=skip-run", async () => {
    await getTopicResultCounts({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_WINDOW,
      facets: [
        {
          facetId: "golden-facet",
          version: 2,
          runId: "golden-run",
          skipSummaryCounts: true,
        },
      ],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // Production mix: each read binds its own facet, version and run lists.
  // A repeated facetId keeps its first version; `version: null` binds 0.
  it("getTopicResultCounts facets=mixed", async () => {
    await getTopicResultCounts({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_WINDOW,
      facets: [
        { facetId: "facet-a", version: 3, runId: "run-a" },
        {
          facetId: "facet-a",
          version: 3,
          runId: "run-a-rule",
          ruleId: "rule-1",
        },
        { facetId: "facet-b", version: null, runId: null },
        { facetId: "facet-c", version: 4, runId: "run-c", ruleId: "rule-2" },
        {
          facetId: "facet-d",
          version: 1,
          runId: "run-d",
          skipSummaryCounts: true,
        },
        { facetId: "facet-b", version: 7, runId: "run-b" },
      ],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getTopicResultCounts facets=skip-no-run", async () => {
    const counts = await getTopicResultCounts({
      projectId: FIXED_PROJECT_ID,
      window: FIXED_WINDOW,
      facets: [
        {
          facetId: "golden-facet",
          version: 2,
          runId: null,
          skipSummaryCounts: true,
        },
      ],
    });
    expect(capturedQueries).toHaveLength(0);
    expect(counts).toEqual([
      {
        facetId: "golden-facet",
        total: 0,
        usable: 0,
        awaiting: 0,
        assigned: 0,
        outliers: 0,
        notApplicable: 0,
        insufficientInput: 0,
        emptyInput: 0,
        inputTooLarge: 0,
        topics: [],
      },
    ]);
  });
});
