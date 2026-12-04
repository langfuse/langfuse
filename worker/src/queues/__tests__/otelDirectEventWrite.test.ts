import { afterAll, describe, it, expect, vi } from "vitest";
import { type Job } from "bullmq";
import type { EarlyOtelBatch } from "@langfuse/native";
import {
  createEvent,
  getS3EventStorageClient,
  markProjectIngestFailure,
  OtelIngestionProcessor,
  QueueJobs,
  recordDistribution,
  recordIncrement,
  uploadMediaForTrace,
  type QueueName,
  type TQueueJobTypes,
} from "@langfuse/shared/src/server";
import { env } from "../../env";
import * as otelPreparation from "../../features/otel-ingestion/prepareOtelBatch";
import * as mediaRestoration from "../../features/otel-media/resolveExtractedMedia";
import { IngestionService } from "../../services/IngestionService";
import { ClickhouseWriter } from "../../services/ClickhouseWriter";
import { fetchEvalRules } from "../../features/evaluation/fetchEvalRules";
import { scheduleObservationEvals } from "../../features/evaluation/observationEval/scheduleObservationEvals";
import { createObservationEvalSchedulerDeps } from "../../features/evaluation/observationEval/createSchedulerDeps";
import { Prisma } from "@langfuse/shared/src/db";
import { observationForEvalSchema, TopicsTargetObject } from "@langfuse/shared";
import {
  getTraceEvalsProcessingSampling,
  isTraceEvalsProcessingActive,
} from "@langfuse/shared/src/server";
import {
  getTopicsProcessingSampling,
  isTopicsProcessingActive,
} from "@langfuse/shared/topics/server";
import { processOtelEvents } from "../../features/otel-ingestion/processOtelEvents";
import { recordTraceActivity } from "../../features/traceDispatch/traceRuleRecording";
import {
  createTestEvalConfig,
  createMockSchedulerDeps,
} from "../../features/evaluation/observationEval/__tests__/fixtures";
import { prepareOtelBatch } from "../../features/otel-ingestion/prepareOtelBatch";
import { processRustOtelEvents } from "../../features/otel-ingestion/processRustOtelEvents";
import { admitOtelShadowBatch } from "../../features/otel-ingestion/shadow/run";
import { productionRustOtelWrites } from "../../features/otel-ingestion/otelWrites";
import { productionEvalWrites } from "../../features/evaluation/scheduleEvals";
import { encodeOtelLookups } from "../../features/otel-ingestion/encodeOtelLookups";
import {
  batchContainsLangfuseScope,
  checkHeaderBasedDirectWrite,
  checkSdkVersionRequirements,
  getSdkInfoFromResourceSpans,
  isLangfuseSdkTraffic,
  isOrgPastOtelDirectWriteCutoff,
  otelIngestionQueueProcessorBuilder,
  resolveOtelWritePath,
  shouldProcessLegacyOtelMedia,
  type SdkInfo,
} from "../otelIngestionQueue";

vi.hoisted(() => {
  vi.stubEnv("LANGFUSE_OTEL_MEDIA_UPLOAD_CONCURRENCY", "5");
  vi.stubEnv("LANGFUSE_EVENTS_DISPATCH_ENABLED", undefined);
});
afterAll(() => vi.unstubAllEnvs());

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  // Queue construction requires Redis; its service methods are mocked below.
  redis: {},
  getS3EventStorageClient: vi.fn(),
  markProjectIngestFailure: vi.fn(),
  recordIncrement: vi.fn(),
  recordDistribution: vi.fn(),
  uploadMediaForTrace: vi.fn(),
  isTraceEvalsProcessingActive: vi.fn().mockResolvedValue(false),
  getTraceEvalsProcessingSampling: vi.fn().mockResolvedValue(0),
}));
vi.mock("../../features/evaluation/fetchEvalRules", () => ({
  fetchEvalRules: vi.fn().mockResolvedValue({
    observationRules: [],
    traceTranscriptRules: [],
  }),
}));
vi.mock(
  "../../features/evaluation/observationEval/createSchedulerDeps",
  () => ({
    createObservationEvalSchedulerDeps: vi.fn(),
  }),
);
vi.mock(
  "../../features/evaluation/observationEval/scheduleObservationEvals",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../features/evaluation/observationEval/scheduleObservationEvals")
    >()),
    scheduleObservationEvals: vi.fn(),
  }),
);
vi.mock(
  "../../features/otel-ingestion/prepareOtelBatch",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../features/otel-ingestion/prepareOtelBatch")
    >()),
    prepareOtelBatch: vi.fn(),
  }),
);
vi.mock("../../features/otel-ingestion/processRustOtelEvents", () => ({
  processRustOtelEvents: vi.fn(),
}));

describe("Rust OTEL events-only queue path", () => {
  it.each([
    {
      selection: "the deployment default is Rust",
      implementation: "rust",
      listed: [],
    },
    {
      selection: "the project is listed and the default is TypeScript",
      implementation: "ts",
      listed: ["project"],
    },
  ])(
    "skips legacy TypeScript conversion and sends the prepared batch to Rust when $selection",
    async ({ implementation, listed }) => {
      const original = {
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED:
          env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED,
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS:
          env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS,
        LANGFUSE_OTEL_DIRECT_IMPLEMENTATION:
          env.LANGFUSE_OTEL_DIRECT_IMPLEMENTATION,
        LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS:
          env.LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS,
        LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED:
          env.LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED,
        LANGFUSE_S3_MEDIA_UPLOAD_BUCKET: env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET,
        LANGFUSE_MIGRATION_V4_WRITE_MODE: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
        LANGFUSE_MIGRATION_V4_NATIVE_OTEL_BEHAVIOUR:
          env.LANGFUSE_MIGRATION_V4_NATIVE_OTEL_BEHAVIOUR,
      };
      Object.assign(env, {
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED: "true",
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS: ["project"],
        LANGFUSE_OTEL_DIRECT_IMPLEMENTATION: implementation,
        LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS: listed,
        LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED: "true",
        LANGFUSE_S3_MEDIA_UPLOAD_BUCKET: "media-bucket",
        LANGFUSE_MIGRATION_V4_WRITE_MODE: "events_only",
        LANGFUSE_MIGRATION_V4_NATIVE_OTEL_BEHAVIOUR: "direct",
      });

      const batch = {
        copyJsonBuffer: vi.fn(async () => Buffer.from("[]")),
        media: [],
        dispose: vi.fn(),
      };
      const processToIngestionEvents = vi
        .spyOn(OtelIngestionProcessor.prototype, "processToIngestionEvents")
        .mockResolvedValue([]);
      const processRust = vi
        .mocked(processRustOtelEvents)
        .mockResolvedValue(undefined);

      try {
        vi.mocked(getS3EventStorageClient).mockReturnValue({
          downloadBytes: vi.fn().mockResolvedValue(Uint8Array.from([91, 93])),
        } as unknown as ReturnType<typeof getS3EventStorageClient>);
        vi.mocked(prepareOtelBatch).mockResolvedValue({
          batch: batch as never,
        });
        vi.spyOn(ClickhouseWriter, "getInstance").mockReturnValue(
          {} as ClickhouseWriter,
        );

        const processor = otelIngestionQueueProcessorBuilder(false);
        await processor(
          {
            data: {
              id: "ingestion",
              timestamp: new Date(),
              name: QueueJobs.OtelIngestionJob,
              payload: {
                data: { fileKey: "synthetic.json" },
                authCheck: {
                  validKey: true,
                  scope: {
                    projectId: "project",
                    orgId: "org",
                  },
                },
              },
            },
          } as Job<TQueueJobTypes[QueueName.OtelIngestionQueue]>,
          undefined,
        );

        expect(processToIngestionEvents).not.toHaveBeenCalled();
        expect(batch.copyJsonBuffer).not.toHaveBeenCalled();
        expect(prepareOtelBatch).toHaveBeenCalledWith(
          expect.objectContaining({ retainNativeBatch: true }),
        );
        expect(processRust).toHaveBeenCalledOnce();
        expect(processRust).toHaveBeenCalledWith(
          expect.objectContaining({ batch }),
        );
        expect(recordIncrement).toHaveBeenCalledWith(
          "langfuse.ingestion.otel.write_path",
          1,
          { path: "direct_env" },
        );
        expect(recordIncrement).toHaveBeenCalledWith(
          "langfuse.ingestion.otel.direct_implementation",
          1,
          { implementation: "rust" },
        );
        expect(recordIncrement).toHaveBeenCalledWith(
          "langfuse.ingestion.otel.skipped_legacy_writes",
          1,
        );
      } finally {
        Object.assign(env, original);
        vi.restoreAllMocks();
        vi.clearAllMocks();
      }
    },
  );
});

