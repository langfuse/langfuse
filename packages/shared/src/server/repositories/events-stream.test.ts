import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FilterCondition } from "../../types";

const toRow = (id: string) => ({
  id,
  trace_id: "trace-1",
  parent_observation_id: null,
  trace_name: null,
  start_time: "2026-01-01 00:00:00.000000",
  cursor_start_time: "2026-01-01 00:00:00.000000",
});
const rows = ["span-c", "span-b", "span-a"].map(toRow);
const queries = vi.hoisted((): string[] => []);
const calls = vi.hoisted(
  (): { query: string; params: Record<string, unknown> }[] => [],
);
const boundSpanIdCounts = vi.hoisted((): number[] => []);
const resolved = vi.hoisted(() => ({ ids: [] as string[] }));

vi.mock("./clickhouse", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./clickhouse")>()),
  queryClickhouse: async ({
    query,
    params,
  }: {
    query: string;
    params: Record<string, unknown>;
  }) => {
    queries.push(query);
    calls.push({ query, params });
    return resolved.ids.map(toRow);
  },
  queryClickhouseStream: async function* ({
    query,
    params,
  }: {
    query: string;
    params: { spanIds?: string[]; afterSpanId?: string } & Record<
      string,
      unknown
    >;
  }) {
    queries.push(query);
    calls.push({ query, params });
    if (params.spanIds) {
      boundSpanIdCounts.push(params.spanIds.length);
      yield* params.spanIds.map(toRow);
      return;
    }
    const start = params.afterSpanId
      ? rows.findIndex((row) => row.id === params.afterSpanId) + 1
      : 0;
    yield* rows.slice(start, start + 1);
  },
}));

import { getEventsStreamForEval } from "./events-stream";

const scoreFilter: FilterCondition[] = [
  {
    type: "numberObject",
    column: "SCORES",
    key: "quality",
    operator: ">",
    value: 0.5,
  },
];

describe("getEventsStreamForEval", () => {
  beforeEach(() => {
    queries.length = 0;
    calls.length = 0;
    boundSpanIdCounts.length = 0;
    resolved.ids = rows.map((row) => row.id);
  });

  it("aggregates scores once per batch, not once per page", async () => {
    const streamed: string[] = [];
    for await (const row of await getEventsStreamForEval({
      projectId: "project-1",
      filter: scoreFilter,
      rowLimit: 10,
      pageSize: 1,
    })) {
      streamed.push((row as { span_id: string }).span_id);
    }

    expect(streamed).toEqual(["span-c", "span-b", "span-a"]);
    expect(
      queries.filter((query) => query.includes("scores_agg")),
    ).toHaveLength(1);
  });

  it("keeps each page's span id parameter within ClickHouse's field size limit", async () => {
    resolved.ids = Array.from({ length: 4_500 }, () => crypto.randomUUID());

    let streamedCount = 0;
    for await (const _row of await getEventsStreamForEval({
      projectId: "project-1",
      filter: scoreFilter,
      rowLimit: 5_000,
    })) {
      streamedCount++;
    }

    expect(streamedCount).toBe(4_500);
    expect(Math.max(...boundSpanIdCounts)).toBeLessThanOrEqual(2_000);
  });

  // `start_time` is a zone-less DateTime64(6), so on a server whose timezone is
  // not UTC, `toString(e.start_time)` prints server-local time. The strings read
  // back are bound again as UTC, so both sides of that round trip must be UTC.
  describe("start_time round trip", () => {
    const utcStartTime = "toString(toTimeZone(e.start_time, 'UTC'))";

    it("reads resolved span start times as UTC and binds the page range as UTC", async () => {
      for await (const _row of await getEventsStreamForEval({
        projectId: "project-1",
        filter: scoreFilter,
        rowLimit: 10,
      })) {
        // drain
      }

      const resolve = calls.find((call) =>
        call.query.includes("AS start_time"),
      );
      expect(resolve?.query).toContain(`${utcStartTime} AS start_time`);

      const page = calls.find((call) =>
        call.query.includes("pageStartTimeFrom"),
      );
      expect(page?.query).toContain(
        "e.start_time >= {pageStartTimeFrom: DateTime64(6, 'UTC')}",
      );
      expect(page?.query).toContain(
        "e.start_time <= {pageStartTimeTo: DateTime64(6, 'UTC')}",
      );
      expect(page?.query).toContain(`${utcStartTime} AS cursor_start_time`);
      // The resolved strings are bound back unchanged, microseconds included.
      expect(page?.params).toMatchObject({
        pageStartTimeFrom: "2026-01-01 00:00:00.000000",
        pageStartTimeTo: "2026-01-01 00:00:00.000000",
      });
    });

    it("binds the resume cursor as UTC and returns the next cursor as UTC", async () => {
      const after = {
        startTime: "2026-01-01 00:00:00.123456",
        spanId: "span-c",
      };
      for await (const _row of await getEventsStreamForEval({
        projectId: "project-1",
        filter: [],
        rowLimit: 10,
        after,
      })) {
        // drain
      }

      const page = calls.find((call) => call.query.includes("afterStartTime"));
      expect(page?.query).toContain(
        "e.start_time <= {afterStartTime: DateTime64(6, 'UTC')}",
      );
      expect(page?.query).toContain(
        "e.start_time < {afterStartTime: DateTime64(6, 'UTC')}",
      );
      expect(page?.params).toMatchObject({ afterStartTime: after.startTime });
      expect(page?.query).toContain(`${utcStartTime} AS cursor_start_time`);
    });
  });
});
