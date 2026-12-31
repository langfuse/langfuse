// Golden SQL for the experiments repository aggregate reads.

import { expect, it, vi } from "vitest";

import {
  capturedQueries,
  describeGolden,
  executeClickhouseLocal,
  normalizeCapturedQueries,
  queueQueryResult,
  substituteNamedParams,
} from "./__tests__/goldenHarness";

vi.mock("./clickhouse", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./clickhouse")>();
  const { buildClickhouseMock } = await import("./__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

// Enter through the server barrel: importing ./experiments directly hits the
// db -> server-barrel -> events import cycle before events.ts initializes.
import {
  getDatasetExperimentMetricsFromEvents,
  getExperimentItemsFromEvents,
  getExperimentMetricsFromEvents,
  getExperimentsCountFromEvents,
  getExperimentsFromEvents,
  getExperimentsStartTime,
} from "../index";

const FIXED_PROJECT_ID = "golden-project";
const FIXED_EXPERIMENT_IDS = ["golden-experiment", "golden-experiment-b"];

describeGolden("golden: experiments simple aggregates family", () => {
  it("getExperimentMetricsFromEvents experimentIds=empty", async () => {
    await getExperimentMetricsFromEvents({
      projectId: FIXED_PROJECT_ID,
      experimentIds: [],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getExperimentMetricsFromEvents experimentIds=set", async () => {
    await getExperimentMetricsFromEvents({
      projectId: FIXED_PROJECT_ID,
      experimentIds: FIXED_EXPERIMENT_IDS,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getExperimentsStartTime experimentIds=empty", async () => {
    await getExperimentsStartTime({
      projectId: FIXED_PROJECT_ID,
      experimentIds: [],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getExperimentsStartTime experimentIds=set", async () => {
    await getExperimentsStartTime({
      projectId: FIXED_PROJECT_ID,
      experimentIds: FIXED_EXPERIMENT_IDS,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getDatasetExperimentMetricsFromEvents", async () => {
    await getDatasetExperimentMetricsFromEvents({
      projectId: FIXED_PROJECT_ID,
      datasetIds: ["golden-dataset"],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getExperimentsFromEvents filter=none", async () => {
    await getExperimentsFromEvents({
      projectId: FIXED_PROJECT_ID,
      filter: [],
      limit: 50,
      page: 0,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getExperimentsCountFromEvents filter=experimentIds+startTime", async () => {
    await getExperimentsCountFromEvents({
      projectId: FIXED_PROJECT_ID,
      filter: [
        {
          type: "stringOptions",
          column: "id",
          operator: "any of",
          value: FIXED_EXPERIMENT_IDS,
        },
        {
          type: "datetime",
          column: "startTime",
          operator: ">=",
          value: new Date("2025-12-01T00:00:00.000Z"),
        },
      ],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // The item data read runs only when the qualifying read returns item ids,
  // so the first call gets one row.
  it("getExperimentItemsFromEvents items=one", async () => {
    queueQueryResult([
      { item_id: "golden-item", start_time: "2026-01-01 00:00:00.000" },
    ]);
    await getExperimentItemsFromEvents({
      projectId: FIXED_PROJECT_ID,
      baseExperimentId: FIXED_EXPERIMENT_IDS[0],
      compExperimentIds: [FIXED_EXPERIMENT_IDS[1]],
      filterByExperiment: [],
      limit: 50,
      offset: 0,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });
});

describeGolden("experiment item cost", { needs: "local" }, () => {
  it("distinguishes missing totals from recorded zero and preserves priced costs", async () => {
    const itemIds = ["missing", "zero", "mixed"];
    queueQueryResult(
      itemIds.map((item_id) => ({
        item_id,
        start_time: "2026-01-01 00:00:00.000",
      })),
    );
    await getExperimentItemsFromEvents({
      projectId: FIXED_PROJECT_ID,
      baseExperimentId: FIXED_EXPERIMENT_IDS[0],
      compExperimentIds: [],
      filterByExperiment: [],
      limit: 10,
      offset: 0,
    });

    const [, { query, params }] = capturedQueries;
    const result = executeClickhouseLocal(`
      WITH events_core AS (
        SELECT
          '${FIXED_PROJECT_ID}' AS project_id,
          '${FIXED_EXPERIMENT_IDS[0]}' AS experiment_id,
          experiment_item_id AS trace_id,
          'root' AS experiment_item_root_span_id,
          'DEFAULT' AS level,
          toDateTime64('2026-01-01 00:00:00', 3) AS start_time,
          start_time + INTERVAL 1 SECOND AS end_time,
          cost_details['total'] AS total_cost,
          *
        FROM values(
          'experiment_item_id String, span_id String, cost_details Map(String, Decimal(18,12))',
          ('missing', 'root', map()),
          ('missing', 'child', map()),
          ('zero', 'root', map()),
          ('zero', 'child', map('total', 0)),
          ('mixed', 'root', map()),
          ('mixed', 'priced-child', map('total', 2)),
          ('mixed', 'unpriced-child', map())
        )
      )
      SELECT item_id, observation_id, total_cost
      FROM (${substituteNamedParams(query, params ?? {})})
      ORDER BY item_id
      FORMAT JSONCompactEachRow
    `);

    expect(result.split("\n").map((row) => JSON.parse(row))).toEqual([
      ["missing", "root", null],
      ["mixed", "root", 2],
      ["zero", "root", 0],
    ]);
  });
});