describe("native Rust trace activity", () => {
  it("records accepted sampled rows by default without projecting eval observations", async () => {
    const { processRustOtelEvents: processNative } = await vi.importActual<
      typeof import("../../features/otel-ingestion/processRustOtelEvents")
    >("../../features/otel-ingestion/processRustOtelEvents");
    const original = {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
      LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED:
        env.LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED,
      LANGFUSE_MIGRATION_V4_WRITE_MODE: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
    };
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "DEV",
      LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED: "false",
      LANGFUSE_MIGRATION_V4_WRITE_MODE: "events_only",
    });
    vi.mocked(getTopicsProcessingSampling).mockResolvedValue(1);
    const projectId = "project";
    vi.mocked(fetchEvalRules).mockResolvedValue({
      observationRules: [],
      traceTranscriptRules: [],
    });
    let recordedActivity: unknown;
    vi.mocked(recordTraceActivity).mockImplementation(
      async (_projectId, activity) => {
        recordedActivity = structuredClone(activity);
      },
    );
    const records = (
      [
        ["trace-a", "same", "production", 11],
        ["trace-b", "same", "production", 22],
        ["trace-c", "third", "langfuse-llm-as-a-judge", 33],
      ] as const
    ).map(([traceId, id, environment, serializedEventBytes], index) => ({
      event: { ids: { project_id: projectId, trace_id: traceId, id } },
      traceId,
      startTimeIso: new Date(Date.UTC(2026, 9, 29, 10, 0, index)).toISOString(),
      environment,
      serializedEventBytes,
    }));
    const traceIds = records.map(({ traceId }) => traceId);
    const addToQueue = vi.fn(
      (_table: unknown, event: { ids: { trace_id: string } }) => {
        if (event.ids.trace_id === "trace-b")
          throw new Error("writer rejected");
      },
    );
    const processing = {
      complete: vi.fn().mockResolvedValue({
        finalized: { events: records },
        overflowRequests: [],
      }),
      dispose: vi.fn().mockResolvedValue(undefined),
    };
    vi.spyOn(ClickhouseWriter, "getNativeInstance").mockReturnValue({
      addToQueue,
    } as unknown as ClickhouseWriter);

    try {
      await processNative({
        writes: productionRustOtelWrites(),
        batch: {
          process: vi.fn().mockResolvedValue({
            batch: processing,
            mediaRequests: [],
            lookupRequests: [],
            traceIds,
          }),
        } as never,
        context: {
          projectId,
          fileKey: "native.json",
          ingestionApiKey: "",
          ingestionSdkName: "test",
          ingestionSdkVersion: "test",
          now: "2026-10-29T10:00:00.000Z",
          isLangfuseInternal: false,
        },
      });

      expect(processing.complete).toHaveBeenCalledWith(
        [],
        encodeOtelLookups([]),
        undefined,
        undefined,
        traceIds,
      );
      expect(addToQueue).toHaveBeenCalledTimes(records.length);
      expect(recordDistribution).toHaveBeenCalledWith(
        "langfuse.ingestion.otel.trace_count",
        records.length,
      );
      expect(recordDistribution).toHaveBeenCalledWith(
        "langfuse.ingestion.otel.observation_count",
        records.length,
      );
      expect(recordTraceActivity).toHaveBeenCalledOnce();
      expect(recordedActivity).toEqual([
        {
          traceId: "trace-a",
          spanStartTimeISO: records[0].startTimeIso,
          ruleIds: [],
          serializedEventBytes: records[0].serializedEventBytes,
        },
      ]);
    } finally {
      Object.assign(env, original);
      vi.mocked(getTopicsProcessingSampling).mockResolvedValue(0);
      vi.restoreAllMocks();
      vi.clearAllMocks();
    }
  });

  it("uploads overflow fields through the bounded scheduler and restores request order", async () => {
    const { processRustOtelEvents: processNative } = await vi.importActual<
      typeof import("../../features/otel-ingestion/processRustOtelEvents")
    >("../../features/otel-ingestion/processRustOtelEvents");
    const original = {
      LANGFUSE_EVENTS_DISPATCH_ENABLED: env.LANGFUSE_EVENTS_DISPATCH_ENABLED,
      LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED:
        env.LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED,
      LANGFUSE_OBSERVATION_FIELD_SIZE_LIMIT_BYTES:
        env.LANGFUSE_OBSERVATION_FIELD_SIZE_LIMIT_BYTES,
      LANGFUSE_S3_MEDIA_UPLOAD_BUCKET: env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET,
    };
    Object.assign(env, {
      LANGFUSE_EVENTS_DISPATCH_ENABLED: "false",
      LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED: "true",
      LANGFUSE_OBSERVATION_FIELD_SIZE_LIMIT_BYTES: 1024,
      LANGFUSE_S3_MEDIA_UPLOAD_BUCKET: "media-bucket",
    });
    vi.mocked(fetchEvalRules).mockResolvedValue({
      observationRules: [],
      traceTranscriptRules: [],
    });

    const uploads = Array.from({ length: 6 }, () =>
      Promise.withResolvers<{ mediaId: string; outcome: "uploaded" }>(),
    );
    const started: number[] = [];
    let active = 0;
    let peak = 0;
    vi.mocked(uploadMediaForTrace).mockImplementation(
      async ({ contentBytes }) => {
        const index = Number(Buffer.from(contentBytes).toString().slice(5));
        started.push(index);
        active += 1;
        peak = Math.max(peak, active);
        try {
          return await uploads[index]!.promise;
        } finally {
          active -= 1;
        }
      },
    );
    const overflowRequests = Array.from({ length: 6 }, (_, index) => ({
      index,
      eventIndex: index,
      traceId: `trace-${index}`,
      observationId: `span-${index}`,
      field: "output",
      metadataIndex: undefined,
      byteLength: 2048,
      sha256Hash: `hash-${index}`,
    }));
    const finalize = vi.fn().mockResolvedValue({ events: [] });
    const processing = {
      complete: vi.fn().mockResolvedValue({
        finalized: undefined,
        overflowRequests,
      }),
      overflowBody: vi.fn(async (index: number) =>
        Buffer.from(`body-${index}`),
      ),
      finalize,
      dispose: vi.fn().mockResolvedValue(undefined),
    };

    try {
      const processBatch = vi.fn().mockResolvedValue({
        batch: processing,
        mediaRequests: [],
        lookupRequests: [],
        traceIds: [],
      });
      const replay = processNative({
        writes: productionRustOtelWrites(),
        batch: {
          process: processBatch,
        } as never,
        context: {
          projectId: "project",
          fileKey: "overflow.json",
          now: "2026-10-29T10:00:00.000Z",
          isLangfuseInternal: false,
          ingestionApiKey: "",
          ingestionSdkName: "test",
          ingestionSdkVersion: "test",
        },
      });

      await vi.waitFor(() => expect(started).toHaveLength(5));
      expect(peak).toBe(5);
      uploads[1]!.resolve({ mediaId: "media-1", outcome: "uploaded" });
      await vi.waitFor(() => expect(started).toHaveLength(6));
      for (const index of [4, 0, 5, 3, 2]) {
        uploads[index]!.resolve({
          mediaId: `media-${index}`,
          outcome: "uploaded",
        });
      }

      await replay;
      expect(peak).toBe(5);
      expect(finalize).toHaveBeenCalledWith(
        overflowRequests.map(({ index }) => ({
          index,
          reference: `@@@langfuseMedia:type=text/plain|id=media-${index}|source=field_size_limit@@@`,
        })),
        undefined,
        undefined,
      );
    } finally {
      for (const upload of uploads) {
        upload.resolve({ mediaId: "cleanup", outcome: "uploaded" });
      }
      Object.assign(env, original);
      vi.mocked(uploadMediaForTrace).mockReset();
      vi.clearAllMocks();
    }
  });

  it("reaches media storage and the events writer only through its writes", async () => {
    const { processRustOtelEvents: processNative } = await vi.importActual<
      typeof import("../../features/otel-ingestion/processRustOtelEvents")
    >("../../features/otel-ingestion/processRustOtelEvents");
    const original = {
      LANGFUSE_EVENTS_DISPATCH_ENABLED: env.LANGFUSE_EVENTS_DISPATCH_ENABLED,
      LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED:
        env.LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED,
      LANGFUSE_S3_MEDIA_UPLOAD_BUCKET: env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET,
    };
    Object.assign(env, {
      LANGFUSE_EVENTS_DISPATCH_ENABLED: "false",
      LANGFUSE_OBSERVATION_FIELD_OVERFLOW_ENABLED: "true",
      LANGFUSE_S3_MEDIA_UPLOAD_BUCKET: "media-bucket",
    });
    vi.mocked(fetchEvalRules).mockResolvedValue({
      observationRules: [],
      traceTranscriptRules: [],
    });
    const productionWriter = vi.spyOn(ClickhouseWriter, "getNativeInstance");
    const writes = {
      uploadMedia: vi
        .fn()
        .mockResolvedValue({ mediaId: "media", outcome: "uploaded" }),
      linkMedia: vi.fn(),
      evalWrites: vi.fn(),
      writeEvent: vi.fn(),
    };
    const record = {
      event: { ids: { id: "span" } },
      traceId: "trace",
      startTimeIso: "2026-10-29T10:00:00.000Z",
      environment: "default",
    };
    const target = { traceId: "trace", observationId: "span" };
    const processing = {
      mediaBody: vi.fn().mockResolvedValue(Buffer.from("image")),
      overflowBody: vi.fn().mockResolvedValue(Buffer.from("text")),
      complete: vi.fn().mockResolvedValue({
        overflowRequests: [
          {
            ...target,
            index: 0,
            field: "output",
            byteLength: 2048,
            sha256Hash: "overflow-hash",
          },
        ],
      }),
      finalize: vi.fn().mockResolvedValue({ events: [record] }),
      dispose: vi.fn().mockResolvedValue(undefined),
    };

    try {
      await processNative({
        writes,
        batch: {
          process: vi.fn().mockResolvedValue({
            batch: processing,
            mediaRequests: [
              {
                ...target,
                index: 0,
                mediaIndex: 0,
                kind: "base64_data_uri",
                contentType: "image/png",
                field: "input",
                sha256Hash: "media-hash",
                originalByteLength: 5,
                reference:
                  "@@@langfuseMedia:type=image/png|id=pending|source=base64_data_uri@@@",
              },
            ],
            lookupRequests: [],
            traceIds: [],
          }),
        } as never,
        context: {
          projectId: "project",
          fileKey: "writes.json",
          now: "2026-10-29T10:00:00.000Z",
          isLangfuseInternal: false,
          ingestionApiKey: "",
          ingestionSdkName: "test",
          ingestionSdkVersion: "test",
        },
      });

      expect(
        writes.uploadMedia.mock.calls.map(([upload]) => upload.sha256Hash),
      ).toEqual(["media-hash", "overflow-hash"]);
      expect(writes.writeEvent).toHaveBeenCalledExactlyOnceWith(record);
      expect(uploadMediaForTrace).not.toHaveBeenCalled();
      expect(productionWriter).not.toHaveBeenCalled();
    } finally {
      Object.assign(env, original);
      productionWriter.mockRestore();
      vi.clearAllMocks();
    }
  });
});

