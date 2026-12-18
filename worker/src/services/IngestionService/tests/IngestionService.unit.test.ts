import { beforeEach, expect, describe, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  applyObservationFieldOverflow: vi.fn(),
  validateAndInflateScoreOverride: undefined as
    | ((...args: unknown[]) => unknown)
    | undefined,
  findModelOverride: undefined as ((...args: unknown[]) => unknown) | undefined,
  recordIncrement: vi.fn(),
}));

vi.mock(
  "../../../features/observation-field-overflow/processObservationFieldOverflow",
  () => ({
    applyObservationFieldOverflow: mocks.applyObservationFieldOverflow,
  }),
);

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@langfuse/shared/src/server")>();
  return {
    ...actual,
    recordIncrement: (...args: unknown[]) => mocks.recordIncrement(...args),
    findModel: (...args: unknown[]) =>
      mocks.findModelOverride
        ? mocks.findModelOverride(...args)
        : (actual.findModel as (...a: unknown[]) => unknown)(...args),
    validateAndInflateScore: (...args: unknown[]) =>
      mocks.validateAndInflateScoreOverride
        ? mocks.validateAndInflateScoreOverride(...args)
        : (actual.validateAndInflateScore as (...a: unknown[]) => unknown)(
            ...args,
          ),
  };
});

vi.mock("../../ClickhouseWriter/eventByteAccounting", () => ({
  clickhouseComputesEventBytes: vi.fn(),
}));

import { IngestionService } from "../../IngestionService";
import {
  createTraceScore,
  type ObservationEvent,
  type ScoreEventType,
} from "@langfuse/shared/src/server";
import { TableName } from "../../ClickhouseWriter";
import { clickhouseComputesEventBytes } from "../../ClickhouseWriter/eventByteAccounting";

