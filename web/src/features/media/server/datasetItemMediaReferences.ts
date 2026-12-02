import { env } from "@/src/env.mjs";
import { getMediaStorageServiceClient } from "@/src/features/media/server/getMediaStorageClient";
import type { APIDatasetItemMediaReference } from "@/src/features/public-api/types/datasets";
import { getMediaDownloadUrl, logger } from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import { LangfuseNotFoundError } from "@langfuse/shared";

type DatasetItemVersionKey = {
  id: string;
  validFrom: Date;
};

/**
 * Stable lookup key for a dataset item version. Media is linked per version
 * (id, validFrom), so both id and validFrom must be part of the key.
 */
export function datasetItemMediaReferenceKey(item: DatasetItemVersionKey) {
  return `${item.id}:${item.validFrom.getTime()}`;
}

type DatasetItemMediaReference = Omit<APIDatasetItemMediaReference, "media"> & {
  media: Omit<APIDatasetItemMediaReference["media"], "url"> & {
    url: string | null;
  };
};

const hasDownloadUrl = (
  reference: DatasetItemMediaReference,
): reference is APIDatasetItemMediaReference => reference.media.url !== null;

/**
 * Resolves the media references of dataset item versions for the public API.
 * References without a download URL are dropped, so every returned reference
 * has one. See resolveDatasetItemMediaReferencesForDisplay for the map shape.
 */
export async function resolveDatasetItemMediaReferences(props: {
  projectId: string;
  items: DatasetItemVersionKey[];
}): Promise<Map<string, APIDatasetItemMediaReference[]>> {
  const referencesByItem =
    await resolveDatasetItemMediaReferencesForDisplay(props);
  return new Map(
    [...referencesByItem].map(([key, references]) => [
      key,
      references.filter(hasDownloadUrl),
    ]),
  );
}

/**
 * Resolves the media references of dataset item versions to signed download
 * URLs from dataset_item_media, returning a map keyed by
 * datasetItemMediaReferenceKey (item id + validFrom). Every requested item is
 * present in the map (empty array if it has no references), so callers look up
 * by key rather than relying on positional alignment with the input. One media
 * lookup and one signed URL is generated per distinct mediaId per call.
 * References whose media cannot be resolved are dropped. Media the storage
 * provider cannot serve safely keeps its reference with a `null` URL, so the UI
 * can show it as unavailable.
 */
export async function resolveDatasetItemMediaReferencesForDisplay(props: {
  projectId: string;
  items: DatasetItemVersionKey[];
}): Promise<Map<string, DatasetItemMediaReference[]>> {
  const referencesByItem = new Map<string, DatasetItemMediaReference[]>();
  for (const item of props.items) {
    referencesByItem.set(datasetItemMediaReferenceKey(item), []);
  }
  if (props.items.length === 0) return referencesByItem;

  const referenceRows = await prisma.datasetItemMedia.findMany({
    where: {
      projectId: props.projectId,
      OR: props.items.map((item) => ({
        datasetItemId: item.id,
        datasetItemValidFrom: item.validFrom,
      })),
    },
    orderBy: [{ field: "asc" }, { jsonPath: "asc" }],
  });
  // The exact-version query never returns pending rows, so claimed rows always
  // have validFrom/jsonPath/referenceString set; this narrows their types.
  const claimedRows = referenceRows.filter(
    (
      row,
    ): row is typeof row & {
      datasetItemValidFrom: Date;
      jsonPath: string;
      referenceString: string;
    } =>
      row.datasetItemValidFrom !== null &&
      row.jsonPath !== null &&
      row.referenceString !== null,
  );
  if (claimedRows.length === 0) return referencesByItem;

  const mediaRecords = await prisma.media.findMany({
    where: {
      projectId: props.projectId,
      id: { in: [...new Set(claimedRows.map((row) => row.mediaId))] },
      uploadHttpStatus: { in: [200, 201] },
    },
  });

  const ttlSeconds = env.LANGFUSE_S3_MEDIA_DOWNLOAD_URL_EXPIRY_SECONDS;
  const mediaById = new Map(
    await Promise.all(
      mediaRecords.map(async (media) => {
        const url = await getMediaDownloadUrl({
          storageService: getMediaStorageServiceClient(media.bucketName),
          bucketPath: media.bucketPath,
          contentType: media.contentType,
          ttlSeconds,
        }).catch((err: unknown) => {
          if (err instanceof LangfuseNotFoundError) return null;
          throw err;
        });
        return [
          media.id,
          {
            mediaId: media.id,
            contentType: media.contentType,
            contentLength: Number(media.contentLength),
            url,
            urlExpiry: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
          },
        ] as const;
      }),
    ),
  );

  // referenceRows arrive ordered by (field, jsonPath); pushing in that order
  // preserves it per item.
  for (const row of claimedRows) {
    const media = mediaById.get(row.mediaId);
    if (!media) {
      // A linked reference should always resolve; log the drift, drop the row.
      logger.warn(
        `Dropping dataset item media reference with unresolved media: project ${props.projectId}, item ${row.datasetItemId}, media ${row.mediaId}`,
      );
      continue;
    }
    const key = datasetItemMediaReferenceKey({
      id: row.datasetItemId,
      validFrom: row.datasetItemValidFrom,
    });
    referencesByItem.get(key)?.push({
      field: row.field as APIDatasetItemMediaReference["field"],
      referenceString: row.referenceString,
      jsonPath: row.jsonPath,
      media,
    });
  }

  return referencesByItem;
}