vi.mock("../../features/traceDispatch/traceRuleRecording", () => ({
  recordTraceActivity: vi.fn(),
}));

vi.mock("@langfuse/shared/topics/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/topics/server")>()),
  isTopicsProcessingActive: vi.fn().mockResolvedValue(false),
  getTopicsProcessingSampling: vi.fn().mockResolvedValue(0),
}));

describe("trace-rule recording at the evaluation stage", () => {
  it.each([
    { mode: "eval-only", shouldWriteToEventsTable: false, writeFails: false },
    { mode: "failed write", shouldWriteToEventsTable: true, writeFails: true },
    {
      mode: "one write fails",
      shouldWriteToEventsTable: true,
      writeFails: false,
      failedSpanId: "other",
    },
    {
      mode: "invalid eval observation",
      shouldWriteToEventsTable: true,
      writeFails: false,
      invalidSpanId: "match",
    },
    {
      mode: "ingestion disabled",
      shouldWriteToEventsTable: true,
      writeFails: false,
      ingestionEnabled: false,
      observationRulesEnabled: false,
    },
    {
      mode: "Topics disabled",
      shouldWriteToEventsTable: true,
      writeFails: false,
      topicsEnabled: false,
      traceEvalsEnabled: false,
      observationRulesEnabled: false,
    },
    {
      mode: "trace evals processing inactive",
      shouldWriteToEventsTable: true,
      writeFails: false,
      traceEvalsEnabled: false,
    },
    {
      mode: "only trace evals processing active",
      shouldWriteToEventsTable: true,
      writeFails: false,
      topicsEnabled: false,
    },
    {
      mode: "accepted write",
      shouldWriteToEventsTable: true,
      writeFails: false,
    },
  ])(
    "fetches and records transcript selections only for eligible batches ($mode)",
    async ({
      shouldWriteToEventsTable,
      writeFails,
      failedSpanId,
      invalidSpanId,
      ingestionEnabled = true,
      topicsEnabled = true,
      traceEvalsEnabled = true,
      observationRulesEnabled = true,
    }) => {
      const original = { ...env };
      env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "DEV";
      vi.mocked(isTopicsProcessingActive).mockResolvedValue(topicsEnabled);
      vi.mocked(getTopicsProcessingSampling).mockResolvedValue(
        topicsEnabled ? 1 : 0,
      );
      vi.mocked(isTraceEvalsProcessingActive).mockResolvedValue(
        traceEvalsEnabled,
      );
      vi.mocked(getTraceEvalsProcessingSampling).mockResolvedValue(
        traceEvalsEnabled ? 1 : 0,
      );
      env.LANGFUSE_EVENTS_DISPATCH_ENABLED = ingestionEnabled
        ? "true"
        : "false";
      const includeTraceTranscriptRules =
        shouldWriteToEventsTable &&
        ingestionEnabled &&
        (topicsEnabled || traceEvalsEnabled);
      env.LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED = "false";
      const projectId = "recording-test";
      const observationRule = createTestEvalConfig({ projectId });
      const inputs = ["match", "other", "internal"].map((spanId) => ({
        projectId,
        traceId: "trace",
        spanId,
        startTimeISO: "2026-10-29T10:00:00.000Z",
      }));
      const createEventRecord = vi.fn(async (input: { spanId: string }) => ({
        ...createEvent({
          project_id: projectId,
          trace_id: "trace",
          span_id: input.spanId,
          name: input.spanId,
          environment:
            input.spanId === "internal"
              ? "langfuse-llm-as-a-judge"
              : "production",
        }),
        // OTel attributes can contain numbers; the eval schema requires a string.
        version: input.spanId === invalidSpanId ? 123 : "test-version",
      }));
      const persistedMatch = { input: "matched payload" };
      const persistedOther = { input: "other payload 🔥" };
      const writeEventRecord = vi.fn(async (record: { span_id: string }) => {
        if (writeFails || record.span_id === failedSpanId)
          throw new Error("write unavailable");
        return record.span_id === "match" ? persistedMatch : persistedOther;
      });
      try {
        vi.mocked(fetchEvalRules).mockResolvedValue({
          observationRules: observationRulesEnabled ? [observationRule] : [],
          traceTranscriptRules: [
            {
              id: "trace-rule",
              ruleId: "trace-rule",
              projectId,
              targetObject: TopicsTargetObject,
              status: "ACTIVE",
              sampling: new Prisma.Decimal(1),
              filter: [
                {
                  column: "name",
                  type: "string",
                  operator: "=",
                  value: "match",
                },
              ],
              assignments: [
                {
                  id: "assignment",
                  evaluatorId: "evaluator",
                  variableMapping: null,
                  evaluator: {
                    id: "evaluator",
                    projectId,
                    type: "LLM_AS_JUDGE",
                  },
                },
              ],
            },
          ],
        });
        vi.mocked(createObservationEvalSchedulerDeps).mockReturnValue(
          createMockSchedulerDeps(),
        );
        vi.mocked(scheduleObservationEvals).mockRejectedValue(
          new Error("span scheduling unavailable"),
        );
        vi.mocked(recordTraceActivity).mockRejectedValue(
          new Error("Redis unavailable"),
        );
        await expect(
          processOtelEvents({
            evalWrites: productionEvalWrites,
            processor: {
              processToEvent: () => inputs,
            } as unknown as OtelIngestionProcessor,
            ingestionService: {
              createEventRecord,
              writeEventRecord,
            } as unknown as IngestionService,
            resourceSpans: [],
            projectId,
            fileKey: "test.json",
            shouldWriteToEventsTable,
          }),
        ).resolves.toBeUndefined();
        const recordedSpans = [
          failedSpanId === "match" || invalidSpanId === "match"
            ? []
            : [
                {
                  traceId: "trace",
                  spanStartTimeISO: inputs[0].startTimeISO,
                  // A judge rule is recorded only for a project on the trace evals list.
                  ruleIds: traceEvalsEnabled ? ["trace-rule"] : [],
                  serializedEventBytes: Buffer.byteLength(
                    JSON.stringify(persistedMatch),
                  ),
                },
              ],
          failedSpanId === "other" || invalidSpanId === "other"
            ? []
            : [
                {
                  traceId: "trace",
                  spanStartTimeISO: inputs[1].startTimeISO,
                  ruleIds: [],
                  serializedEventBytes: Buffer.byteLength(
                    JSON.stringify(persistedOther),
                  ),
                },
              ],
        ].flat();
        if (includeTraceTranscriptRules && !writeFails) {
          expect(recordTraceActivity).toHaveBeenCalledExactlyOnceWith(
            projectId,
            recordedSpans,
          );
        } else {
          expect(recordTraceActivity).not.toHaveBeenCalled();
        }
        expect(
          vi
            .mocked(scheduleObservationEvals)
            .mock.calls.filter(([args]) => args.configs.length > 0)
            .map(([args]) => args.configs),
        ).toEqual(
          observationRulesEnabled
            ? inputs
                .filter(
                  ({ spanId }) =>
                    spanId !== "internal" && spanId !== invalidSpanId,
                )
                .map(() => [observationRule])
            : [],
        );
        if (!observationRulesEnabled && !includeTraceTranscriptRules) {
          expect(createObservationEvalSchedulerDeps).not.toHaveBeenCalled();
        }
        expect(writeEventRecord).toHaveBeenCalledTimes(
          shouldWriteToEventsTable ? 3 : 0,
        );
        expect(fetchEvalRules).toHaveBeenCalledExactlyOnceWith(projectId, {
          includeTraceTranscriptRules,
        });
      } finally {
        Object.assign(env, original);
        vi.mocked(isTopicsProcessingActive).mockResolvedValue(false);
        vi.mocked(getTopicsProcessingSampling).mockResolvedValue(0);
        vi.mocked(isTraceEvalsProcessingActive).mockResolvedValue(false);
        vi.mocked(getTraceEvalsProcessingSampling).mockResolvedValue(0);
        vi.clearAllMocks();
      }
    },
  );

  it.each([
    { mode: "sampled", rate: 0.1, ingestionEnabled: true, cloud: true },
    { mode: "rate zero", rate: 0, ingestionEnabled: true, cloud: true },
    { mode: "intake off", rate: 0.1, ingestionEnabled: false, cloud: true },
    { mode: "self-hosted", rate: 0.1, ingestionEnabled: true, cloud: false },
  ])(
    "records bounds for the stable Topics sample without transcript rules ($mode)",
    async ({ rate, ingestionEnabled, cloud }) => {
      const original = { ...env };
      const projectId = "sampled-recording-test";
      const normalize = vi.spyOn(observationForEvalSchema, "parse");
      // Deterministic sampler fixtures: 0.0593 is selected at 10%; 0.7116 is not.
      const selected = "00000000000000000000000000000001";
      const excluded = "00000000000000000000000000000002";
      const inputs = [selected, excluded, selected, selected].map(
        (traceId, index) => ({
          projectId,
          traceId,
          spanId: `span-${index}`,
          startTimeISO: "2026-10-29T10:00:00.000Z",
          environment: index === 3 ? "langfuse-llm-as-a-judge" : "production",
        }),
      );
      const persistedRecord = { input: "post-overflow 🔥" };
      let recordedActivity: unknown;
      try {
        env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = cloud ? "DEV" : undefined;
        env.LANGFUSE_EVENTS_DISPATCH_ENABLED = ingestionEnabled
          ? "true"
          : "false";
        vi.mocked(getTopicsProcessingSampling).mockResolvedValue(rate);
        env.LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED = "false";
        vi.mocked(fetchEvalRules).mockResolvedValue({
          observationRules: [],
          traceTranscriptRules: [],
        });
        vi.mocked(createObservationEvalSchedulerDeps).mockReturnValue(
          createMockSchedulerDeps(),
        );
        vi.mocked(recordTraceActivity).mockImplementation(
          async (_, activity) => {
            recordedActivity = structuredClone(activity);
          },
        );

        await processOtelEvents({
          evalWrites: productionEvalWrites,
          processor: {
            processToEvent: () => inputs,
          } as unknown as OtelIngestionProcessor,
          ingestionService: {
            createEventRecord: async (input: (typeof inputs)[number]) =>
              createEvent({
                project_id: projectId,
                trace_id: input.traceId,
                span_id: input.spanId,
                environment: input.environment,
              }),
            writeEventRecord: vi.fn().mockResolvedValue(persistedRecord),
          } as unknown as IngestionService,
          resourceSpans: [],
          projectId,
          fileKey: "sampled.json",
          shouldWriteToEventsTable: true,
        });

        expect(normalize).not.toHaveBeenCalled();
        if (rate > 0 && ingestionEnabled) {
          expect(recordTraceActivity).toHaveBeenCalledExactlyOnceWith(
            projectId,
            expect.any(Array),
          );
          expect(recordedActivity).toEqual(
            [inputs[0], inputs[2]].map((input) => ({
              traceId: selected,
              spanStartTimeISO: input.startTimeISO,
              ruleIds: [],
              serializedEventBytes: Buffer.byteLength(
                JSON.stringify(persistedRecord),
              ),
            })),
          );
        } else {
          expect(recordTraceActivity).not.toHaveBeenCalled();
        }
      } finally {
        normalize.mockRestore();
        Object.assign(env, original);
        vi.mocked(getTopicsProcessingSampling).mockResolvedValue(0);
        vi.clearAllMocks();
      }
    },
  );
});

