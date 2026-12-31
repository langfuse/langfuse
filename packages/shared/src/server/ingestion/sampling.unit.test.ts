import { afterEach, describe, expect, it, vi } from "vitest";

import type { ResourceSpan } from "../otel/OtelIngestionProcessor";
import { isTraceIdInSample, sampleResourceSpans } from "./sampling";
import { eventTypes, type IngestionEventType } from "./types";

const sampledProjects = vi.hoisted(() => new Map<string, number>());

vi.mock("../../env", () => ({
  env: { LANGFUSE_INGESTION_PROCESSING_SAMPLED_PROJECTS: sampledProjects },
}));
vi.mock("../instrumentation", () => ({ recordIncrement: vi.fn() }));

const PROJECT_ID = "sampled-project";
const TRACE_IDS = Array.from({ length: 20 }, (_, i) =>
  (i + 1).toString(16).padStart(32, "0"),
);

const setRate = (rate: number) => sampledProjects.set(PROJECT_ID, rate);

const batch = (traceIds: unknown[]) =>
  [
    { scopeSpans: [{ spans: traceIds.map((traceId) => ({ traceId })) }] },
  ] as unknown as ResourceSpan[];

const keptTraceIds = (traceIds: unknown[]) =>
  sampleResourceSpans({
    projectId: PROJECT_ID,
    resourceSpans: batch(traceIds),
  })[0].scopeSpans?.[0].spans?.map((span) => span.traceId);

describe("sampleResourceSpans", () => {
  afterEach(() => sampledProjects.clear());

  it("returns the batch as it is when the project is not sampled", () => {
    const resourceSpans = batch(TRACE_IDS);
    expect(sampleResourceSpans({ projectId: PROJECT_ID, resourceSpans })).toBe(
      resourceSpans,
    );
  });

  it("drops every span at rate 0 and keeps every span at rate 1", () => {
    setRate(0);
    expect(keptTraceIds(TRACE_IDS)).toEqual([]);
    setRate(1);
    expect(keptTraceIds(TRACE_IDS)).toEqual(TRACE_IDS);
  });

  it("keeps the same traces as the check for ingestion events", () => {
    setRate(0.5);
    const expected = TRACE_IDS.filter(
      (id) =>
        isTraceIdInSample({
          projectId: PROJECT_ID,
          event: {
            type: eventTypes.TRACE_CREATE,
            body: { id },
          } as IngestionEventType,
        }).isSampled,
    );

    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(TRACE_IDS.length);
    expect(keptTraceIds(TRACE_IDS)).toEqual(expected);
  });

  it("decides the same for every form a trace ID arrives in", () => {
    setRate(0.5);
    for (const traceId of TRACE_IDS) {
      const bytes = Buffer.from(traceId, "hex");
      const kept = keptTraceIds([traceId, [...bytes], bytes.toJSON()]);
      expect([0, 3]).toContain(kept?.length);
    }
  });

  it("leaves spans without a trace ID and malformed parts of a batch alone", () => {
    setRate(0);
    expect(keptTraceIds([undefined, "", 5, TRACE_IDS[0]])).toEqual([
      undefined,
      "",
      5,
    ]);

    const malformed = [
      null,
      {},
      { scopeSpans: "x" },
      { scopeSpans: [null, { spans: {} }, { spans: [null] }] },
    ] as unknown as ResourceSpan[];
    expect(
      sampleResourceSpans({ projectId: PROJECT_ID, resourceSpans: malformed }),
    ).toEqual(malformed);
  });
});
