// Golden SQL for the public experiments API reads (summaries and items).

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  capturedQueries,
  clickhouseFormatAvailable,
  normalizeCapturedQueries,
  resetCaptures,
} from "./__tests__/goldenHarness";

vi.mock("./clickhouse", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./clickhouse")>();
  const { buildClickhouseMock } = await import("./__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

// Enter through the server barrel: a direct import hits the db ->
// server-barrel -> events import cycle before events.ts initializes.
import {
  queryExperimentItemRowsForPublicApi,
  queryExperimentSummaryRowsForPublicApi,
} from "../index";

const FIXED_PROJECT_ID = "golden-project";
const FROM_TIME = new Date("2026-01-01T00:00:00.000Z");
const TO_TIME = new Date("2026-01-08T00:00:00.000Z");
const FIXED_CURSOR = {
  lastTime: "2026-01-05 12:00:00.000000",
  lastTraceId: "golden-trace",
  lastId: "golden-span",
  lastExperimentId: "golden-experiment",
};

const NO_ITEM_FIELDS = {
  includeDataset: false,
  includeIo: false,
  includeMetadata: false,
  includeItemMetadata: false,
  includeExperimentMetadata: false,
};

const describeWithClickhouse = clickhouseFormatAvailable()
  ? describe
  : describe.skip;

describeWithClickhouse("golden: experiments public API family", () => {
  beforeEach(() => {
    resetCaptures();
  });

  it.each([false, true])(
    "queryExperimentSummaryRowsForPublicApi includeMetadata=%s",
    async (includeMetadata) => {
      await queryExperimentSummaryRowsForPublicApi({
        projectId: FIXED_PROJECT_ID,
        fromTime: FROM_TIME,
        limit: 51,
        includeMetadata,
      });
      expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
    },
  );

  it("queryExperimentSummaryRowsForPublicApi filters=all cursor=set", async () => {
    await queryExperimentSummaryRowsForPublicApi({
      projectId: FIXED_PROJECT_ID,
      fromTime: FROM_TIME,
      toTime: TO_TIME,
      limit: 51,
      id: ["golden-experiment"],
      name: ["golden-experiment-name"],
      datasetId: ["golden-dataset"],
      cursor: FIXED_CURSOR,
      includeMetadata: false,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it.each([
    ["core", {}],
    ["dataset", { includeDataset: true }],
    ["itemMetadata", { includeItemMetadata: true }],
    ["experimentMetadata", { includeExperimentMetadata: true }],
    ["io", { includeIo: true }],
    ["metadata", { includeMetadata: true }],
  ] as const)(
    "queryExperimentItemRowsForPublicApi fields=%s",
    async (_name, fields) => {
      await queryExperimentItemRowsForPublicApi({
        projectId: FIXED_PROJECT_ID,
        fromTime: FROM_TIME,
        limit: 51,
        ...NO_ITEM_FIELDS,
        ...fields,
      });
      expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
    },
  );

  it("queryExperimentItemRowsForPublicApi filters=all cursor=set", async () => {
    await queryExperimentItemRowsForPublicApi({
      projectId: FIXED_PROJECT_ID,
      fromTime: FROM_TIME,
      toTime: TO_TIME,
      limit: 51,
      experimentId: ["golden-experiment"],
      experimentName: ["golden-experiment-name"],
      experimentItemId: ["golden-item"],
      datasetId: ["golden-dataset"],
      cursor: FIXED_CURSOR,
      ...NO_ITEM_FIELDS,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });
});