describe("Rust writer project selection", () => {
  it("never shadows a project that Rust writes", () => {
    const original = {
      LANGFUSE_OTEL_DIRECT_IMPLEMENTATION:
        env.LANGFUSE_OTEL_DIRECT_IMPLEMENTATION,
      LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS:
        env.LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS,
      LANGFUSE_OTEL_NATIVE_SHADOW_SAMPLE_RATE:
        env.LANGFUSE_OTEL_NATIVE_SHADOW_SAMPLE_RATE,
    };
    Object.assign(env, {
      LANGFUSE_OTEL_DIRECT_IMPLEMENTATION: "ts",
      LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS: ["demo"],
      LANGFUSE_OTEL_NATIVE_SHADOW_SAMPLE_RATE: 1,
    });
    try {
      expect(admitOtelShadowBatch("demo", "batch.json")).toBe(false);
      expect(admitOtelShadowBatch("other", "batch.json")).toBe(true);
    } finally {
      Object.assign(env, original);
    }
  });
});

describe("early media extraction rollout", () => {
  const createJob = (projectId: string) =>
    ({
      data: {
        id: "early-media-rollout",
        timestamp: new Date(),
        name: QueueJobs.OtelIngestionJob,
        payload: {
          data: { fileKey: "early-media-rollout.json" },
          authCheck: {
            validKey: true,
            scope: {
              projectId,
              orgId: "org",
            },
          },
          ingestionVersion: "4",
        },
      },
    }) as Job<TQueueJobTypes[QueueName.OtelIngestionQueue]>;

  it("releases an unchanged media-free native document before JSON.parse", async () => {
    const original = {
      LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED:
        env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED,
      LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS:
        env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS,
    };
    env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED = "true";
    env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS = ["*"];
    const json = '[{"resource":{"attributes":[]},"scopeSpans":[]}]';
    const bytes = Buffer.from(json);
    vi.mocked(getS3EventStorageClient).mockReturnValue({
      downloadBytes: vi.fn().mockResolvedValue(bytes),
    } as unknown as ReturnType<typeof getS3EventStorageClient>);
    const native =
      await vi.importActual<typeof import("@langfuse/native")>(
        "@langfuse/native",
      );
    const validated = await native.validateOtelJson(bytes);
    const nativeBatch = await validated.extract(false);
    const parse = JSON.parse;
    let checkedBeforeParse = false;
    const stop = new Error("stop after parsing");
    try {
      vi.spyOn(otelPreparation, "prepareOtelBatch").mockImplementation(
        async () => {
          expect(nativeBatch.mediaCount()).toBe(0);
          vi.spyOn(nativeBatch, "takeJsonBuffer").mockImplementation(() => {
            throw new Error("must not transfer a second document to Node");
          });
          vi.spyOn(JSON, "parse").mockImplementation((text, reviver) => {
            if (text === json) {
              expect(() => nativeBatch.mediaCount()).toThrow(/disposed/);
              checkedBeforeParse = true;
            }
            return parse(text, reviver);
          });
          return { batch: nativeBatch, sourceUnchanged: true };
        },
      );
      vi.spyOn(
        OtelIngestionProcessor.prototype,
        "processToIngestionEvents",
      ).mockRejectedValue(stop);
      await expect(
        otelIngestionQueueProcessorBuilder(false)(
          createJob("project"),
          undefined,
        ),
      ).rejects.toBe(stop);
      expect(checkedBeforeParse).toBe(true);
    } finally {
      Object.assign(env, original);
      vi.restoreAllMocks();
      vi.clearAllMocks();
    }
  });

  it.each([
    ["reference", "disabled with wildcard", false, ["*"]],
    ["reference", "enabled with no projects", true, []],
    [
      "reference",
      "enabled with a non-matching project",
      true,
      ["other-project"],
    ],
    ["early", "enabled with a matching project", true, ["project-match"]],
    ["early", "enabled for all projects", true, ["*"]],
  ] as const)(
    "selects the %s path when %s",
    async (expectedPath, label, enabled, projectIds) => {
      const original = {
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED:
          env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED,
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS:
          env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS,
      };
      const download = vi
        .fn()
        .mockRejectedValue(new Error("stop after reference download"));
      const downloadBytes = vi
        .fn()
        .mockRejectedValue(new Error("stop after early download"));

      env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED = enabled
        ? "true"
        : "false";
      env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS = [...projectIds];
      vi.mocked(getS3EventStorageClient).mockReturnValue({
        download,
        downloadBytes,
      } as unknown as ReturnType<typeof getS3EventStorageClient>);

      try {
        const processor = otelIngestionQueueProcessorBuilder(false);
        await expect(
          processor(createJob("project-match"), undefined),
        ).rejects.toThrow(`stop after ${expectedPath} download`);

        if (expectedPath === "early") {
          expect(downloadBytes).toHaveBeenCalledExactlyOnceWith(
            "early-media-rollout.json",
          );
          expect(download).not.toHaveBeenCalled();
        } else {
          expect(download).toHaveBeenCalledExactlyOnceWith(
            "early-media-rollout.json",
          );
          expect(downloadBytes).not.toHaveBeenCalled();
        }
      } finally {
        Object.assign(env, original);
        vi.mocked(getS3EventStorageClient).mockReset();
        vi.mocked(markProjectIngestFailure).mockClear();
      }
    },
  );
});

