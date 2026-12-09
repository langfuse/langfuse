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
    const queries = normalizeCapturedQueries(capturedQueries);
    expect(queries[0].sql).toMatch(
      /FROM events_(?:core|full) AS e\n {4}WHERE \(e\.project_id = \{[^}]+\}\)\n {8}AND \(e\.start_time >= \{[^}]+\}\)\n {8}AND \(e\.start_time <= \{[^}]+\}\)/,
    );
    expect(queries).toMatchSnapshot();
  });

  it("projects bounded structure and only fixed identity fields from full values", async () => {
    await getAgentTraceStructure({
      ...window,
      traceId: "trace",
      selection: { ...window, agentScope: { name: "Researcher" }, filter: [] },
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("confirms capped prefixes with bounded full-value lookups for the three exact keys", async () => {
    await confirmAgentNames({ ...window, prefixes: ["x".repeat(200)] });
    const queries = normalizeCapturedQueries(capturedQueries);
    for (const { sql } of queries)
      expect(sql).toMatch(
        /FROM events_full AS e\n {4}WHERE \(e\.project_id = \{[^}]+\}\)\n {8}AND \(e\.start_time >= \{[^}]+\}\)\n {8}AND \(e\.start_time <= \{[^}]+\}\)/,
      );
    expect(queries).toMatchSnapshot();
  });
});
