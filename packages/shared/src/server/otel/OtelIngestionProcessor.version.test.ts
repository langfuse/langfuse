import { describe, it, expect, vi } from "vitest";

// processToIngestionEvents awaits redis.set (seen-traces tracking); stub it so
// the suite runs without a live Redis server.
vi.mock("../redis/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../redis/redis")>()),
  redis: { set: vi.fn().mockResolvedValue("OK") },
}));

import {
  OtelIngestionProcessor,
  type ResourceSpan,
} from "./OtelIngestionProcessor";

const createProcessor = () =>
  new OtelIngestionProcessor({
    projectId: "test-project-version",
    publicKey: "pk-test",
    sdkName: "python",
    sdkVersion: "3.8.1",
  });

type OtelAttribute = {
  key: string;
  value: Record<string, unknown>;
};

const buildSpanBatch = (params: {
  spanAttributes?: OtelAttribute[];
  resourceAttributes?: OtelAttribute[];
  parentSpanId?: Buffer;
}): ResourceSpan[] => [
  {
    resource: {
      attributes: [
        { key: "service.name", value: { stringValue: "test-svc" } },
        ...(params.resourceAttributes ?? []),
      ],
    },
    scopeSpans: [
      {
        scope: { name: "langfuse-sdk", version: "3.8.1" },
        spans: [
          {
            traceId: Buffer.from("0123456789abcdef0123456789abcdef", "hex"),
            spanId: Buffer.from("0123456789abcdef", "hex"),
            ...(params.parentSpanId
              ? { parentSpanId: params.parentSpanId }
              : {}),
            name: "test-span",
            kind: 1,
            startTimeUnixNano: "1752384000000000000",
            endTimeUnixNano: "1752384001000000000",
            attributes: [
              {
                key: "langfuse.observation.type",
                value: { stringValue: "generation" },
              },
              ...(params.spanAttributes ?? []),
            ],
            status: {},
          },
        ],
      },
    ],
  },
];

describe("OtelIngestionProcessor scalar version and release coercion", () => {
  it.each([
    { label: "intValue", value: { intValue: 42 }, expected: "42" },
    {
      label: "intValue zero",
      value: { intValue: { low: 0, high: 0, unsigned: false } },
      expected: "0",
    },
    { label: "doubleValue", value: { doubleValue: 1.5 }, expected: "1.5" },
    { label: "boolValue true", value: { boolValue: true }, expected: "true" },
    {
      label: "boolValue false",
      value: { boolValue: false },
      expected: "false",
    },
  ])(
    "coerces span version and release ($label) across direct and legacy paths",
    async ({ value, expected }) => {
      const spanAttributes = [
        { key: "langfuse.version", value },
        { key: "langfuse.release", value },
      ];
      const rootBatch = buildSpanBatch({
        spanAttributes,
        resourceAttributes: [
          { key: "langfuse.release", value: { stringValue: "resource" } },
        ],
      });

      const directEvents = createProcessor().processToEvent(rootBatch);
      expect(directEvents).toHaveLength(1);
      expect(directEvents[0].version).toBe(expected);
      expect(directEvents[0].release).toBe(expected);

      const legacyRootEvents =
        await createProcessor().processToIngestionEvents(rootBatch);
      const rootTrace = legacyRootEvents.find((e) => e.type === "trace-create");
      const rootObs = legacyRootEvents.find(
        (e) => e.type === "generation-create",
      );
      expect(rootTrace?.body.version).toBe(expected);
      expect(rootTrace?.body.release).toBe(expected);
      expect(rootObs?.body.version).toBe(expected);

      // Child span with trace updates hits the hasTraceUpdates && !isRootSpan branch
      const childUpdateBatch = buildSpanBatch({
        parentSpanId: Buffer.from("fedcba9876543210", "hex"),
        spanAttributes: [
          { key: "langfuse.trace.name", value: { stringValue: "updated" } },
          ...spanAttributes,
        ],
      });
      const legacyChildEvents =
        await createProcessor().processToIngestionEvents(childUpdateBatch);
      const updatedTrace = legacyChildEvents.find(
        (e) => e.type === "trace-create",
      );
      expect(updatedTrace?.body.version).toBe(expected);
      expect(updatedTrace?.body.release).toBe(expected);
    },
  );

  it.each([
    { label: "intValue", value: { intValue: 7 }, expected: "7" },
    { label: "doubleValue", value: { doubleValue: 2.1 }, expected: "2.1" },
    { label: "boolValue", value: { boolValue: false }, expected: "false" },
  ])(
    "coerces resource version and release ($label) across direct and legacy paths",
    async ({ value, expected }) => {
      const batch = buildSpanBatch({
        resourceAttributes: [
          { key: "service.version", value },
          { key: "langfuse.release", value },
        ],
      });

      const directEvents = createProcessor().processToEvent(batch);
      expect(directEvents).toHaveLength(1);
      expect(directEvents[0].version).toBe(expected);
      expect(directEvents[0].serviceVersion).toBe(expected);
      expect(directEvents[0].release).toBe(expected);

      const legacyEvents =
        await createProcessor().processToIngestionEvents(batch);
      const trace = legacyEvents.find((e) => e.type === "trace-create");
      const obs = legacyEvents.find((e) => e.type === "generation-create");
      expect(trace?.body.version).toBe(expected);
      expect(trace?.body.release).toBe(expected);
      expect(obs?.body.version).toBe(expected);
    },
  );

  it("prefers numeric 0 on langfuse.version over resource service.version", () => {
    const batch = buildSpanBatch({
      spanAttributes: [{ key: "langfuse.version", value: { intValue: 0 } }],
      resourceAttributes: [
        { key: "service.version", value: { stringValue: "9.9.9" } },
      ],
    });

    const events = createProcessor().processToEvent(batch);
    expect(events).toHaveLength(1);
    expect(events[0].version).toBe("0");
    expect(events[0].serviceVersion).toBe("9.9.9");
  });
});