describe("v4 cutoff legacy writes", () => {
  it.each([
    {
      label: "skips the legacy tables for a project the cutoff applies to",
      exempt: [],
      legacyWrites: 0,
    },
    {
      label: "keeps the legacy tables for an exempt project",
      exempt: ["project"],
      legacyWrites: 1,
    },
  ])("$label", async ({ exempt, legacyWrites }) => {
    const original = {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
      LANGFUSE_MIGRATION_V4_WRITE_MODE: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
      LANGFUSE_V4_CUTOFF_OTEL_EVENTS_ONLY:
        env.LANGFUSE_V4_CUTOFF_OTEL_EVENTS_ONLY,
      LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS:
        env.LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS,
      LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED:
        env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED,
    };
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
    env.LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
    env.LANGFUSE_V4_CUTOFF_OTEL_EVENTS_ONLY = "true";
    env.LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS = exempt;
    env.LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED = "false";

    try {
      vi.mocked(getS3EventStorageClient).mockReturnValue({
        download: vi.fn().mockResolvedValue("[]"),
      } as unknown as ReturnType<typeof getS3EventStorageClient>);
      vi.spyOn(ClickhouseWriter, "getInstance").mockReturnValue(
        {} as ClickhouseWriter,
      );
      vi.spyOn(
        OtelIngestionProcessor.prototype,
        "processToIngestionEvents",
      ).mockResolvedValue([
        {
          id: "event-1",
          type: "span-create",
          timestamp: new Date().toISOString(),
          body: {
            id: "span-1",
            traceId: "trace-1",
            startTime: new Date().toISOString(),
          },
        },
      ]);
      vi.spyOn(
        OtelIngestionProcessor.prototype,
        "processToEvent",
      ).mockReturnValue([]);
      const mergeAndWrite = vi
        .spyOn(IngestionService.prototype, "mergeAndWrite")
        .mockResolvedValue(undefined);

      await otelIngestionQueueProcessorBuilder(false)(
        {
          data: {
            id: "v4-cutoff",
            timestamp: new Date(),
            name: QueueJobs.OtelIngestionJob,
            payload: {
              data: { fileKey: "v4-cutoff.json" },
              authCheck: {
                validKey: true,
                scope: {
                  projectId: "project",
                  orgId: "org",
                  accessLevel: "project",
                },
              },
              ingestionVersion: "4",
            },
          },
        } as Job<TQueueJobTypes[QueueName.OtelIngestionQueue]>,
        undefined,
      );

      expect(mergeAndWrite).toHaveBeenCalledTimes(legacyWrites);
    } finally {
      Object.assign(env, original);
      vi.restoreAllMocks();
      vi.clearAllMocks();
    }
  });
});

