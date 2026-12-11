import { Readable, Transform } from "stream";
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
    BATCH_EXPORT_ROW_LIMIT: 500_000,
    LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_DISABLED_PROJECT_IDS:
      [] as string[],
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

const seedQueuedExport = (tableName: BatchExportTableName, rowLimit?: number) =>
  mocks.findBatchExport.mockResolvedValue({
    createdAt: new Date(),
    status: BatchExportStatus.QUEUED,
    format: BatchExportFileFormat.CSV,
    name: "export",
    userId: "user-1",
    query: { tableName, filter: null, orderBy: null, rowLimit },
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
  mocks.env.LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_DISABLED_PROJECT_IDS = [];
});

describe("ClickHouse-formatted batch export selection", () => {
  /** Rows a JS read stream yields; the mocked CSV transform writes their `source`. */
  const rowStream = (source: string) => Readable.from([{ source }]);

  beforeEach(() => {
    mocks.getEventsStream.mockImplementation(async () =>
      rowStream("js-events"),
    );
    mocks.getTraceStream.mockImplementation(async () => rowStream("js-traces"));
    mocks.getEventsExportFileStream.mockImplementation(async () =>
      Readable.from([Buffer.from("clickhouse-events\n")], {
        objectMode: false,
      }),
    );
    mocks.csvTransform.mockImplementation(
      () =>
        new Transform({
          writableObjectMode: true,
          transform(row: { source: string }, _, callback) {
            callback(null, `${row.source}\n`);
          },
        }),
    );
    collectUpload();
  });

  it.each([
    {
      name: "events use the ClickHouse file by default",
      projectIds: [],
      tableName: BatchExportTableName.Events,
      uploaded: "clickhouse-events\n",
    },
    {
      name: "events of an unlisted project use the ClickHouse file",
      projectIds: ["other-project"],
      tableName: BatchExportTableName.Events,
      uploaded: "clickhouse-events\n",
    },
    {
      name: "events of a listed project use the JS format",
      projectIds: [PROJECT_ID],
      tableName: BatchExportTableName.Events,
      uploaded: "js-events\n",
    },
    {
      name: 'events with the flag "*" use the JS format',
      projectIds: ["*"],
      tableName: BatchExportTableName.Events,
      uploaded: "js-events\n",
    },
    {
      name: "traces use the JS format by default",
      projectIds: [],
      tableName: BatchExportTableName.Traces,
      uploaded: "js-traces\n",
    },
  ])("$name", async ({ projectIds, tableName, uploaded }) => {
    mocks.env.LANGFUSE_BATCH_EXPORT_CLICKHOUSE_FORMAT_DISABLED_PROJECT_IDS =
      projectIds;
    seedQueuedExport(tableName);

    await runExport();

    await expect(uploadedContent()).resolves.toBe(uploaded);
  });
});

describe("ClickHouse-formatted batch export upload", () => {
  beforeEach(() => {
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
    expect(mocks.getEventsExportFileStream).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: PROJECT_ID,
        fileFormat: BatchExportFileFormat.CSV,
      }),
    );
    expect(mocks.csvTransform).not.toHaveBeenCalled();
    expect(mocks.updateBatchExport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: BatchExportStatus.COMPLETED }),
      }),
    );
  });

  it.each([
    { picked: 100_000, read: 100_000 },
    { picked: 1_000_000, read: 500_000 },
    { picked: undefined, read: 500_000 },
  ])(
    "reads $read rows when the user picked $picked",
    async ({ picked, read }) => {
      seedQueuedExport(BatchExportTableName.Events, picked);
      mocks.getEventsExportFileStream.mockResolvedValue(
        Readable.from([Buffer.from("id\n")], { objectMode: false }),
      );
      collectUpload();

      await runExport();

      expect(mocks.getEventsExportFileStream).toHaveBeenCalledWith(
        expect.objectContaining({ rowLimit: read }),
      );
    },
  );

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
