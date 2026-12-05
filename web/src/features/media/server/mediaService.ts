import { env } from "@/src/env.mjs";
import chunk from "lodash/chunk";
import { getMediaStorageServiceClient } from "@/src/features/media/server/getMediaStorageClient";
import {
  GetMediaResponseSchema,
  type GetMediaUploadUrlQuery,
  type GetMediaUploadUrlResponse,
  GetMediaUploadUrlResponseSchema,
  type GetMediaUploadUrlsBatchBody,
  type GetMediaUploadUrlsBatchResponse,
  GetMediaUploadUrlsBatchResponseSchema,
  type PatchMediaBody,
} from "@/src/features/media/validation";
import {
  type DatasetItemMediaField,
  ForbiddenError,
  InternalServerError,
  InvalidRequestError,
  isBaseError,
  LangfuseNotFoundError,
  MediaAssociationOrigin,
} from "@langfuse/shared";
import { Prisma, prisma } from "@langfuse/shared/src/db";
import {
  assertDatasetsExistInProject,
  declarePendingDatasetItemMedia,
  declarePendingDatasetItemMediaBatch,
  getMediaBucketPath,
  getMediaDownloadUrl,
  getMediaId,
  getCurrentSpan,
  linkMediaToTraceOrObservation,
  linkMediaToTracesOrObservations,
  type PendingDatasetItemMediaLink,
  type TraceOrObservationMediaLink,
  logger,
  recordHistogram,
  recordIncrement,
  upsertMediaRecord,
} from "@langfuse/shared/src/server";

export async function createMediaUploadUrl(params: {
  projectId: string;
  body: GetMediaUploadUrlQuery;
}) {
  const { projectId, body } = params;
  const {
    contentType,
    contentLength,
    sha256Hash,
    traceId,
    observationId,
    datasetId,
    datasetItemId,
    field,
  } = body;

  const linkUploadedMedia = (mediaId: string) => {
    if (datasetId && datasetItemId) {
      return declarePendingDatasetItemMedia({
        projectId,
        datasetId,
        datasetItemId,
        mediaId,
        field: field as DatasetItemMediaField,
      });
    }
    // Validation guarantees a trace context here (traceId + field).
    if (traceId && field) {
      return linkMediaToTraceOrObservation({
        projectId,
        traceId,
        observationId,
        mediaId,
        field,
        origin: MediaAssociationOrigin.CLIENT_UPLOAD,
      });
    }
  };

  try {
    const existingMedia = await prisma.media.findUnique({
      where: {
        projectId_sha256Hash: {
          projectId,
          sha256Hash,
        },
      },
    });

    const mediaId = existingMedia?.id ?? getMediaId(sha256Hash);
    getCurrentSpan()?.setAttribute("mediaId", mediaId);

    if (
      existingMedia &&
      (existingMedia.uploadHttpStatus === 200 ||
        existingMedia.uploadHttpStatus === 201) &&
      existingMedia.contentType === contentType
    ) {
      await linkUploadedMedia(mediaId);

      return GetMediaUploadUrlResponseSchema.parse({
        mediaId,
        uploadUrl: null,
      });
    }

    const uploadBucket = env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET;

    if (!uploadBucket) {
      throw new InternalServerError(
        "Media upload to blob storage not enabled or no bucket configured",
      );
    }

    const bucketPath = getMediaBucketPath({
      projectId,
      mediaId,
      contentType,
      prefix: env.LANGFUSE_S3_MEDIA_UPLOAD_PREFIX ?? "",
    });
    const uploadUrl = await getMediaStorageServiceClient(
      uploadBucket,
    ).getSignedUploadUrl({
      path: bucketPath,
      ttlSeconds: 60 * 60,
      sha256Hash,
      contentType,
      contentLength,
    });

    await upsertMediaRecord({
      mediaId,
      projectId,
      sha256Hash,
      bucketPath,
      uploadBucket,
      contentType,
      contentLength,
    });

    await linkUploadedMedia(mediaId);

    return GetMediaUploadUrlResponseSchema.parse({ mediaId, uploadUrl });
  } catch (error) {
    if (isBaseError(error)) throw error;

    logger.error("Failed to get media upload URL", error);
    throw new InternalServerError("Failed to get media upload URL");
  }
}