describe("isOrgPastOtelDirectWriteCutoff", () => {
  const cutoff = "2026-08-06";
  const inScope = {
    orgCreatedAt: new Date("2026-08-07T09:00:00.000Z"),
    cutoff,
  };

  it("includes organizations created after the cutoff", () => {
    expect(isOrgPastOtelDirectWriteCutoff(inScope)).toBe(true);
  });

  it("includes organizations created exactly at midnight UTC on the cutoff date", () => {
    expect(
      isOrgPastOtelDirectWriteCutoff({
        ...inScope,
        orgCreatedAt: new Date("2026-08-06T00:00:00.000Z"),
      }),
    ).toBe(true);
  });

  it("excludes organizations created just before the cutoff date", () => {
    expect(
      isOrgPastOtelDirectWriteCutoff({
        ...inScope,
        orgCreatedAt: new Date("2026-08-05T23:59:59.999Z"),
      }),
    ).toBe(false);
  });

  it("is disabled when the cutoff is unset", () => {
    expect(
      isOrgPastOtelDirectWriteCutoff({ ...inScope, cutoff: undefined }),
    ).toBe(false);
  });

  // An unresolvable organization must not read as "created at epoch" (in scope
  // for no cutoff) nor as "created now" (in scope for every cutoff).
  it.each([
    { orgCreatedAt: null, label: "null" },
    { orgCreatedAt: undefined, label: "undefined" },
    { orgCreatedAt: new Date("nonsense"), label: "an invalid Date" },
  ])(
    "keeps the pre-cutoff behaviour when the org date is $label",
    ({ orgCreatedAt }) => {
      expect(isOrgPastOtelDirectWriteCutoff({ ...inScope, orgCreatedAt })).toBe(
        false,
      );
    },
  );
});

describe("isLangfuseSdkTraffic", () => {
  it.each([
    { params: { sdkName: "python" }, expected: true, label: "sdk-name header" },
    {
      params: { sdkName: "javascript" },
      expected: true,
      label: "javascript sdk-name header",
    },
    {
      params: { scopeName: "langfuse-sdk" },
      expected: true,
      label: "langfuse instrumentation scope",
    },
    {
      params: { scopeName: "LangFuse-SDK" },
      expected: true,
      label: "scope match is case-insensitive",
    },
    // The header is normalized to this sentinel when absent, so it must not
    // read as a Langfuse SDK — that would exclude all plain OTel traffic.
    {
      params: { sdkName: "unknown" },
      expected: false,
      label: "unknown sdk-name sentinel",
    },
    {
      params: { sdkName: "unknown", scopeName: "openlit" },
      expected: false,
      label: "third-party scope with no sdk-name",
    },
    { params: {}, expected: false, label: "no signal at all" },
    {
      params: { scopeName: null },
      expected: false,
      label: "null scope name",
    },
  ])("$label → $expected", ({ params, expected }) => {
    expect(isLangfuseSdkTraffic(params)).toBe(expected);
  });
});

