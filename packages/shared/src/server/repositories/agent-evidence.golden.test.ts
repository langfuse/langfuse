import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  capturedQueries,
  clickhouseFormatAvailable,
  normalizeCapturedQueries,
  resetCaptures,
  queueQueryResult,
} from "./__tests__/goldenHarness";

vi.mock("./clickhouse", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./clickhouse")>();
  const { buildClickhouseMock } = await import("./__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

import {
  confirmAgentNames,
  getAgentCallCandidates,
  getAgentTraceStructure,
} from "./agent-evidence";

const window = {
  projectId: "golden-project",
  fromTimestamp: new Date("2026-02-01T00:00:00Z"),
  toTimestamp: new Date("2026-02-02T00:00:00Z"),
};
const describeWithClickhouse = clickhouseFormatAvailable()
  ? describe
  : describe.skip;

describeWithClickhouse("golden: bounded agent evidence", () => {
  beforeEach(resetCaptures);

  it("selects distinct candidate traces after scope, time, user and search predicates", async () => {
    await getAgentCallCandidates({
      ...window,
      agentScope: { name: "Researcher", kind: "runs" },
      filter: [
        {
          type: "string",
          column: "userId",
          operator: "=",
          value: "selected-user",
        },
      ],
      searchQuery: "execution",
      searchType: ["id"],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("projects bounded structure and only fixed identity fields from full values", async () => {
    queueQueryResult([
      {
        fromMs: String(window.fromTimestamp.getTime()),
        toMs: String(window.toTimestamp.getTime()),
        versions: 3,
      },
    ]);
    await getAgentTraceStructure({
      ...window,
      traceId: "trace",
      selection: { ...window, agentScope: { name: "Researcher" }, filter: [] },
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("confirms capped prefixes with bounded full-value lookups for the three exact keys", async () => {
    await confirmAgentNames({ ...window, prefixes: ["x".repeat(200)] });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });
});