function indexBatchMedia(items: GetMediaUploadUrlQuery[]) {
  const hashByMediaId = new Map<string, string>();
  const byHash = new Map<
    string,
    { item: GetMediaUploadUrlQuery; firstIndex: number }
  >();
  items.forEach((item, firstIndex) => {
    const existing = byHash.get(item.sha256Hash);
    if (!existing) {
      assertBatchMediaIdAvailable(
        hashByMediaId,
        getMediaId(item.sha256Hash),
        item.sha256Hash,
      );
      hashByMediaId.set(getMediaId(item.sha256Hash), item.sha256Hash);
      byHash.set(item.sha256Hash, { item, firstIndex });
    } else if (
      existing.item.contentType !== item.contentType ||
      existing.item.contentLength !== item.contentLength
    ) {
      throw new InvalidRequestError(
        "Items with the same SHA-256 hash must have the same content type and length",
      );
    }
  });
  return byHash;
}

function assertBatchMediaIdAvailable(
  hashByMediaId: Map<string, string>,
  mediaId: string,
  sha256Hash: string,
) {
  const existingHash = hashByMediaId.get(mediaId);
  if (existingHash !== undefined && existingHash !== sha256Hash) {
    throw new InternalServerError("Media ID collision detected");
  }
}

async function signBatchMedia(
  projectId: string,
  mediaId: string,
  uploadBucket: string,
  { contentType, contentLength, sha256Hash }: GetMediaUploadUrlQuery,
) {
  const bucketPath = getMediaBucketPath({
    projectId,
    mediaId,
    contentType,
    prefix: env.LANGFUSE_S3_MEDIA_UPLOAD_PREFIX ?? "",
  });
  const uploadUrl = await getMediaStorageServiceClient(
    uploadBucket,
  ).getSignedUploadUrl({
    path: bucketPath,
    ttlSeconds: 60 * 60,
    sha256Hash,
    contentType,
    contentLength,
  });
  await upsertMediaRecord({
    mediaId,
    projectId,
    sha256Hash,
    bucketPath,
    uploadBucket,
    contentType,
    contentLength,
    invalidateUploadOnLocationChange: true,
  });
  return uploadUrl;
}

export async function createMediaUploadUrlsBatch(
  params: GetMediaUploadUrlsBatchBody & { projectId: string },
): Promise<GetMediaUploadUrlsBatchResponse> {
  try {
    return await prepareMediaUploadUrlsBatch(params);
  } catch (error) {
    if (isBaseError(error)) throw error;

    logger.error("Failed to get media upload URLs", error);
    throw new InternalServerError("Failed to get media upload URLs");
  }
}

async function prepareMediaUploadUrlsBatch({
  projectId,
  items,
}: GetMediaUploadUrlsBatchBody & {
  projectId: string;
}): Promise<GetMediaUploadUrlsBatchResponse> {
  const uniqueMedia = indexBatchMedia(items);
  const hashes = Array.from(uniqueMedia.keys());
  await assertDatasetsExistInProject({
    projectId,
    datasetIds: items.flatMap((item) =>
      item.datasetId != null ? [item.datasetId] : [],
    ),
  });
  const existing = await prisma.media.findMany({
    where: {
      projectId,
      OR: [
        { sha256Hash: { in: hashes } },
        { id: { in: hashes.map(getMediaId) } },
      ],
    },
    select: {
      id: true,
      sha256Hash: true,
      contentType: true,
      uploadHttpStatus: true,
    },
  });
  const existingByHash = new Map(existing.map((row) => [row.sha256Hash, row]));
  const hashByMediaId = new Map(
    existing.map((row) => [row.id, row.sha256Hash]),
  );
  for (const sha256Hash of hashes) {
    const mediaId =
      existingByHash.get(sha256Hash)?.id ?? getMediaId(sha256Hash);
    assertBatchMediaIdAvailable(hashByMediaId, mediaId, sha256Hash);
  }
  const results = items.map<GetMediaUploadUrlResponse>(({ sha256Hash }) => ({
    mediaId: existingByHash.get(sha256Hash)?.id ?? getMediaId(sha256Hash),
    uploadUrl: null,
  }));
  const pending = Array.from(uniqueMedia.values()).filter(({ item }) => {
    const row = existingByHash.get(item.sha256Hash);
    return (
      !row ||
      row.contentType !== item.contentType ||
      (row.uploadHttpStatus !== 200 && row.uploadHttpStatus !== 201)
    );
  });
  if (pending.length > 0) {
    const uploadBucket = env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET;
    if (!uploadBucket) {
      throw new InternalServerError(
        "Media upload to blob storage not enabled or no bucket configured",
      );
    }
    for (const group of chunk(pending, 10)) {
      await Promise.all(
        group.map(async ({ item, firstIndex }) => {
          const result = results[firstIndex];
          result.uploadUrl = await signBatchMedia(
            projectId,
            result.mediaId,
            uploadBucket,
            item,
          );
        }),
      );
    }
  }

  const traceLinks: TraceOrObservationMediaLink[] = [];
  const datasetLinks: PendingDatasetItemMediaLink[] = [];
  items.forEach((item, index) => {
    const { mediaId } = results[index];
    if (item.datasetId != null) {
      datasetLinks.push({
        datasetId: item.datasetId,
        datasetItemId: item.datasetItemId,
        field: item.field,
        mediaId,
      });
    } else {
      traceLinks.push({
        traceId: item.traceId,
        observationId: item.observationId,
        field: item.field,
        mediaId,
      });
    }
  });
  await Promise.all([
    linkMediaToTracesOrObservations({
      projectId,
      links: traceLinks,
      origin: MediaAssociationOrigin.CLIENT_UPLOAD,
    }),
    declarePendingDatasetItemMediaBatch({ projectId, links: datasetLinks }),
  ]);
  return GetMediaUploadUrlsBatchResponseSchema.parse({ results });
}

