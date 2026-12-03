import { Readable } from "stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BatchExportFileFormat,
  BatchExportStatus,
  BatchExportTableName,
} from "@langfuse/shared";

const mocks = vi.hoisted(() => ({
  env: {
    LANGFUSE_S3_BATCH_EXPORT_ENABLED: "true",
    LANGFUSE_S3_BATCH_EXPORT_BUCKET: "export-bucket",
    LANGFUSE_S3_BATCH_EXPORT_PREFIX: "",
    BATCH_EXPORT_DOWNLOAD_LINK_EXPIRATION_HOURS: 24,
    BATCH_EXPORT_S3_PART_SIZE_MIB: 20,
    LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_PROJECT_IDS: [] as string[],
  },
  applyCommentFilters: vi.fn(),
  findBatchExport: vi.fn(),
  updateBatchExport: vi.fn().mockResolvedValue(undefined),
  getEventsStream: vi.fn(),
  getEventsExportFileStream: vi.fn(),
  getTraceStream: vi.fn(),
  csvTransform: vi.fn(),
  uploadFileBuffered: vi.fn(),
  getSignedUrl: vi.fn().mockResolvedValue("https://signed.example/export"),
}));

vi.mock("@langfuse/shared/src/db", () => {
  const prisma = {
    $executeRaw: vi.fn(),
    $transaction: (fn: (tx: unknown) => unknown) => fn(prisma),
    batchExport: {
      count: vi.fn().mockResolvedValue(0),
      findFirst: mocks.findBatchExport,
      update: mocks.updateBatchExport,
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    user: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  return { prisma };
});

vi.mock("@langfuse/shared/src/server", () => ({
  applyCommentFilters: mocks.applyCommentFilters,
  getCurrentSpan: vi.fn(() => undefined),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  sendBatchExportSuccessEmail: vi.fn(),
  storageKeys: () => undefined,
  StorageServiceFactory: {
    getInstance: () => ({
      uploadFileBuffered: mocks.uploadFileBuffered,
      getSignedUrl: mocks.getSignedUrl,
    }),
  },
  streamTransformations: { [BatchExportFileFormat.CSV]: mocks.csvTransform },
}));

vi.mock("../env", () => ({ env: mocks.env }));

vi.mock("../features/database-read-stream/event-stream", () => ({
  getEventsStream: mocks.getEventsStream,
  getEventsExportFileStream: mocks.getEventsExportFileStream,
}));

vi.mock("../features/database-read-stream/trace-stream", () => ({
  getTraceStream: mocks.getTraceStream,
}));

import { handleBatchExportJob } from "../features/batchExport/handleBatchExportJob";

const PROJECT_ID = "project-1";

const seedQueuedExport = (tableName: BatchExportTableName) =>
  mocks.findBatchExport.mockResolvedValue({
    createdAt: new Date(),
    status: BatchExportStatus.QUEUED,
    format: BatchExportFileFormat.CSV,
    name: "export",
    userId: "user-1",
    query: { tableName, filter: null, orderBy: null },
  });

const runExport = () =>
  handleBatchExportJob({ projectId: PROJECT_ID, batchExportId: "export-1" });

/** Resolves with what the uploader read, or rejects with a storage error wrapping the stream error. */
const collectUpload = () =>
  mocks.uploadFileBuffered.mockImplementation(
    ({ data }: { data: Readable }) =>
      new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        data.on("data", (chunk: Buffer) => chunks.push(chunk));
        data.on("end", () => resolve(Buffer.concat(chunks).toString()));
        data.on("error", (err) =>
          reject(
            new Error("Failed to upload file to S3 (buffered)", { cause: err }),
          ),
        );
      }),
  );

const uploadedContent = () =>
  mocks.uploadFileBuffered.mock.results[0]?.value as Promise<string>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.applyCommentFilters.mockResolvedValue({
    filterState: [],
    hasNoMatches: false,
  });
  mocks.env.LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_PROJECT_IDS = [];
});

describe("ClickHouse-formatted batch export selection", () => {
  const stop = new Error("stop after stream selection");

  beforeEach(() => {
    mocks.getEventsStream.mockRejectedValue(stop);
    mocks.getEventsExportFileStream.mockRejectedValue(stop);
    mocks.getTraceStream.mockRejectedValue(stop);
  });

  it.each([
    ["lists the project", [PROJECT_ID]],
    ['is "*"', ["*"]],
  ])(
    "uses the ClickHouse file stream for events when the flag %s",
    async (_, projectIds) => {
      mocks.env.LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_PROJECT_IDS =
        projectIds;
      seedQueuedExport(BatchExportTableName.Events);

      await expect(runExport()).rejects.toBe(stop);

      expect(mocks.getEventsExportFileStream).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: PROJECT_ID,
          fileFormat: BatchExportFileFormat.CSV,
        }),
      );
      expect(mocks.getEventsStream).not.toHaveBeenCalled();
    },
  );

  it("keeps the JS stream for events of an unlisted project", async () => {
    mocks.env.LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_PROJECT_IDS = [
      "other-project",
    ];
    seedQueuedExport(BatchExportTableName.Events);

    await expect(runExport()).rejects.toBe(stop);

    expect(mocks.getEventsStream).toHaveBeenCalled();
    expect(mocks.getEventsExportFileStream).not.toHaveBeenCalled();
  });

  it("keeps the JS stream for other tables of a listed project", async () => {
    mocks.env.LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_PROJECT_IDS = ["*"];
    seedQueuedExport(BatchExportTableName.Traces);

    await expect(runExport()).rejects.toBe(stop);

    expect(mocks.getTraceStream).toHaveBeenCalled();
    expect(mocks.getEventsExportFileStream).not.toHaveBeenCalled();
  });
});

describe("ClickHouse-formatted batch export upload", () => {
  beforeEach(() => {
    mocks.env.LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_PROJECT_IDS = [
      PROJECT_ID,
    ];
    seedQueuedExport(BatchExportTableName.Events);
  });

  it("uploads the ClickHouse bytes unchanged, without a JS format transform", async () => {
    const file = "id,name\nobs-1,first\nobs-2,second\n";
    mocks.getEventsExportFileStream.mockResolvedValue(
      Readable.from(
        [Buffer.from("id,name\nobs-1,"), Buffer.from("first\nobs-2,second\n")],
        {
          objectMode: false,
        },
      ),
    );
    collectUpload();

    await runExport();

    await expect(uploadedContent()).resolves.toBe(file);
    expect(mocks.csvTransform).not.toHaveBeenCalled();
    expect(mocks.updateBatchExport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: BatchExportStatus.COMPLETED }),
      }),
    );
  });

  it("surfaces the ClickHouse read error, not the storage error, when the stream fails", async () => {
    const readError = new Error(
      "Code: 241. DB::Exception: Memory limit exceeded",
    );
    const readStream = new Readable({ read() {} });
    readStream.push(Buffer.from("id,name\n"));
    setImmediate(() => readStream.destroy(readError));
    mocks.getEventsExportFileStream.mockResolvedValue(readStream);
    collectUpload();

    const thrown = await runExport().then(
      () => {
        throw new Error("expected handleBatchExportJob to reject");
      },
      (err) => err,
    );

    expect(thrown.message).toContain(readError.message);
    expect(thrown.message).not.toContain("S3");
    expect(thrown.cause).toBe(readError);
    expect(mocks.getSignedUrl).not.toHaveBeenCalled();
  });
});