describe("batchContainsLangfuseScope", () => {
  const scoped = (...names: string[]) => ({
    scopeSpans: names.map((name) => ({ scope: { name }, spans: [] })),
  });

  it("finds a Langfuse scope that is not the batch's first scope", () => {
    expect(
      batchContainsLangfuseScope([scoped("openlit", "langfuse-sdk")]),
    ).toBe(true);
  });

  it("finds a Langfuse scope on a later resource", () => {
    expect(
      batchContainsLangfuseScope([scoped("openlit"), scoped("langfuse-sdk")]),
    ).toBe(true);
  });

  it("keeps scanning past a malformed resource to a later Langfuse scope", () => {
    expect(
      batchContainsLangfuseScope([
        { scopeSpans: {} } as never,
        scoped("langfuse-sdk"),
      ]),
    ).toBe(true);
  });

  it("rejects batches with only third-party scopes", () => {
    expect(
      batchContainsLangfuseScope([scoped("openlit", "openinference")]),
    ).toBe(false);
  });

  it.each([
    { input: [], label: "an empty batch" },
    { input: [{}], label: "a resource without scopeSpans" },
    {
      // Malformed OTLP reaches this code path; scanning must not throw.
      input: [{ scopeSpans: {} } as never],
      label: "a non-array scopeSpans shape",
    },
    // The payload is JSON.parse output with no shape guarantee at all — a
    // non-array top level must read as scope-less, not crash the job.
    { input: {} as never, label: "a non-array payload" },
    { input: "nonsense" as never, label: "a string payload" },
  ])("rejects $label", ({ input }) => {
    expect(batchContainsLangfuseScope(input)).toBe(false);
  });
});

describe("resolveOtelWritePath", () => {
  const none = {
    headerBasedDirectWrite: false,
    envForcesDirect: false,
    scopeBasedDirectWrite: false,
    v4CutoffForcesDirect: false,
    orgCutoffForcesDirect: false,
    langfuseSdkTraffic: false,
  };

  it("falls back to the dual write when no signal qualifies", () => {
    expect(resolveOtelWritePath(none)).toEqual({
      useDirectEventWrite: false,
      writePath: "dual",
    });
  });

  it.each([
    { signal: "headerBasedDirectWrite", writePath: "direct_header" },
    { signal: "envForcesDirect", writePath: "direct_env" },
    { signal: "scopeBasedDirectWrite", writePath: "direct_scope" },
    { signal: "v4CutoffForcesDirect", writePath: "direct_v4_cutoff" },
    { signal: "orgCutoffForcesDirect", writePath: "direct_org_cutoff" },
  ] as const)("$signal alone routes to $writePath", ({ signal, writePath }) => {
    expect(resolveOtelWritePath({ ...none, [signal]: true })).toEqual({
      useDirectEventWrite: true,
      writePath,
    });
  });

  // The org cutoff must not absorb batches another signal already routed
  // directly, otherwise the metric overstates what the rollout moved.
  it.each([
    { signal: "headerBasedDirectWrite", writePath: "direct_header" },
    { signal: "envForcesDirect", writePath: "direct_env" },
    { signal: "scopeBasedDirectWrite", writePath: "direct_scope" },
  ] as const)(
    "attributes to $writePath rather than the org cutoff when both apply",
    ({ signal, writePath }) => {
      expect(
        resolveOtelWritePath({
          ...none,
          [signal]: true,
          orgCutoffForcesDirect: true,
        }),
      ).toEqual({ useDirectEventWrite: true, writePath });
    },
  );

  // An older Langfuse SDK keeps the dual write: its trace-level attributes
  // surface on the synthetic root observation that only the dual path
  // materializes, so flipping it would change data those users already read.
  it("leaves Langfuse SDK traffic on the dual write despite the org cutoff", () => {
    expect(
      resolveOtelWritePath({
        ...none,
        orgCutoffForcesDirect: true,
        langfuseSdkTraffic: true,
      }),
    ).toEqual({ useDirectEventWrite: false, writePath: "dual" });
  });

  // The v3 shutdown switch moves every non-exempt project, old SDKs included.
  it("routes Langfuse SDK traffic directly under the v4 cutoff", () => {
    expect(
      resolveOtelWritePath({
        ...none,
        v4CutoffForcesDirect: true,
        orgCutoffForcesDirect: true,
        langfuseSdkTraffic: true,
      }),
    ).toEqual({ useDirectEventWrite: true, writePath: "direct_v4_cutoff" });
  });

  it("applies the org cutoff to plain OTel traffic", () => {
    expect(
      resolveOtelWritePath({
        ...none,
        orgCutoffForcesDirect: true,
        langfuseSdkTraffic: false,
      }),
    ).toEqual({ useDirectEventWrite: true, writePath: "direct_org_cutoff" });
  });

  // The exclusion is scoped to the cutoff rule — it must not hold back a batch
  // that a header, the env override, or a recognized scope already qualified.
  it.each([
    { signal: "headerBasedDirectWrite", writePath: "direct_header" },
    { signal: "envForcesDirect", writePath: "direct_env" },
    { signal: "scopeBasedDirectWrite", writePath: "direct_scope" },
  ] as const)(
    "still routes $writePath for Langfuse SDK traffic",
    ({ signal, writePath }) => {
      expect(
        resolveOtelWritePath({
          ...none,
          [signal]: true,
          orgCutoffForcesDirect: true,
          langfuseSdkTraffic: true,
        }),
      ).toEqual({ useDirectEventWrite: true, writePath });
    },
  );
});

describe("shouldProcessLegacyOtelMedia", () => {
  it("processes media whenever legacy tables are written", () => {
    expect(
      shouldProcessLegacyOtelMedia({
        mediaUploadEnabled: true,
        writesToLegacyTables: true,
      }),
    ).toBe(true);
  });

  it.each([
    { mediaUploadEnabled: false, writesToLegacyTables: true },
    { mediaUploadEnabled: true, writesToLegacyTables: false },
  ])("skips media when legacy processing is disabled", (params) => {
    expect(shouldProcessLegacyOtelMedia(params)).toBe(false);
  });
});

