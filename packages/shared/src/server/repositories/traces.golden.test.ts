// Golden SQL for the two-step expiry lookup of getExpiredTraceIds.

import { expect, it, vi } from "vitest";

import {
  capturedQueries,
  describeGolden,
  normalizeCapturedQueries,
  queueQueryResult,
} from "./__tests__/goldenHarness";

vi.mock("./clickhouse", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./clickhouse")>();
  const { buildClickhouseMock } = await import("./__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

import { getExpiredTraceIds } from "./traces";

const FIXED_PROJECT_ID = "golden-project";
const FIXED_CUTOFF = new Date("2026-01-01T00:00:00.000Z");

describeGolden("golden: traces.getExpiredTraceIds", () => {
  it("stops after one query when no id has an older row", async () => {
    const ids = await getExpiredTraceIds(
      FIXED_PROJECT_ID,
      ["trace-1"],
      FIXED_CUTOFF,
    );

    expect(ids).toEqual([]);
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("drops the older ids that have a row since the cutoff", async () => {
    queueQueryResult([{ id: "trace-1" }, { id: "trace-2" }]);
    queueQueryResult([{ id: "trace-2" }]);

    const ids = await getExpiredTraceIds(
      FIXED_PROJECT_ID,
      ["trace-1", "trace-2", "trace-3"],
      FIXED_CUTOFF,
    );

    expect(ids).toEqual(["trace-1"]);
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });
});