describe("IngestionService unit tests", () => {
  beforeEach(() => {
    vi.mocked(clickhouseComputesEventBytes).mockReturnValue(true);
    mocks.applyObservationFieldOverflow.mockReset();
    mocks.applyObservationFieldOverflow.mockImplementation(
      async (eventRecord) => eventRecord,
    );
    mocks.validateAndInflateScoreOverride = undefined;
    mocks.findModelOverride = undefined;
    mocks.recordIncrement.mockReset();
  });

  it.each([true, false])("server sizing: %s", async (useDefault) => {
    vi.mocked(clickhouseComputesEventBytes).mockReturnValue(useDefault);
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const rawOtelSpanBytes = 10_000_000;
    const eventRecord = await ingestionService.createEventRecord(
      {
        projectId: "project-id",
        traceId: "trace-id",
        spanId: "observation-id",
        parentSpanId: "",
        name: "post-media-size",
        type: "SPAN",
        environment: "default",
        startTimeISO: "2026-07-22T00:00:00.000Z",
        endTimeISO: "2026-07-22T00:00:01.000Z",
        input: "@@@langfuseMedia:type=image/png|id=media-id|source=bytes@@@",
        output: "multibyte 🔥 output",
        metadata: { nested: { value: "metadata" } },
        source: "otel",
        eventBytes: rawOtelSpanBytes,
      },
      "otel/project-id/raw-event.json",
    );

    expect(eventRecord.event_bytes).toBe(rawOtelSpanBytes);

    const stringify = vi.spyOn(JSON, "stringify");
    try {
      const persistedRecord =
        await ingestionService.writeEventRecord(eventRecord);
      expect(stringify).toHaveBeenCalledTimes(useDefault ? 0 : 1);
      expect(persistedRecord).toBe(addToQueue.mock.calls[0]![1]);
    } finally {
      stringify.mockRestore();
    }

    expect(addToQueue).toHaveBeenCalledOnce();
    const queuedRecord = addToQueue.mock.calls[0]?.[1];
    expect(queuedRecord).not.toBe(eventRecord);
    expect(eventRecord.event_bytes).toBe(rawOtelSpanBytes);
    const { event_bytes, ...row } = queuedRecord;
    expect(event_bytes).toBe(
      useDefault ? undefined : Buffer.byteLength(JSON.stringify(row), "utf8"),
    );
  });

  it("normalizes inline input and output after field overflow", async () => {
    const service = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue: vi.fn() } as any,
      {} as any,
    );
    const row = await service.createEventRecord(
      {
        projectId: "project",
        traceId: "trace",
        spanId: "span",
        startTimeISO: "2026-07-22T00:00:00Z",
        endTimeISO: "2026-07-22T00:00:01Z",
        metadata: {},
        source: "otel",
        input: "left\ud83d\nright",
        output: "😀\\ud83d\\n\udfff\n",
      },
      "event.json",
    );

    const persisted = await service.writeEventRecord(row);
    expect(mocks.applyObservationFieldOverflow).toHaveBeenCalledWith(
      expect.objectContaining({ input: "left\ud83d\nright" }),
    );
    expect(persisted.input).toBe("left\ufffd\nright");
    expect(persisted.output).toBe("😀\\ud83d\\n\ufffd\n");
  });

  describe("AI gateway attribution", () => {
    const createGatewayLikeEventRecord = (overrides: {
      ingestionApiKey: string;
      metadata?: Record<string, unknown>;
      providedCostDetails?: Record<string, number>;
    }) =>
      new IngestionService(
        {} as any,
        {} as any,
        { addToQueue: vi.fn() } as any,
        {} as any,
      ).createEventRecord(
        {
          projectId: "project-id",
          traceId: "trace-id",
          spanId: "observation-id",
          parentSpanId: "",
          name: "gateway-generation",
          type: "SPAN",
          environment: "default",
          startTimeISO: "2026-07-22T00:00:00.000Z",
          endTimeISO: "2026-07-22T00:00:01.000Z",
          providedCostDetails: overrides.providedCostDetails,
          metadata: overrides.metadata ?? {
            "langfuse.gateway.api_key.id": "gateway-key-1",
          },
          serviceName: "langfuse-ai-gateway",
          serviceVersion: "1.2.3",
          scopeName: "langfuse-ai-gateway",
          scopeVersion: "0.1.0",
          ingestionApiKey: overrides.ingestionApiKey,
          source: "otel",
        },
        "raw-event.json",
      );

    it("attributes a gateway-token upload to the gateway key and its scope-versioned service", async () => {
      const eventRecord = await createGatewayLikeEventRecord({
        ingestionApiKey: "gateway:grant-1",
      });

      expect(eventRecord).toMatchObject({
        ingestion_api_key: "gateway-key-1",
        service_name: "langfuse-ai-gateway",
        service_version: "0.1.0",
      });
    });

    it.each([
      { case: "an SDK key", ingestionApiKey: "pk-lf-spoofing-sdk" },
      { case: "a replay without an ingestion key", ingestionApiKey: "" },
    ])(
      "clears the gateway service claimed by $case and keeps its key",
      async ({ ingestionApiKey }) => {
        const eventRecord = await createGatewayLikeEventRecord({
          ingestionApiKey,
        });

        expect(eventRecord.ingestion_api_key).toBe(ingestionApiKey);
        expect(eventRecord.service_name).toBeUndefined();
        expect(eventRecord.service_version).toBeUndefined();
      },
    );

    it("rejects a gateway-token upload without a gateway key id", async () => {
      await expect(
        createGatewayLikeEventRecord({
          ingestionApiKey: "gateway:grant-1",
          metadata: {},
        }),
      ).rejects.toThrow("langfuse.gateway.api_key.id");
    });

    it("stores gateway-calculated costs as calculated without dropping cost_details", async () => {
      const gatewayCalculated = await createGatewayLikeEventRecord({
        ingestionApiKey: "gateway:grant-1",
        providedCostDetails: { input: 0.1, total: 0.1 },
        metadata: {
          "langfuse.gateway.api_key.id": "gateway-key-1",
          "langfuse.gateway.cost.source": "calculated",
        },
      });
      expect(gatewayCalculated.cost_details).toEqual({
        input: 0.1,
        total: 0.1,
      });
      expect(gatewayCalculated.provided_cost_details).toEqual({});

      const providerSupplied = await createGatewayLikeEventRecord({
        ingestionApiKey: "gateway:grant-1",
        providedCostDetails: { total: 0.25 },
      });
      expect(providerSupplied.cost_details).toEqual({ total: 0.25 });
      expect(providerSupplied.provided_cost_details).toEqual({ total: 0.25 });

      const spoofedNonGateway = await createGatewayLikeEventRecord({
        ingestionApiKey: "pk-lf-spoofing-sdk",
        providedCostDetails: { total: 0.25 },
        metadata: { "langfuse.gateway.cost.source": "calculated" },
      });
      expect(spoofedNonGateway.cost_details).toEqual({ total: 0.25 });
      expect(spoofedNonGateway.provided_cost_details).toEqual({ total: 0.25 });
    });
  });

  it("overflows only the direct events_full copy and preserves the enriched record", async () => {
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const eventRecord = await ingestionService.createEventRecord(
      {
        projectId: "project-id",
        traceId: "trace-id",
        spanId: "observation-id",
        parentSpanId: "",
        name: "overflow-copy",
        type: "SPAN",
        environment: "default",
        startTimeISO: "2026-07-22T00:00:00.000Z",
        endTimeISO: "2026-07-22T00:00:01.000Z",
        input: "original input",
        output: "original output",
        metadata: { keep: "small", large: { nested: "large" } },
        source: "otel",
        eventBytes: 1234,
      },
      "raw-event.json",
    );
    mocks.applyObservationFieldOverflow.mockResolvedValueOnce({
      ...eventRecord,
      input:
        "@@@langfuseMedia:type=text/plain|id=input-media|source=field_size_limit@@@",
      metadata_values: [
        "small",
        "@@@langfuseMedia:type=text/plain|id=metadata-media|source=field_size_limit@@@",
      ],
    });

    const persistedRecord =
      await ingestionService.writeEventRecord(eventRecord);

    expect(mocks.applyObservationFieldOverflow).toHaveBeenCalledWith(
      eventRecord,
    );
    expect(eventRecord.input).toBe("original input");
    expect(eventRecord.metadata_names).toEqual(["keep", "large.nested"]);
    expect(addToQueue).toHaveBeenCalledOnce();
    expect(addToQueue.mock.calls[0]?.[1]).toMatchObject({
      input: expect.stringContaining("input-media"),
      metadata_names: ["keep", "large.nested"],
      metadata_values: ["small", expect.stringContaining("metadata-media")],
    });
    expect(persistedRecord).toBe(addToQueue.mock.calls[0]![1]);
  });

  it("promotes provided usage and cost for model-less direct events", async () => {
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const eventRecord = await ingestionService.createEventRecord(
      {
        projectId: "project-id",
        traceId: "trace-id",
        spanId: "observation-id",
        name: "provided-cost",
        type: "GENERATION",
        environment: "default",
        startTimeISO: "2026-08-03T00:00:00.000Z",
        endTimeISO: "2026-08-03T00:00:01.000Z",
        providedUsageDetails: { total: 3 },
        providedCostDetails: { total: 0.03 },
        metadata: {},
        source: "otel",
      },
      "otel/project-id/raw-event.json",
    );

    expect(eventRecord.provided_usage_details).toEqual({ total: 3 });
    expect(eventRecord.usage_details).toEqual({ total: 3 });
    expect(eventRecord.provided_cost_details).toEqual({ total: 0.03 });
    expect(eventRecord.cost_details).toEqual({ total: 0.03 });
  });

  it("keeps legacy evaluator metadata for ClickHouse defaults", async () => {
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const eventRecord = await ingestionService.createEventRecord(
      {
        projectId: "project-id",
        traceId: "trace-id",
        spanId: "observation-id",
        name: "evaluator",
        type: "SPAN",
        environment: "default",
        startTimeISO: "2026-08-03T00:00:00.000Z",
        endTimeISO: "2026-08-03T00:00:01.000Z",
        metadata: {
          dispatcher_name: "test-dispatcher",
          evaluator_id: "evaluator-1",
          evaluation_rule_id: "rule-1",
          job_configuration_id: "legacy-rule-1",
          evaluator_test: "true",
        },
        source: "otel",
      },
      "otel/project-id/raw-event.json",
    );

    expect(eventRecord.evaluator_id).toBeUndefined();
    expect(eventRecord.evaluation_rule_id).toBeUndefined();
    expect(eventRecord.evaluator_execution_is_test).toBeUndefined();
    expect(eventRecord.metadata_names).toEqual([
      "dispatcher_name",
      "evaluator_id",
      "evaluation_rule_id",
      "job_configuration_id",
      "evaluator_test",
    ]);
    expect(eventRecord.metadata_values).toEqual([
      "test-dispatcher",
      "evaluator-1",
      "rule-1",
      "legacy-rule-1",
      "true",
    ]);
  });

  it("persists evaluation context in dedicated columns without removing metadata", async () => {
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const eventRecord = await ingestionService.createEventRecord(
      {
        projectId: "project-id",
        traceId: "trace-id",
        spanId: "observation-id",
        name: "evaluator",
        type: "SPAN",
        environment: "default",
        startTimeISO: "2026-08-03T00:00:00.000Z",
        endTimeISO: "2026-08-03T00:00:01.000Z",
        metadata: {
          evaluator_id: "legacy-evaluator-1",
          job_configuration_id: "legacy-rule-1",
          evaluator_test: "true",
        },
        evaluationContext: {
          evaluatorId: "evaluator-1",
          evaluationRuleId: "rule-1",
          evaluatorExecutionIsTest: false,
        },
        source: "otel",
      },
      "otel/project-id/raw-event.json",
    );

    expect(eventRecord.evaluator_id).toBe("evaluator-1");
    expect(eventRecord.evaluation_rule_id).toBe("rule-1");
    expect(eventRecord.evaluator_execution_is_test).toBe(false);
    expect(eventRecord.metadata_names).toEqual([
      "evaluator_id",
      "job_configuration_id",
      "evaluator_test",
    ]);
    expect(eventRecord.metadata_values).toEqual([
      "legacy-evaluator-1",
      "legacy-rule-1",
      "true",
    ]);
  });

  it("preserves non-JSON model parameter strings on direct events", async () => {
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const eventRecord = await ingestionService.createEventRecord(
      {
        projectId: "project-id",
        traceId: "trace-id",
        spanId: "observation-id",
        name: "invalid-model-parameters",
        type: "SPAN",
        environment: "default",
        startTimeISO: "2026-08-17T00:00:00.000Z",
        endTimeISO: "2026-08-17T00:00:01.000Z",
        modelParameters: "not-json",
        metadata: {},
        source: "otel",
      },
      "otel/project-id/raw-event.json",
    );

    expect(eventRecord.model_parameters).toBe("not-json");
  });

  it("passes direct-event attribute values to pricing", async () => {
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const getGenerationUsage = vi
      .spyOn(ingestionService as any, "getGenerationUsage")
      .mockResolvedValue({});

    const eventRecord = await ingestionService.createEventRecord(
      {
        projectId: "project-id",
        traceId: "trace-id",
        spanId: "observation-id",
        name: "primitive-pricing-attributes",
        type: "GENERATION",
        environment: "default",
        startTimeISO: "2026-08-18T00:00:00.000Z",
        endTimeISO: "2026-08-18T00:00:01.000Z",
        modelName: "model-name",
        modelParameters: {
          service_tier: "priority",
          temperature: 0.5,
          stream: true,
          nested: { ignored: "value" },
          list: ["ignored"],
          nil: null,
        },
        metadata: {
          region: "us",
          attempts: 2,
          cached: false,
          nested: { ignored: "value" },
          list: ["ignored"],
          nil: null,
        },
        source: "otel",
      },
      "otel/project-id/raw-event.json",
    );

    expect(eventRecord.model_parameters).toEqual({
      service_tier: "priority",
      temperature: 0.5,
      stream: true,
      nested: { ignored: "value" },
      list: ["ignored"],
      nil: null,
    });
    expect(getGenerationUsage).toHaveBeenCalledWith(
      expect.objectContaining({
        pricingMatchAttributeValues: {
          modelParameters: {
            service_tier: "priority",
            temperature: 0.5,
            stream: true,
            nested: { ignored: "value" },
            list: ["ignored"],
            nil: null,
          },
          metadata: {
            region: "us",
            attempts: 2,
            cached: false,
            nested: { ignored: "value" },
            list: ["ignored"],
            nil: null,
          },
        },
      }),
    );
  });

  it("uses only pricing attributes from the legacy event that supplies usage", async () => {
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const timestamp = "2026-07-22T00:00:00.000Z";
    const input = "x".repeat(11);
    const output = "y".repeat(11);
    const metadataValue = "z".repeat(11);
    const observationEventList: ObservationEvent[] = [
      {
        id: "event-id",
        timestamp,
        type: "generation-create",
        body: {
          id: "observation-id",
          traceId: "trace-id",
          startTime: timestamp,
          input,
          output,
          metadata: {
            large: metadataValue,
            count: 2,
            enabled: false,
            nested: { ignored: "value" },
            list: ["ignored"],
            nil: null,
          },
          modelParameters: {
            service_tier: "priority",
            temperature: 0.5,
            stream: true,
            nested: { ignored: "value" },
            list: ["ignored"],
            nil: null,
          },
          environment: "default",
        },
      },
      {
        id: "update-event-id",
        timestamp: "2026-07-22T00:00:01.000Z",
        type: "generation-update",
        body: {
          id: "observation-id",
          usage: {
            input: 12,
            output: 21,
          },
          modelParameters: { service_tier: "fast" },
          metadata: { region: "eu" },
        },
      },
    ];

    vi.spyOn(ingestionService as any, "getClickhouseRecord").mockResolvedValue(
      null,
    );
    vi.spyOn(ingestionService as any, "getPrompt").mockResolvedValue(null);
    vi.spyOn(ingestionService as any, "getGenerationUsage").mockResolvedValue(
      {},
    );

    await (ingestionService as any).processObservationEventList({
      projectId: "project-id",
      entityId: "observation-id",
      createdAtTimestamp: new Date(timestamp),
      observationEventList,
      writeToStagingTables: true,
      attribution: {
        ingestionApiKey: "api-key",
        ingestionSdkName: "sdk",
        ingestionSdkVersion: "1.0.0",
      },
    });

    expect(mocks.applyObservationFieldOverflow).not.toHaveBeenCalled();
    const getGenerationUsage = vi.mocked(
      (ingestionService as any).getGenerationUsage,
    );
    expect(
      getGenerationUsage.mock.calls[0]?.[0].pricingMatchAttributeValues,
    ).toEqual({
      modelParameters: { service_tier: "fast" },
      metadata: { region: "eu" },
    });
    for (const table of [
      TableName.Observations,
      TableName.ObservationsBatchStaging,
    ]) {
      expect(
        addToQueue.mock.calls.find(
          ([queuedTable]) => queuedTable === table,
        )?.[1],
      ).toMatchObject({
        input,
        output,
        metadata: { large: metadataValue },
      });
    }
  });

  it("correctly sorts events in ascending order by timestamp", async () => {
    const firstTrace = { timestamp: 1, type: "observation-create" };
    const secondTrace = { timestamp: 1, type: "observation-update" };
    const thirdTrace = { timestamp: 3, type: "observation-update" };

    const records = [thirdTrace, secondTrace, firstTrace];

    const sortedEventList = (IngestionService as any).toTimeSortedEventList(
      records,
    );

    expect(sortedEventList).toEqual([firstTrace, secondTrace, thirdTrace]);
    expect(sortedEventList).not.toBe(records); // Ensure that the original array is not mutated
  });

  it("puts the first-arriving of tied create events last so it wins the merge", () => {
    // OTel stamps a root span's trace-create and a child span's trace update
    // with the same start time; the child arrives first and must win.
    const first = { timestamp: 1, type: "trace-create", id: "first" };
    const second = { timestamp: 1, type: "trace-create", id: "second" };

    expect(
      (IngestionService as any).toTimeSortedEventList([first, second]),
    ).toEqual([second, first]);
  });

  it("keeps the last-arriving of tied update events last so it wins the merge", () => {
    const first = { timestamp: 1, type: "trace-update", id: "first" };
    const second = { timestamp: 1, type: "trace-update", id: "second" };

    expect(
      (IngestionService as any).toTimeSortedEventList([first, second]),
    ).toEqual([first, second]);
  });

  it("orders a mixed run of tied creates and updates deterministically", () => {
    // Creates sort before updates so the update wins the merge, and among the
    // tied creates the first-arriving one sorts last.
    const firstCreate = { timestamp: 1, type: "trace-create", id: "c0" };
    const update = { timestamp: 1, type: "trace-update", id: "u1" };
    const secondCreate = { timestamp: 1, type: "trace-create", id: "c2" };

    expect(
      (IngestionService as any).toTimeSortedEventList([
        firstCreate,
        update,
        secondCreate,
      ]),
    ).toEqual([secondCreate, firstCreate, update]);
  });

  it("keeps observation metadata values stringified after moving tool definitions to input", async () => {
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const tool = {
      type: "function",
      name: "get_weather",
      description: "Get weather.",
    };
    const timestamp = "2024-10-12T12:13:14.123Z";
    const observationEventList: ObservationEvent[] = [
      {
        id: "event-id",
        timestamp,
        type: "generation-create",
        body: {
          id: "observation-id",
          traceId: "trace-id",
          startTime: timestamp,
          input: [{ role: "user", content: "Need weather" }],
          metadata: {
            attributes: {
              "ai.prompt.tools": [tool],
              "custom.attribute": "keep-me",
            },
          },
          environment: "default",
        },
      },
    ];

    vi.spyOn(ingestionService as any, "getClickhouseRecord").mockResolvedValue(
      null,
    );
    vi.spyOn(ingestionService as any, "getPrompt").mockResolvedValue(null);
    vi.spyOn(ingestionService as any, "getGenerationUsage").mockResolvedValue(
      {},
    );

    await (ingestionService as any).processObservationEventList({
      projectId: "project-id",
      entityId: "observation-id",
      createdAtTimestamp: new Date(timestamp),
      observationEventList,
      writeToStagingTables: false,
      attribution: {
        ingestionApiKey: "pk-lf-test",
        ingestionSdkName: "langfuse-test",
        ingestionSdkVersion: "0.0.0",
      },
    });

    const observationRecord = addToQueue.mock.calls.find(
      ([table]) => table === TableName.Observations,
    )?.[1];

    expect(observationRecord?.metadata).toEqual({
      attributes: JSON.stringify({ "custom.attribute": "keep-me" }),
    });
  });

  it.each([
    [false, { metadata: "false" }],
    [0, { metadata: "0" }],
    ["", { metadata: "" }],
    [null, {}],
  ])("maps bare trace and observation metadata %j", (metadata, expected) => {
    const service = new IngestionService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    ) as any;
    const timestamp = "2024-10-12T12:13:14.123Z";
    const event = {
      id: "event-id",
      timestamp,
      body: { id: "id", traceId: "trace-id", metadata },
    };
    const params = { projectId: "project-id", entityId: "id" };

    const [trace] = service.mapTraceEventsToRecords({
      ...params,
      traceEventList: [{ ...event, type: "trace-create" }],
    });
    const [observation] = service.mapObservationEventsToRecords({
      ...params,
      prompt: null,
      observationEventList: [{ ...event, type: "span-create" }],
    });

    expect(trace.metadata).toEqual(expected);
    expect(observation.metadata).toEqual(expected);
  });

  it("persists evaluator identifiers after the score JSON round-trip", async () => {
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const timestamp = "2024-10-12T12:13:14.123Z";

    vi.spyOn(ingestionService as any, "getClickhouseRecord").mockResolvedValue(
      null,
    );
    const scoreEvent = JSON.parse(
      JSON.stringify({
        id: "event-id",
        timestamp,
        type: "score-create",
        body: {
          id: "score-id",
          dataType: "NUMERIC",
          name: "quality",
          value: 1,
          source: "EVAL",
          traceId: "trace-id",
          environment: "default",
          metadata: {
            job_execution_id: "job-1",
            evaluator_id: "legacy-evaluator-1",
            evaluation_rule_id: "legacy-rule-1",
            job_configuration_id: "legacy-job-configuration-1",
            evaluator_test: "true",
          },
          evaluatorId: "evaluator-1",
          evaluationRuleId: "rule-1",
        },
      }),
    ) as ScoreEventType;

    await (ingestionService as any).processScoreEventList({
      projectId: "project-id",
      entityId: "score-id",
      createdAtTimestamp: new Date(timestamp),
      scoreEventList: [scoreEvent],
      attribution: {
        ingestionApiKey: "pk-lf-unit-test",
        ingestionSdkName: "langfuse-test",
        ingestionSdkVersion: "0.0.0",
      },
    });

    expect(addToQueue).toHaveBeenCalledWith(
      TableName.Scores,
      expect.objectContaining({
        evaluator_id: "evaluator-1",
        evaluation_rule_id: "rule-1",
        metadata: {
          job_execution_id: "job-1",
          evaluator_id: "legacy-evaluator-1",
          evaluation_rule_id: "legacy-rule-1",
          job_configuration_id: "legacy-job-configuration-1",
          evaluator_test: "true",
        },
      }),
    );
  });

  it("keeps legacy score metadata for ClickHouse defaults", async () => {
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const timestamp = "2024-10-12T12:13:14.123Z";

    vi.spyOn(ingestionService as any, "getClickhouseRecord").mockResolvedValue(
      null,
    );

    await (ingestionService as any).processScoreEventList({
      projectId: "project-id",
      entityId: "score-id",
      createdAtTimestamp: new Date(timestamp),
      scoreEventList: [
        {
          id: "event-id",
          timestamp,
          type: "score-create",
          body: {
            id: "score-id",
            dataType: "NUMERIC",
            name: "quality",
            value: 1,
            source: "EVAL",
            traceId: "trace-id",
            environment: "default",
            metadata: {
              job_execution_id: "job-1",
              evaluator_id: "evaluator-1",
              job_configuration_id: "legacy-rule-1",
              evaluator_test: "true",
            },
          },
        },
      ] satisfies ScoreEventType[],
      attribution: {
        ingestionApiKey: "pk-lf-unit-test",
        ingestionSdkName: "langfuse-test",
        ingestionSdkVersion: "0.0.0",
      },
    });

    expect(addToQueue).toHaveBeenCalledWith(
      TableName.Scores,
      expect.objectContaining({
        evaluator_id: undefined,
        evaluation_rule_id: undefined,
        metadata: {
          job_execution_id: "job-1",
          evaluator_id: "evaluator-1",
          job_configuration_id: "legacy-rule-1",
          evaluator_test: "true",
        },
      }),
    );
  });

  it("preserves evaluator identifiers when a later score update omits them", async () => {
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const timestamp = "2024-10-12T12:13:14.123Z";

    vi.spyOn(ingestionService as any, "getClickhouseRecord").mockResolvedValue({
      ...createTraceScore({
        id: "score-id",
        project_id: "project-id",
        trace_id: "trace-id",
        timestamp: new Date(timestamp).getTime(),
      }),
      evaluator_id: "evaluator-1",
      evaluation_rule_id: "rule-1",
    });

    await (ingestionService as any).processScoreEventList({
      projectId: "project-id",
      entityId: "score-id",
      createdAtTimestamp: new Date(timestamp),
      scoreEventList: [
        {
          id: "event-id",
          timestamp,
          type: "score-update",
          body: {
            id: "score-id",
            comment: "updated",
          },
        } as ScoreEventType,
      ],
      attribution: {
        ingestionApiKey: "pk-lf-unit-test",
        ingestionSdkName: "langfuse-test",
        ingestionSdkVersion: "0.0.0",
      },
    });

    expect(addToQueue).toHaveBeenCalledWith(
      TableName.Scores,
      expect.objectContaining({
        evaluator_id: "evaluator-1",
        evaluation_rule_id: "rule-1",
      }),
    );
  });

  it("does not silently reject score batches with unexpected record errors", async () => {
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const timestamp = "2024-10-12T12:13:14.123Z";
    const scoreEventList: ScoreEventType[] = [
      {
        id: "event-id",
        timestamp,
        type: "score-create",
        body: {
          id: "score-id",
          dataType: "NUMERIC",
          name: "valid-score",
          value: 1,
          source: "API",
          traceId: "trace-id",
          environment: "default",
        },
      },
    ];

    vi.spyOn(ingestionService as any, "getClickhouseRecord").mockResolvedValue(
      null,
    );
    mocks.validateAndInflateScoreOverride = () => {
      throw new Error("unexpected score validation failure");
    };

    await expect(
      (ingestionService as any).processScoreEventList({
        projectId: "project-id",
        entityId: "score-id",
        createdAtTimestamp: new Date(timestamp),
        scoreEventList,
        attribution: {
          ingestionApiKey: "pk-lf-unit-test",
          ingestionSdkName: "langfuse-test",
          ingestionSdkVersion: "0.0.0",
        },
      }),
    ).rejects.toThrow("Unexpected error(s) validating score batch");

    expect(addToQueue).not.toHaveBeenCalled();
  });

  it("propagates unexpected score errors even when a ClickHouse score exists", async () => {
    const addToQueue = vi.fn();
    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      { addToQueue } as any,
      {} as any,
    );
    const timestamp = "2024-10-12T12:13:14.123Z";
    const scoreEventList: ScoreEventType[] = [
      {
        id: "event-id",
        timestamp,
        type: "score-update",
        body: {
          id: "score-id",
          dataType: "NUMERIC",
          name: "valid-score",
          value: 1,
          source: "API",
          traceId: "trace-id",
          environment: "default",
        },
      },
    ];

    vi.spyOn(ingestionService as any, "getClickhouseRecord").mockResolvedValue(
      createTraceScore({
        id: "score-id",
        project_id: "project-id",
        trace_id: "trace-id",
        timestamp: new Date(timestamp).getTime(),
      }),
    );
    mocks.validateAndInflateScoreOverride = () => {
      throw new Error("unexpected score validation failure");
    };

    await expect(
      (ingestionService as any).processScoreEventList({
        projectId: "project-id",
        entityId: "score-id",
        createdAtTimestamp: new Date(timestamp),
        scoreEventList,
        attribution: {
          ingestionApiKey: "pk-lf-unit-test",
          ingestionSdkName: "langfuse-test",
          ingestionSdkVersion: "0.0.0",
        },
      }),
    ).rejects.toThrow("Unexpected error(s) validating score batch");

    expect(addToQueue).not.toHaveBeenCalled();
  });

  it("keeps the last-arriving event when score events share a timestamp", async () => {
    // Re-sending the full score with the same id, name, and timestamp is the
    // documented way to overwrite it, so the events tie on timestamp and
    // arrival order has to decide the winner.
    const timestamp = "2026-08-31T12:00:00.000Z";
    const buildEvent = (id: string, value: string): ScoreEventType => ({
      id,
      timestamp,
      type: "score-create",
      body: {
        id: "score-id",
        name: "quality",
        dataType: "TEXT",
        source: "API",
        sessionId: "session-id",
        environment: "default",
        value,
      },
    });
    const first = buildEvent("event-first", "first");
    const second = buildEvent("event-second", "second");

    const mergeAndReadValue = async (events: ScoreEventType[]) => {
      const addToQueue = vi.fn();
      const ingestionService = new IngestionService(
        {} as any,
        {} as any,
        { addToQueue } as any,
        {} as any,
      );
      vi.spyOn(
        ingestionService as any,
        "getClickhouseRecord",
      ).mockResolvedValue(null);

      await ingestionService.mergeAndWrite({
        eventType: "score",
        projectId: "project-id",
        entityId: "score-id",
        createdAtTimestamp: new Date(timestamp),
        events,
        forwardToEventsTable: false,
        attribution: {
          ingestionApiKey: "pk-lf-unit-test",
          ingestionSdkName: "langfuse-test",
          ingestionSdkVersion: "0.0.0",
        },
      });

      expect(addToQueue).toHaveBeenCalledWith(
        TableName.Scores,
        expect.anything(),
      );
      return addToQueue.mock.calls[0]?.[1].string_value;
    };

    for (const events of [
      [first, second],
      [second, first],
    ]) {
      await expect(
        mergeAndReadValue(events),
        `arrival order ${events.map((e) => e.id).join(", ")}`,
      ).resolves.toBe(events.at(-1)?.body.value);
    }
  });

  it("records inferred cost outcome metrics for priced/unpriced usage without firing on expected cases", async () => {
    const { Decimal } = await import("@langfuse/shared");
    const makeModelLookup = (
      scope: "managed" | "custom",
      inputPrice: number,
    ) => ({
      model: {
        id: `model-${scope}`,
        projectId: scope === "managed" ? null : "project-id",
        organizationId: null,
      },
      pricingTiers: [
        {
          id: "tier-default",
          name: "Standard",
          isDefault: true,
          priority: 0,
          conditions: [],
          prices: [
            { usageType: "input", price: new Decimal(inputPrice) },
            { usageType: "output", price: new Decimal(inputPrice) },
          ],
        },
      ],
    });

    const ingestionService = new IngestionService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const runEvent = async (
      providedUsageDetails: Record<string, number>,
      providedCostDetails?: Record<string, number>,
    ) =>
      ingestionService.createEventRecord(
        {
          projectId: "project-id",
          traceId: "trace-id",
          spanId: "observation-id",
          name: "gen",
          type: "GENERATION",
          environment: "default",
          startTimeISO: "2026-12-18T00:00:00.000Z",
          endTimeISO: "2026-12-18T00:00:01.000Z",
          modelName: "gpt-6-luna",
          providedUsageDetails,
          providedCostDetails,
          metadata: {},
          source: "otel",
        },
        "otel/project-id/raw-event.json",
      );

    // 1. Managed model + unnormalized OpenAI Responses keys -> unpriced + unnormalized_provider_keys
    mocks.findModelOverride = async () => makeModelLookup("managed", 0.00001);
    await runEvent({ input_tokens: 100, output_tokens: 20, total_tokens: 120 });
    expect(mocks.recordIncrement).toHaveBeenCalledWith(
      "langfuse.ingestion.usage_details.unnormalized_provider_keys",
      1,
      { format: "openai_responses" },
    );
    expect(mocks.recordIncrement).toHaveBeenCalledWith(
      "langfuse.ingestion.cost_details.inferred",
      1,
      { outcome: "unpriced", model_scope: "managed", write_path: "events" },
    );

    // 1b. Unnormalized OpenAI Chat Completions keys -> openai_completions format
    mocks.recordIncrement.mockReset();
    await runEvent({
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
    });
    expect(mocks.recordIncrement).toHaveBeenCalledWith(
      "langfuse.ingestion.usage_details.unnormalized_provider_keys",
      1,
      { format: "openai_completions" },
    );

    // 1c. Native Anthropic Messages (input_tokens + output_tokens, no total_tokens) -> no unnormalized_provider_keys
    mocks.recordIncrement.mockReset();
    await runEvent({ input_tokens: 100, output_tokens: 20 });
    expect(
      mocks.recordIncrement.mock.calls.filter(
        ([name]) =>
          name ===
          "langfuse.ingestion.usage_details.unnormalized_provider_keys",
      ),
    ).toHaveLength(0);

    // 2. Managed free model ($0 price) + normal keys -> priced (NOT unpriced)
    mocks.recordIncrement.mockReset();
    mocks.findModelOverride = async () => makeModelLookup("managed", 0);
    await runEvent({ input: 100, output: 20, total: 120 });
    expect(mocks.recordIncrement).toHaveBeenCalledWith(
      "langfuse.ingestion.cost_details.inferred",
      1,
      { outcome: "priced", model_scope: "managed", write_path: "events" },
    );

    // 3. Custom model + unmatched keys -> tagged model_scope: "custom"
    mocks.recordIncrement.mockReset();
    mocks.findModelOverride = async () => makeModelLookup("custom", 0.00001);
    await runEvent({ custom_unit: 50 });
    expect(mocks.recordIncrement).toHaveBeenCalledWith(
      "langfuse.ingestion.cost_details.inferred",
      1,
      { outcome: "unpriced", model_scope: "custom", write_path: "events" },
    );

    // 4. Expected/valid exclusions: zero tokens, total-only usage, provided costs -> no metric
    mocks.recordIncrement.mockReset();
    mocks.findModelOverride = async () => makeModelLookup("managed", 0.00001);
    await runEvent({ input: 0, output: 0, total: 0 });
    await runEvent({ total: 100 });
    await runEvent({ input_tokens: 100, output_tokens: 20 }, { total: 0 });
    expect(
      mocks.recordIncrement.mock.calls.filter(
        ([name]) => name === "langfuse.ingestion.cost_details.inferred",
      ),
    ).toHaveLength(0);
  });
});
