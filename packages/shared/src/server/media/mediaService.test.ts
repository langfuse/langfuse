import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  update: vi.fn(),
  uploadFile: vi.fn(),
}));

vi.mock("../../db", async () => ({
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
  withPostgresConnectionRetry: (
    await vi.importActual<typeof import("../../dbConnectionRetry")>(
      "../../dbConnectionRetry",
    )
  ).withPostgresConnectionRetry,
  prisma: {
    $queryRaw: mocks.queryRaw,
    media: {
      findUnique: mocks.findUnique,
      updateMany: mocks.updateMany,
      update: mocks.update,
    },
  },
}));
vi.mock("../logger", () => ({ logger: { warn: vi.fn() } }));
vi.mock("../instrumentation", () => ({
  recordHistogram: vi.fn(),
  recordIncrement: vi.fn(),
}));
vi.mock("../s3", () => ({
  getS3MediaStorageClient: vi.fn(() => ({ uploadFile: mocks.uploadFile })),
}));

import { MediaAssociationOrigin } from "@prisma/client";

import { MediaContentType } from "../../domain/media";
import { recordHistogram, recordIncrement } from "../instrumentation";
import { findMediaByHash, uploadMediaForTrace } from "./mediaService";

const CONTENT_BYTES = Buffer.from("test-image");

describe("uploadMediaForTrace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queryRaw.mockResolvedValue([]);
  });

  it("creates, links, and uploads a new media asset", async () => {
    mocks.findUnique.mockResolvedValue(null);
    mocks.queryRaw.mockResolvedValueOnce([{ id: "n-vgG9Qb-2loPinXEdit_8" }]);
    mocks.update.mockResolvedValue({});
    mocks.uploadFile.mockResolvedValue(undefined);

    const result = await uploadMediaForTrace({
      projectId: "project-id",
      traceId: "trace-id",
      observationId: "observation-id",
      field: "input",
      contentType: MediaContentType.PNG,
      contentBytes: CONTENT_BYTES,
      mediaBucket: "media-bucket",
      mediaPrefix: "media/",
      origin: MediaAssociationOrigin.INGESTION_MEDIA_EXTRACTION,
    });

    expect(result).toEqual({
      mediaId: "n-vgG9Qb-2loPinXEdit_8",
      outcome: "uploaded",
    });
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.queryRaw.mock.calls[1]).toContain(
      MediaAssociationOrigin.INGESTION_MEDIA_EXTRACTION,
    );
    expect(mocks.uploadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        fileName: "media/project-id/n-vgG9Qb-2loPinXEdit_8.png",
        fileType: "image/png",
      }),
    );
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId_id: {
            projectId: "project-id",
            id: "n-vgG9Qb-2loPinXEdit_8",
          },
        },
        data: expect.objectContaining({ uploadHttpStatus: 200 }),
      }),
    );
    expect(mocks.uploadFile.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.update.mock.invocationCallOrder[0]!,
    );
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.queryRaw.mock.invocationCallOrder[1]!,
    );
  });

  it("refreshes an existing row and rejects a truncated media-ID collision", async () => {
    mocks.findUnique.mockResolvedValue(null);
    mocks.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      uploadMediaForTrace({
        projectId: "project-id",
        traceId: "trace-id",
        field: "input",
        contentType: MediaContentType.PNG,
        contentBytes: CONTENT_BYTES,
        mediaBucket: "media-bucket",
        mediaPrefix: "media/",
        origin: MediaAssociationOrigin.INGESTION_MEDIA_EXTRACTION,
      }),
    ).rejects.toThrow("Media ID collision detected");

    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId: "project-id",
          id: "n-vgG9Qb-2loPinXEdit_8",
          sha256Hash: expect.any(String),
        },
      }),
    );
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it("does not link media and records storage metrics when upload fails", async () => {
    const uploadError = Object.assign(new Error("S3 unavailable"), {
      $metadata: { httpStatusCode: 503 },
    });
    mocks.findUnique.mockResolvedValue(null);
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.uploadFile.mockRejectedValue(uploadError);

    await expect(
      uploadMediaForTrace({
        projectId: "project-id",
        traceId: "trace-id",
        observationId: "observation-id",
        field: "input",
        contentType: MediaContentType.PNG,
        contentBytes: CONTENT_BYTES,
        mediaBucket: "media-bucket",
        mediaPrefix: "media/",
        origin: MediaAssociationOrigin.INGESTION_MEDIA_EXTRACTION,
      }),
    ).rejects.toBe(uploadError);

    // Only the media insert ran; no link was written.
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.media.upload_http_status",
      1,
      { status_code: 503 },
    );
    expect(recordHistogram).toHaveBeenCalledWith(
      "langfuse.media.upload_time_ms",
      expect.any(Number),
      { status_code: 503 },
    );
  });

  it("links but does not re-upload an existing asset", async () => {
    mocks.findUnique.mockResolvedValue({
      id: "existing-media-id",
      uploadHttpStatus: 200,
      contentType: MediaContentType.PNG,
    });

    const result = await uploadMediaForTrace({
      projectId: "project-id",
      traceId: "trace-id",
      observationId: "observation-id",
      field: "output",
      contentType: MediaContentType.PNG,
      contentBytes: CONTENT_BYTES,
      mediaBucket: "media-bucket",
      mediaPrefix: "media/",
      origin: MediaAssociationOrigin.INGESTION_MEDIA_EXTRACTION,
    });

    expect(result).toEqual({
      mediaId: "existing-media-id",
      outcome: "reused",
    });
    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(mocks.queryRaw.mock.calls[0]).toContain(
      MediaAssociationOrigin.INGESTION_MEDIA_EXTRACTION,
    );
    expect(mocks.uploadFile).not.toHaveBeenCalled();
  });

  it("links trace media when no observation id is provided", async () => {
    mocks.findUnique.mockResolvedValue({
      id: "existing-media-id",
      uploadHttpStatus: 200,
      contentType: MediaContentType.PNG,
    });

    await uploadMediaForTrace({
      projectId: "project-id",
      traceId: "trace-id",
      field: "input",
      contentType: MediaContentType.PNG,
      contentBytes: CONTENT_BYTES,
      mediaBucket: "media-bucket",
      mediaPrefix: "media/",
      origin: MediaAssociationOrigin.INGESTION_MEDIA_EXTRACTION,
    });

    const query = mocks.queryRaw.mock.calls[0]?.[0] as TemplateStringsArray;
    expect(query.join(" ")).toContain('INSERT INTO "trace_media"');
    expect(mocks.queryRaw.mock.calls[0]).toContain(
      MediaAssociationOrigin.INGESTION_MEDIA_EXTRACTION,
    );
  });
});

describe("findMediaByHash", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("retries the lookup after a transient connection error", async () => {
    mocks.queryRaw
      .mockRejectedValueOnce(new Error("Can't reach database server"))
      .mockResolvedValueOnce([{ id: "existing-media-id", isUploaded: true }]);

    const media = await findMediaByHash({
      projectId: "project-id",
      sha256Hash: "hash",
      contentType: MediaContentType.PNG,
    });

    expect(media).toEqual({ id: "existing-media-id", isUploaded: true });
    expect(mocks.queryRaw).toHaveBeenCalledTimes(2);
  });
});
