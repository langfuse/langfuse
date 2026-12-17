// Golden SQL for the session transcript reads: structure on events_core, then
// generation and tool payloads on events_full.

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

import {
  getSessionTranscriptObservations,
  SESSION_TRANSCRIPT_LIMITS,
} from "./events-session-transcript";

const FIXED_PROJECT_ID = "golden-project";
const FIXED_SESSION_ID = "golden-session";
const FIXED_TIMESTAMP = new Date("2026-01-01T12:00:00.000Z");

const structureRow = (row: {
  id: string;
  trace_id?: string;
  parent_span_id?: string;
  type?: string;
  name?: string;
  start_time: string;
  level?: string;
  status_message?: string;
  trace_name?: string;
  event_bytes?: number;
  event_ts?: string;
}) => ({
  trace_id: "trace-a",
  parent_span_id: "",
  is_app_root: false,
  type: "SPAN",
  name: "",
  end_time: null,
  level: "DEFAULT",
  status_message: "",
  trace_name: "",
  event_bytes: 100,
  event_ts: "2026-01-01 12:00:01.000000",
  ...row,
});

const payloadRow = (row: {
  id: string;
  event_ts?: string;
  input: string;
  output: string;
}) => ({
  trace_id: "trace-a",
  event_ts: "2026-01-01 12:00:01.000000",
  metadata: {},
  ...row,
});

describeGolden(
  "golden: events-session-transcript.getSessionTranscriptObservations",
  () => {
    // The payload read runs only when the structure read returns a generation
    // or tool, and its bounds come from those rows.
    it("reads the structure, then generation and tool payloads", async () => {
      queueQueryResult([
        structureRow({
          id: "root",
          name: "chat",
          start_time: "2026-01-01 11:59:59.000000",
        }),
        structureRow({
          id: "tool",
          parent_span_id: "root",
          type: "TOOL",
          name: "search",
          start_time: "2026-01-01 12:00:00.000000",
        }),
        structureRow({
          id: "generation",
          parent_span_id: "root",
          type: "GENERATION",
          name: "llm",
          start_time: "2026-01-01 12:00:00.123456",
          level: "ERROR",
          status_message: "rate limited",
          event_ts: "2026-01-01 12:00:02.000000",
        }),
        structureRow({
          id: "step",
          trace_id: "trace-b",
          parent_span_id: "outer",
          name: "step",
          start_time: "2026-01-01 13:00:00.000000",
          trace_name: "follow-up",
        }),
        // A day after the session's first row: outside its window.
        structureRow({
          id: "late",
          trace_id: "trace-c",
          type: "GENERATION",
          start_time: "2026-01-02 11:59:59.500000",
        }),
      ]);
      queueQueryResult([
        payloadRow({
          id: "generation",
          event_ts: "2026-01-01 12:00:01.000000",
          input: '"old"',
          output: '"hi"',
        }),
        payloadRow({
          id: "generation",
          event_ts: "2026-01-01 12:00:02.000000",
          input: '"new"',
          output: '"hi"',
        }),
        payloadRow({ id: "tool", input: '{"q":"x"}', output: '"result"' }),
      ]);

      const result = await getSessionTranscriptObservations({
        projectId: FIXED_PROJECT_ID,
        sessionId: FIXED_SESSION_ID,
        timestamp: FIXED_TIMESTAMP,
      });

      expect(normalizeCapturedQueries(capturedQueries)).toMatchSnapshot();
      const observation = {
        traceId: "trace-a",
        parentObservationId: "root",
        endTime: null,
        level: "DEFAULT",
        statusMessage: null,
        metadata: {},
      };
      expect(result).toEqual({
        unavailableReason: null,
        observations: [
          {
            ...observation,
            id: "root",
            parentObservationId: null,
            type: "SPAN",
            name: "chat",
            startTime: new Date("2026-01-01T11:59:59.000Z"),
            input: null,
            output: null,
          },
          {
            ...observation,
            id: "tool",
            type: "TOOL",
            name: "search",
            startTime: new Date("2026-01-01T12:00:00.000Z"),
            input: { q: "x" },
            output: "result",
          },
          {
            ...observation,
            id: "generation",
            type: "GENERATION",
            name: "llm",
            startTime: new Date("2026-01-01T12:00:00.123Z"),
            level: "ERROR",
            statusMessage: "rate limited",
            input: "new",
            output: "hi",
          },
          {
            ...observation,
            id: "step",
            traceId: "trace-b",
            parentObservationId: "outer",
            type: "SPAN",
            name: "step",
            startTime: new Date("2026-01-01T13:00:00.000Z"),
            input: null,
            output: null,
          },
        ],
        traces: [
          {
            id: "trace-a",
            name: "chat",
            timestamp: new Date("2026-01-01T11:59:59.000Z"),
          },
          {
            id: "trace-b",
            name: "follow-up",
            timestamp: new Date("2026-01-01T13:00:00.000Z"),
          },
        ],
      });
    });

    it("skips the payload read for a session over the event byte cap", async () => {
      queueQueryResult([
        structureRow({
          id: "generation",
          type: "GENERATION",
          start_time: "2026-01-01 12:00:00.000000",
          event_bytes: SESSION_TRANSCRIPT_LIMITS.maxEventBytes + 1,
        }),
      ]);

      const result = await getSessionTranscriptObservations({
        projectId: FIXED_PROJECT_ID,
        sessionId: FIXED_SESSION_ID,
        timestamp: FIXED_TIMESTAMP,
      });

      expect(result).toEqual({ unavailableReason: "too_large" });
      expect(capturedQueries).toHaveLength(1);
    });

    // Rows arrive in start order, so a read cut at the row cap that reaches
    // past the session's first day holds all of that day.
    it("keeps a session whose read passes the row cap only after its first day", async () => {
      const { maxObservations } = SESSION_TRANSCRIPT_LIMITS;
      queueQueryResult([
        ...Array.from({ length: maxObservations }, (_, index) =>
          structureRow({
            id: `span-${index}`,
            start_time: "2026-01-01 12:00:00.000000",
          }),
        ),
        structureRow({ id: "late", start_time: "2026-01-02 12:00:00.000000" }),
      ]);

      const result = await getSessionTranscriptObservations({
        projectId: FIXED_PROJECT_ID,
        sessionId: FIXED_SESSION_ID,
        timestamp: FIXED_TIMESTAMP,
      });

      expect(result.unavailableReason).toBeNull();
      expect(
        result.unavailableReason === null && result.observations,
      ).toHaveLength(maxObservations);
    });
  },
);