export async function getMedia(params: { projectId: string; mediaId: string }) {
  const { projectId, mediaId } = params;
  const media = await prisma.media.findUnique({
    where: {
      projectId_id: {
        projectId,
        id: mediaId,
      },
    },
  });

  if (!media) throw new LangfuseNotFoundError("Media asset not found");
  if (!media.uploadHttpStatus) {
    throw new LangfuseNotFoundError("Media not yet uploaded");
  }
  if (!(media.uploadHttpStatus === 200 || media.uploadHttpStatus === 201)) {
    throw new LangfuseNotFoundError(
      `Media upload failed with status ${media.uploadHttpStatus}: \n ${media.uploadHttpError}`,
    );
  }

  const ttlSeconds = env.LANGFUSE_S3_MEDIA_DOWNLOAD_URL_EXPIRY_SECONDS;
  const url = await getMediaDownloadUrl({
    storageService: getMediaStorageServiceClient(media.bucketName),
    bucketPath: media.bucketPath,
    contentType: media.contentType,
    ttlSeconds,
  });
  if (!url) {
    throw new ForbiddenError(
      `Media of type ${media.contentType} cannot be downloaded from this storage provider`,
    );
  }

  return GetMediaResponseSchema.parse({
    mediaId,
    contentType: media.contentType,
    contentLength: Number(media.contentLength),
    uploadedAt: media.uploadedAt,
    url,
    urlExpiry: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
  });
}

export async function updateMediaUploadStatus(params: {
  projectId: string;
  mediaId: string;
  body: PatchMediaBody;
}) {
  const { projectId, mediaId, body } = params;
  const { uploadedAt, uploadHttpStatus, uploadHttpError, uploadTimeMs } = body;

  try {
    await prisma.media.update({
      where: {
        projectId_id: {
          projectId,
          id: mediaId,
        },
      },
      data: {
        uploadedAt,
        uploadHttpStatus,
        uploadHttpError:
          uploadHttpStatus === 200 || uploadHttpStatus === 201
            ? null
            : uploadHttpError,
      },
    });

    recordIncrement("langfuse.media.upload_http_status", 1, {
      status_code: uploadHttpStatus,
    });

    if (uploadTimeMs) {
      recordHistogram("langfuse.media.upload_time_ms", uploadTimeMs, {
        status_code: uploadHttpStatus,
      });
    }
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      throw new LangfuseNotFoundError(
        `Media asset ${mediaId} not found in project ${projectId}`,
      );
    }

    const message = error instanceof Error ? error.message : "";
    throw new InternalServerError(
      `Error updating uploadedAt on media ID ${mediaId}: ${message}`,
    );
  }
}
