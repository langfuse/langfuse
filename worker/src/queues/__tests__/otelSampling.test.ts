import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Job } from "bullmq";
import {
  getS3EventStorageClient,
  OtelIngestionProcessor,
  processEventBatch,
  QueueJobs,
  type QueueName,
  type TQueueJobTypes,
} from "@langfuse/shared/src/server";
import type { env as SharedEnv } from "@langfuse/shared/src/env";
import { env } from "../../env";
import { processRustOtelEvents } from "../../features/otel-ingestion/processRustOtelEvents";
import { ClickhouseWriter } from "../../services/ClickhouseWriter";
import { IngestionService } from "../../services/IngestionService";
import { otelIngestionQueueProcessorBuilder } from "../otelIngestionQueue";

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  // Queue construction requires Redis; its service methods are mocked below.
  redis: {},
  getS3EventStorageClient: vi.fn(),
  processEventBatch: vi.fn(),
}));
vi.mock("../../features/evaluation/fetchEvalRules", () => ({
  fetchEvalRules: vi.fn().mockResolvedValue({
    observationRules: [],
    traceTranscriptRules: [],
    sessionTranscriptRules: [],
  }),
}));
vi.mock("../../features/otel-ingestion/processRustOtelEvents", () => ({
  processRustOtelEvents: vi.fn(),
}));

// The copy that shared code reads; an ESM import resolves to another one.
const sharedEnv = createRequire(import.meta.url)("@langfuse/shared/src/env")
  .env as typeof SharedEnv;

const PROJECT_ID = "sampled-project";
// At a rate of 0.5, the hash of the first ID is in the sample and that of the
// second is not.
const KEPT_TRACE_ID = "00000000000000000000000000000003";
const DROPPED_TRACE_ID = "00000000000000000000000000000001";

const spans = [KEPT_TRACE_ID, DROPPED_TRACE_ID].flatMap((traceId, i) =>
  ["1", "2"].map((n) => ({
    traceId,
    spanId: `000000000000000${i * 2 + Number(n)}`,
    ...(n === "2" ? { parentSpanId: `000000000000000${i * 2 + 1}` } : {}),
    name: `span-${n}`,
    kind: 1,
    startTimeUnixNano: "1767052800000000000",
    endTimeUnixNano: "1767052801000000000",
    attributes: [],
  })),
);
const file = JSON.stringify([
  { resource: { attributes: [] }, scopeSpans: [{ spans }] },
]);

const job = {
  data: {
    id: "sampling",
    timestamp: new Date(),
    name: QueueJobs.OtelIngestionJob,
    payload: {
      data: { fileKey: "sampling.json" },
      authCheck: {
        validKey: true,
        scope: { projectId: PROJECT_ID, orgId: "org" },
      },
      ingestionVersion: "4",
    },
  },
} as Job<TQueueJobTypes[QueueName.OtelIngestionQueue]>;

describe("OTel ingestion with a sampled project", () => {
  const original = { ...env };

  afterEach(() => {
    Object.assign(env, original);
    sharedEnv.LANGFUSE_INGESTION_PROCESSING_SAMPLED_PROJECTS.clear();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  const allTraceIds = spans.map((span) => span.traceId);
  const keptTraceIds = [KEPT_TRACE_ID, KEPT_TRACE_ID];

  it.each([
    { rate: undefined, writeMode: "dual", direct: "ts", expected: allTraceIds },
    { rate: 0, writeMode: "dual", direct: "ts", expected: [] },
    { rate: 0.5, writeMode: "dual", direct: "ts", expected: keptTraceIds },
    { rate: 0, writeMode: "events_only", direct: "ts", expected: [] },
    {
      rate: 0.5,
      writeMode: "events_only",
      direct: "ts",
      expected: keptTraceIds,
    },
    {
      rate: 0.5,
      writeMode: "events_only",
      direct: "rust",
      expected: keptTraceIds,
    },
  ])(
    "writes the sampled traces at rate $rate with $writeMode writes and $direct selected",
    async ({ rate, writeMode, direct, expected }) => {
      if (rate !== undefined) {
        sharedEnv.LANGFUSE_INGESTION_PROCESSING_SAMPLED_PROJECTS.set(
          PROJECT_ID,
          rate,
        );
      }
      Object.assign(env, {
        LANGFUSE_MIGRATION_V4_WRITE_MODE: writeMode,
        LANGFUSE_EVENTS_DISPATCH_ENABLED: "false",
        LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED: "false",
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_ENABLED: String(direct === "rust"),
        LANGFUSE_OTEL_EARLY_MEDIA_EXTRACTION_PROJECT_IDS: ["*"],
        LANGFUSE_OTEL_DIRECT_IMPLEMENTATION: direct,
      });
      vi.mocked(getS3EventStorageClient).mockReturnValue({
        download: vi.fn().mockResolvedValue(file),
        downloadBytes: vi.fn().mockResolvedValue(Buffer.from(file)),
      } as unknown as ReturnType<typeof getS3EventStorageClient>);
      vi.spyOn(
        OtelIngestionProcessor.prototype as unknown as {
          getSeenTracesSet: () => Promise<Set<string>>;
        },
        "getSeenTracesSet",
      ).mockResolvedValue(new Set());
      vi.spyOn(ClickhouseWriter, "getInstance").mockReturnValue(
        {} as ClickhouseWriter,
      );
      const mergeAndWrite = vi
        .spyOn(IngestionService.prototype, "mergeAndWrite")
        .mockResolvedValue(undefined);
      vi.spyOn(
        IngestionService.prototype,
        "createEventRecord",
      ).mockImplementation(
        async (event) => ({ trace_id: event.traceId }) as never,
      );
      const writeEventRecord = vi
        .spyOn(IngestionService.prototype, "writeEventRecord")
        .mockResolvedValue(undefined as never);

      await otelIngestionQueueProcessorBuilder(false)(job, undefined);

      expect(
        writeEventRecord.mock.calls.map(([record]) => record.trace_id),
      ).toEqual(expected);
      expect(processRustOtelEvents).not.toHaveBeenCalled();

      const legacyTraceIds = writeMode === "dual" ? expected : [];
      expect(
        mergeAndWrite.mock.calls.map(
          ([{ events }]) => (events[0].body as { traceId?: string }).traceId,
        ),
      ).toEqual(legacyTraceIds);
      expect(
        vi
          .mocked(processEventBatch)
          .mock.calls.flatMap(([traces]) => traces.map((t) => t.body.id)),
      ).toEqual([...new Set(legacyTraceIds)]);
    },
  );
});