describe("checkHeaderBasedDirectWrite", () => {
  it.each<{
    input: Parameters<typeof checkHeaderBasedDirectWrite>[0];
    expected: boolean;
    label: string;
  }>([
    // Python SDK version checks
    {
      input: { sdkName: "python", sdkVersion: "4.0.0" },
      expected: true,
      label: "python 4.0.0 (exact minimum)",
    },
    {
      input: { sdkName: "python", sdkVersion: "4.2.1" },
      expected: true,
      label: "python 4.2.1 (above minimum)",
    },
    {
      input: { sdkName: "python", sdkVersion: "3.9.0" },
      expected: false,
      label: "python 3.9.0 (below minimum)",
    },

    // JS SDK version checks
    {
      input: { sdkName: "javascript", sdkVersion: "5.0.0" },
      expected: true,
      label: "javascript 5.0.0 (exact minimum)",
    },
    {
      input: { sdkName: "javascript", sdkVersion: "5.1.3" },
      expected: true,
      label: "javascript 5.1.3 (above minimum)",
    },
    {
      input: { sdkName: "javascript", sdkVersion: "4.6.0" },
      expected: false,
      label: "javascript 4.6.0 (below minimum)",
    },

    // Pre-release versions (stripped before comparison)
    {
      input: { sdkName: "python", sdkVersion: "4.0.0-rc.1" },
      expected: true,
      label: "python 4.0.0-rc.1 (pre-release at minimum)",
    },
    {
      input: { sdkName: "javascript", sdkVersion: "5.0.0-beta.1" },
      expected: true,
      label: "javascript 5.0.0-beta.1 (pre-release at minimum)",
    },
    {
      input: { sdkName: "python", sdkVersion: "4.1.0-rc.1" },
      expected: true,
      label: "python 4.1.0-rc.1 (pre-release above minimum)",
    },
    {
      input: { sdkName: "python", sdkVersion: "4.0.0b1" },
      expected: true,
      label: "python 4.0.0b1 (pep440 beta shorthand at minimum)",
    },
    {
      input: { sdkName: "python", sdkVersion: "3.9.0-rc.1" },
      expected: false,
      label: "python 3.9.0-rc.1 (pre-release below minimum)",
    },

    // Unknown / missing SDK name
    {
      input: { sdkName: "ruby", sdkVersion: "1.0.0" },
      expected: false,
      label: "unknown SDK name",
    },
    {
      input: { sdkName: "python" },
      expected: false,
      label: "sdkName without sdkVersion",
    },
    {
      input: { sdkVersion: "4.0.0" },
      expected: false,
      label: "sdkVersion without sdkName",
    },

    // Malformed versions
    {
      input: { sdkName: "python", sdkVersion: "not-a-version" },
      expected: false,
      label: "non-semver sdkVersion",
    },
    {
      input: { sdkName: "python", sdkVersion: "" },
      expected: false,
      label: "empty sdkVersion",
    },

    // ingestionVersion
    {
      input: { ingestionVersion: "4" },
      expected: true,
      label: "ingestionVersion '4'",
    },
    {
      input: {
        ingestionVersion: "4",
        sdkName: undefined,
        sdkVersion: undefined,
      },
      expected: true,
      label: "ingestionVersion '4' without SDK headers",
    },
    {
      input: { ingestionVersion: "3" },
      expected: false,
      label: "ingestionVersion '3' (below)",
    },
    {
      input: { ingestionVersion: "1" },
      expected: false,
      label: "ingestionVersion '1' (below)",
    },
    {
      input: { sdkName: "python", sdkVersion: "3.0.0", ingestionVersion: "4" },
      expected: true,
      label: "ingestionVersion '4' overrides old SDK version",
    },

    // No headers
    { input: {}, expected: false, label: "empty input" },
    {
      input: {
        sdkName: undefined,
        sdkVersion: undefined,
        ingestionVersion: undefined,
      },
      expected: false,
      label: "all undefined",
    },
  ])("$label → $expected", ({ input, expected }) => {
    expect(checkHeaderBasedDirectWrite(input)).toBe(expected);
  });
});

describe("checkSdkVersionRequirements (legacy fallback)", () => {
  it.each<{
    sdkInfo: SdkInfo;
    isExperiment: boolean;
    expected: boolean;
    label: string;
  }>([
    {
      sdkInfo: {
        scopeName: "openlit",
        scopeVersion: "3.9.0",
        telemetrySdkLanguage: "python",
      },
      isExperiment: true,
      expected: false,
      label: "non-Langfuse scope name",
    },
    {
      sdkInfo: {
        scopeName: "langfuse-sdk",
        scopeVersion: "3.9.0",
        telemetrySdkLanguage: "python",
      },
      isExperiment: false,
      expected: false,
      label: "experiment batch false",
    },
    {
      sdkInfo: {
        scopeName: "langfuse-sdk",
        scopeVersion: "3.9.0",
        telemetrySdkLanguage: "python",
      },
      isExperiment: true,
      expected: true,
      label: "python 3.9.0 (exact minimum)",
    },
    {
      sdkInfo: {
        scopeName: "langfuse-sdk",
        scopeVersion: "4.4.0",
        telemetrySdkLanguage: "js",
      },
      isExperiment: true,
      expected: true,
      label: "js 4.4.0 (exact minimum)",
    },
  ])("$label → $expected", ({ sdkInfo, isExperiment, expected }) => {
    expect(checkSdkVersionRequirements(sdkInfo, isExperiment)).toBe(expected);
  });
});

describe("getSdkInfoFromResourceSpans (legacy fallback)", () => {
  it.each<{
    input: Parameters<typeof getSdkInfoFromResourceSpans>[0];
    expected: ReturnType<typeof getSdkInfoFromResourceSpans>;
    label: string;
  }>([
    {
      input: {
        resource: {
          attributes: [
            { key: "telemetry.sdk.language", value: { stringValue: "python" } },
          ],
        },
        scopeSpans: [
          { scope: { name: "langfuse-sdk", version: "3.14.1" }, spans: [] },
        ],
      },
      expected: {
        scopeName: "langfuse-sdk",
        scopeVersion: "3.14.1",
        telemetrySdkLanguage: "python",
      },
      label: "well-formed input",
    },
    {
      input: {},
      expected: {
        scopeName: null,
        scopeVersion: null,
        telemetrySdkLanguage: null,
      },
      label: "empty input",
    },
  ])("$label", ({ input, expected }) => {
    expect(getSdkInfoFromResourceSpans(input)).toEqual(expected);
  });
});

// Last in the file: each case loads the environment module afresh.
describe("Rust writer project list at startup", () => {
  const selection = {
    LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED: "true",
    LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS: "demo",
    LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS: "demo",
  };
  const start = async (settings: Record<string, string>) => {
    vi.resetModules();
    for (const [name, value] of Object.entries(settings))
      vi.stubEnv(name, value);
    try {
      await import("../../env");
    } finally {
      vi.unstubAllEnvs();
    }
  };

  it.each([
    {
      reason: "early media extraction is off",
      settings: { LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED: "false" },
      message: "requires early media extraction",
    },
    {
      reason: "the list holds *",
      settings: {
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS: "*",
        LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS: "*",
      },
      message: "takes project IDs",
    },
    {
      reason: "a listed project is not selected for early media",
      settings: {
        LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS: "demo,missing",
      },
      message: "missing",
    },
  ])("refuses to start when $reason", async ({ settings, message }) => {
    await expect(start(selection)).resolves.toBeUndefined();
    await expect(start({ ...selection, ...settings })).rejects.toThrow(message);
  });
});
