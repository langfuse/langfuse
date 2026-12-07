// Golden SQL for the events-backed sessions table aggregates.

import { beforeEach, describe, expect, it, vi } from "vitest";

import { type FilterState } from "../../types";

import {
  capturedQueries,
  clickhouseFormatAvailable,
  normalizeCapturedQueries,
  resetCaptures,
} from "../repositories/__tests__/goldenHarness";

vi.mock("../repositories/clickhouse", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../repositories/clickhouse")>();
  const { buildClickhouseMock } =
    await import("../repositories/__tests__/goldenHarness.js");
  return buildClickhouseMock(actual);
});

// Enter through the server barrel: importing the service directly hits the
// db -> server-barrel -> events import cycle before events.ts initializes.
import {
  getSessionTracesFromEvents,
  getSessionsTableCountFromEvents,
  getSessionsTableFromEvents,
} from "../index";
import { ALL_SESSION_EVENTS_FIELDS } from "../queries/clickhouse-sql/index";

const describeWithClickhouse = clickhouseFormatAvailable()
  ? describe
  : describe.skip;

describeWithClickhouse("golden: sessions simple aggregates family", () => {
  beforeEach(() => {
    resetCaptures();
  });

  it("getSessionTracesFromEvents", async () => {
    await getSessionTracesFromEvents({
      projectId: "golden-project",
      sessionId: "golden-session",
      filter: [],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it.each([
    {
      name: "filter=traceName",
      filter: [
        {
          type: "string",
          column: "traceName",
          operator: "=",
          value: "golden-trace",
        },
      ],
    },
    {
      name: "filter=observation",
      filter: [
        { type: "string", column: "name", operator: "=", value: "golden-obs" },
        { type: "string", column: "level", operator: "=", value: "ERROR" },
      ],
    },
  ] satisfies { name: string; filter: FilterState }[])(
    "getSessionTracesFromEvents $name",
    async ({ filter }) => {
      await getSessionTracesFromEvents({
        projectId: "golden-project",
        sessionId: "golden-session",
        filter,
      });
      expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
    },
  );

  it("getSessionTracesFromEvents limit=5", async () => {
    await getSessionTracesFromEvents({
      projectId: "golden-project",
      sessionId: "golden-session",
      filter: [],
      limit: 5,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getSessionTracesFromEvents traceIds=[a,b]", async () => {
    await getSessionTracesFromEvents({
      projectId: "golden-project",
      sessionId: "golden-session",
      filter: [],
      traceIds: ["golden-trace-a", "golden-trace-b"],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  // Splices a second compile of the trace query, prefix `sti_`, into the
  // legacy observation query alongside the traceIds and limit params.
  it("getSessionTracesFromEvents filter=observation traceIds=[a,b] limit=5", async () => {
    await getSessionTracesFromEvents({
      projectId: "golden-project",
      sessionId: "golden-session",
      filter: [
        { type: "string", column: "name", operator: "=", value: "golden-obs" },
        { type: "string", column: "level", operator: "=", value: "ERROR" },
      ],
      traceIds: ["golden-trace-a", "golden-trace-b"],
      limit: 5,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });
});

describeWithClickhouse("golden: sessions table aggregation family", () => {
  beforeEach(() => {
    resetCaptures();
  });

  it("getSessionsTableFromEvents filter=none", async () => {
    await getSessionsTableFromEvents({
      projectId: "golden-project",
      filter: [],
      fields: ALL_SESSION_EVENTS_FIELDS,
      limit: 50,
      page: 0,
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });

  it("getSessionsTableCountFromEvents filter=metadata+tools+sessionIds+createdAt", async () => {
    await getSessionsTableCountFromEvents({
      projectId: "golden-project",
      filter: [
        {
          type: "stringObject",
          column: "metadata",
          key: "golden-key",
          operator: "contains",
          value: "golden-value",
        },
        {
          type: "arrayOptions",
          column: "toolNames",
          operator: "any of",
          value: ["golden-tool"],
        },
        {
          type: "stringOptions",
          column: "id",
          operator: "any of",
          value: ["golden-session", "golden-session-b"],
        },
        {
          type: "datetime",
          column: "createdAt",
          operator: ">=",
          value: new Date("2025-12-01T00:00:00.000Z"),
        },
      ],
    });
    expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
  });
});
