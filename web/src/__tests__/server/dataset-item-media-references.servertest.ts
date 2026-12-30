import crypto from "crypto";
import type { Session } from "next-auth";

import {
  getDatasetByNameForApi,
  getDatasetItemForApi,
  listDatasetItemsForApi,
} from "@/src/features/datasets/server/publicDatasetService";
import {
  datasetRouter,
  getItemMediaUploadHeaders,
} from "@/src/features/datasets/server/dataset-router";
import {
  GetDatasetV1Response,
  GetDatasetItemsV1Response,
  GetDatasetItemV1Response,
} from "@/src/features/public-api/types/datasets";
import {
  createInnerTRPCContext,
  createTRPCRouter,
} from "@/src/server/api/trpc";
import { prisma } from "@langfuse/shared/src/db";
import {
  createDatasetItem,
  createManyDatasetItems,
  type StorageService,
} from "@langfuse/shared/src/server";
import { v4 } from "uuid";
import { env } from "@/src/env.mjs";
import { MediaContentType } from "@/src/features/media/validation";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import type * as MediaStorageClient from "@/src/features/media/server/getMediaStorageClient";

const testRouter = createTRPCRouter({ datasets: datasetRouter });

const storage = vi.hoisted(() => ({ canOverrideResponseHeaders: true }));
vi.mock(
  "@/src/features/media/server/getMediaStorageClient",
  async (importOriginal) => {
    const actual = await importOriginal<typeof MediaStorageClient>();
    return {
      ...actual,
      getMediaStorageServiceClient: (bucketName: string): StorageService => {
        const client = actual.getMediaStorageServiceClient(bucketName);
        return storage.canOverrideResponseHeaders
          ? client
          : Object.assign(Object.create(client), {
              canOverrideResponseHeaders: false,
            });
      },
    };
  },
);

const projectId = "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a";

const session: Session = createSession({
  organizations: [
    {
      id: "seed-org-id",
      role: "OWNER",
      projects: [{ id: projectId, role: "ADMIN" }],
    },
  ],
});
const caller = testRouter.createCaller({
  ...createInnerTRPCContext({ session, headers: {} }),
  prisma,
});

const createMediaRow = async () => {
  const sha256Hash = crypto.createHash("sha256").update(v4()).digest("base64");
  const mediaId = sha256Hash
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .slice(0, 22);

  await prisma.media.create({
    data: {
      id: mediaId,
      projectId,
      sha256Hash,
      bucketPath: `media/${mediaId}.png`,
      bucketName: "test-bucket",
      contentType: MediaContentType.PNG,
      contentLength: 1234,
      uploadHttpStatus: 200,
    },
  });

  return {
    mediaId,
    referenceString: `@@@langfuseMedia:type=image/png|id=${mediaId}|source=base64@@@`,
  };
};

const createDatasetWithItem = async (
  input: unknown,
  expectedOutput?: unknown,
) => {
  const datasetName = v4();
  const dataset = await prisma.dataset.create({
    data: { id: v4(), name: datasetName, projectId },
  });

  const result = await createDatasetItem({
    projectId,
    datasetId: dataset.id,
    input,
    expectedOutput,
  });
  if (!result.success) throw new Error(result.message);

  return { datasetName, datasetItemId: result.datasetItem.id };
};

const createDataset = () =>
  prisma.dataset.create({ data: { id: v4(), name: v4(), projectId } });

describe("Dataset item media references (public API read path)", () => {
  it("resolves media references on the single item endpoint", async () => {
    const media = await createMediaRow();
    const outputMedia = await createMediaRow();
    const { datasetItemId } = await createDatasetWithItem(
      { image: media.referenceString },
      { reference: outputMedia.referenceString },
    );

    const item = await getDatasetItemForApi({
      projectId,
      datasetItemId,
    });

    expect(GetDatasetItemV1Response.parse(item).mediaReferences).toEqual([
      {
        field: "expectedOutput",
        referenceString: outputMedia.referenceString,
        jsonPath: "$['reference']",
        media: expect.objectContaining({ mediaId: outputMedia.mediaId }),
      },
      {
        field: "input",
        referenceString: media.referenceString,
        jsonPath: "$['image']",
        media: {
          mediaId: media.mediaId,
          contentType: MediaContentType.PNG,
          contentLength: 1234,
          url: expect.any(String),
          urlExpiry: expect.any(String),
        },
      },
    ]);
  });

  it("resolves media references per item on the list endpoint", async () => {
    const media = await createMediaRow();
    const { datasetName } = await createDatasetWithItem({
      image: media.referenceString,
    });

    const response = await listDatasetItemsForApi({
      projectId,
      datasetName,
      page: 1,
      limit: 50,
    });
    const parsed = GetDatasetItemsV1Response.parse(response);

    expect(parsed.data).toHaveLength(1);
    expect(parsed.data[0].mediaReferences).toEqual([
      expect.objectContaining({
        field: "input",
        jsonPath: "$['image']",
        media: expect.objectContaining({ mediaId: media.mediaId }),
      }),
    ]);
  });

  it("does not resolve media references on embedded items in the legacy dataset endpoint", async () => {
    const media = await createMediaRow();
    const { datasetName } = await createDatasetWithItem({
      image: media.referenceString,
    });

    const response = await getDatasetByNameForApi({
      projectId,
      name: datasetName,
    });
    const parsed = GetDatasetV1Response.parse(response);

    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).not.toHaveProperty("mediaReferences");
  });

  it("limits embedded items in the legacy dataset endpoint", async () => {
    const dataset = await createDataset();
    const result = await createManyDatasetItems({
      projectId,
      items: Array.from({ length: 1_001 }, (_, index) => ({
        datasetId: dataset.id,
        id: v4(),
        input: { index },
      })),
    });
    expect(result.success).toBe(true);

    const response = await getDatasetByNameForApi({
      projectId,
      name: dataset.name,
    });

    expect(response.items).toHaveLength(1_000);
  });

  it("returns empty mediaReferences for items without media", async () => {
    const { datasetItemId } = await createDatasetWithItem({
      question: "no media here",
    });

    const item = await getDatasetItemForApi({
      projectId,
      datasetItemId,
    });

    expect(item.mediaReferences).toEqual([]);
  });

  it("omits references whose media cannot be resolved", async () => {
    const media = await createMediaRow();
    const { datasetItemId } = await createDatasetWithItem({
      image: media.referenceString,
    });

    await prisma.media.delete({
      where: { projectId_id: { projectId, id: media.mediaId } },
    });

    const item = await getDatasetItemForApi({
      projectId,
      datasetItemId,
    });

    // The reference is dropped rather than returned with a null media, so the
    // contract's media is always present.
    expect(item.mediaReferences).toEqual([]);
  });
});

describe("Dataset item media tRPC procedures", () => {
  const itIfAzureBlobStorage =
    process.env.LANGFUSE_USE_AZURE_BLOB === "true" ? it : it.skip;
  const validSha256 = () =>
    crypto.createHash("sha256").update(v4()).digest("base64");

  const requestUploadUrl = (args: {
    datasetId: string;
    datasetItemId?: string;
    contentLength?: number;
    sha256Hash?: string;
  }) =>
    caller.datasets.getItemMediaUploadUrl({
      projectId,
      datasetId: args.datasetId,
      datasetItemId: args.datasetItemId ?? v4(),
      field: "input",
      contentType: MediaContentType.PNG,
      contentLength: args.contentLength ?? 1234,
      sha256Hash: args.sha256Hash ?? validSha256(),
    });

  it("issues an upload URL and declares a pending association", async () => {
    const dataset = await createDataset();
    const datasetItemId = v4();
    const sha256Hash = validSha256();
    const result = await requestUploadUrl({
      datasetId: dataset.id,
      datasetItemId,
      sha256Hash,
    });

    expect(result.mediaId).toBeDefined();
    expect(result.uploadUrl).toBeDefined();
    expect(result.uploadHeaders).toEqual(
      getItemMediaUploadHeaders({
        sha256Hash,
        uploadUrl: result.uploadUrl,
      }),
    );
    // A pending (null validFrom) association is declared for the item.
    const pending = await prisma.datasetItemMedia.findFirst({
      where: { projectId, mediaId: result.mediaId, datasetItemValidFrom: null },
    });
    expect(pending).toMatchObject({
      datasetId: dataset.id,
      datasetItemId,
      field: "input",
      jsonPath: null,
      referenceString: null,
    });
  });

  it("adds the Azure block blob header when Azure blob storage is enabled", () => {
    const sha256Hash = validSha256();
    const uploadUrl =
      "https://account.blob.core.windows.net/container/blob?sv=2025-01-05&sig=signature";

    expect(
      getItemMediaUploadHeaders({
        sha256Hash,
        uploadUrl,
        useAzureBlob: "true",
      }),
    ).toEqual({
      "x-amz-checksum-sha256": sha256Hash,
      "x-ms-blob-type": "BlockBlob",
      "x-ms-version": "2025-01-05",
    });
  });

  it("does not add S3 headers for GCS or OCI media storage", () => {
    const sha256Hash = validSha256();

    expect(
      getItemMediaUploadHeaders({
        sha256Hash,
        useGoogleCloudStorage: "true",
      }),
    ).toEqual({});
    expect(
      getItemMediaUploadHeaders({
        sha256Hash,
        useOciNativeObjectStorage: "true",
      }),
    ).toEqual({});
  });

  itIfAzureBlobStorage(
    "uploads dataset item media to Azure blob storage with returned tRPC headers",
    async () => {
      const dataset = await createDataset();
      const datasetItemId = v4();
      const fileBytes = Buffer.from("azure-media");
      const sha256Hash = crypto
        .createHash("sha256")
        .update(fileBytes)
        .digest("base64");
      const result = await requestUploadUrl({
        datasetId: dataset.id,
        datasetItemId,
        contentLength: fileBytes.length,
        sha256Hash,
      });

      expect(result.uploadUrl).toBeDefined();
      expect(result.uploadHeaders).toMatchObject({
        "x-amz-checksum-sha256": sha256Hash,
        "x-ms-blob-type": "BlockBlob",
      });
      expect(
        (result.uploadHeaders as { "x-ms-version"?: string })["x-ms-version"],
      ).toBeDefined();

      const uploadResponse = await fetch(result.uploadUrl!, {
        method: "PUT",
        body: fileBytes as BodyInit,
        headers: {
          "Content-Type": MediaContentType.PNG,
          ...result.uploadHeaders,
        } as HeadersInit,
      });

      await caller.datasets.markItemMediaUploadComplete({
        projectId,
        mediaId: result.mediaId,
        uploadedAt: new Date(),
        uploadHttpStatus: uploadResponse.status,
        uploadHttpError: uploadResponse.ok
          ? undefined
          : await uploadResponse.text(),
      });

      expect(uploadResponse.status).toBe(201);
      const media = await prisma.media.findUnique({
        where: { projectId_id: { projectId, id: result.mediaId } },
      });
      expect(media?.uploadHttpStatus).toBe(201);
      expect(media?.uploadHttpError).toBeNull();
    },
  );

  it("returns not found for a dataset outside the project", async () => {
    // datasetId is not a dataset in this project
    await expect(requestUploadUrl({ datasetId: v4() })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: expect.stringContaining("not found in project"),
    });
  });

  it("rejects uploads above the media size limit", async () => {
    const dataset = await createDataset();
    await expect(
      requestUploadUrl({
        datasetId: dataset.id,
        contentLength: env.LANGFUSE_S3_MEDIA_MAX_CONTENT_LENGTH + 1,
      }),
    ).rejects.toThrow(/File size must be less than/);
  });

  it("marks a dataset media upload complete", async () => {
    const dataset = await createDataset();
    const { mediaId } = await requestUploadUrl({ datasetId: dataset.id });

    await caller.datasets.markItemMediaUploadComplete({
      projectId,
      mediaId,
      uploadedAt: new Date(),
      uploadHttpStatus: 200,
    });

    const media = await prisma.media.findUnique({
      where: { projectId_id: { projectId, id: mediaId } },
    });
    expect(media?.uploadHttpStatus).toBe(200);
  });

  it("allows idempotent successful upload completion", async () => {
    const dataset = await createDataset();
    const { mediaId } = await requestUploadUrl({ datasetId: dataset.id });
    await caller.datasets.markItemMediaUploadComplete({
      projectId,
      mediaId,
      uploadedAt: new Date(),
      uploadHttpStatus: 200,
    });

    await expect(
      caller.datasets.markItemMediaUploadComplete({
        projectId,
        mediaId,
        uploadedAt: new Date(),
        uploadHttpStatus: 200,
      }),
    ).resolves.toEqual({ success: true });

    const media = await prisma.media.findUnique({
      where: { projectId_id: { projectId, id: mediaId } },
    });
    expect(media?.uploadHttpStatus).toBe(200);
  });

  // datasets:CUD must not be usable to overwrite an already-successful upload
  // (e.g. flip a trace media reference to a failed status).
  it("rejects marking an already-completed upload", async () => {
    const dataset = await createDataset();
    const { mediaId } = await requestUploadUrl({ datasetId: dataset.id });
    await caller.datasets.markItemMediaUploadComplete({
      projectId,
      mediaId,
      uploadedAt: new Date(),
      uploadHttpStatus: 200,
    });

    await expect(
      caller.datasets.markItemMediaUploadComplete({
        projectId,
        mediaId,
        uploadedAt: new Date(),
        uploadHttpStatus: 500,
        uploadHttpError: "tampering",
      }),
    ).rejects.toThrow(/already has a completed upload/);

    const media = await prisma.media.findUnique({
      where: { projectId_id: { projectId, id: mediaId } },
    });
    expect(media?.uploadHttpStatus).toBe(200);
  });

  it("claims the pending association when the item is written", async () => {
    const dataset = await createDataset();
    const datasetItemId = v4();
    const { mediaId } = await requestUploadUrl({
      datasetId: dataset.id,
      datasetItemId,
    });
    await caller.datasets.markItemMediaUploadComplete({
      projectId,
      mediaId,
      uploadedAt: new Date(),
      uploadHttpStatus: 200,
    });

    // Pending row exists before the item is written.
    await expect(
      prisma.datasetItemMedia.count({
        where: { projectId, mediaId, datasetItemValidFrom: null },
      }),
    ).resolves.toBe(1);

    const referenceString = `@@@langfuseMedia:type=image/png|id=${mediaId}|source=bytes@@@`;
    const result = await createManyDatasetItems({
      projectId,
      items: [
        {
          id: datasetItemId,
          datasetId: dataset.id,
          input: { image: referenceString },
        },
      ],
    });
    expect(result.success).toBe(true);

    // The pending row is consumed and a claimed row (validFrom + jsonPath set)
    // is written from the item JSON.
    await expect(
      prisma.datasetItemMedia.count({
        where: { projectId, mediaId, datasetItemValidFrom: null },
      }),
    ).resolves.toBe(0);
    const claimed = await prisma.datasetItemMedia.findFirst({
      where: { projectId, mediaId, datasetItemId },
    });
    expect(claimed).toMatchObject({
      datasetItemId,
      field: "input",
      jsonPath: "$['image']",
      referenceString,
    });
    expect(claimed?.datasetItemValidFrom).toEqual(expect.any(Date));
  });

  it("resolves a saved dataset item's media from the table", async () => {
    const media = await createMediaRow();
    const { datasetItemId } = await createDatasetWithItem({
      image: media.referenceString,
    });

    const references = await caller.datasets.itemMediaByItemId({
      projectId,
      datasetItemId,
    });

    expect(references).toEqual([
      expect.objectContaining({
        field: "input",
        jsonPath: "$['image']",
        media: expect.objectContaining({ mediaId: media.mediaId }),
      }),
    ]);
  });

  it("keeps saved media the storage provider cannot link, without a URL", async () => {
    const media = await createMediaRow();
    const { datasetItemId } = await createDatasetWithItem({
      image: media.referenceString,
    });
    await prisma.media.update({
      where: { projectId_id: { projectId, id: media.mediaId } },
      data: { contentType: "application/json" },
    });

    storage.canOverrideResponseHeaders = false;
    try {
      const references = await caller.datasets.itemMediaByItemId({
        projectId,
        datasetItemId,
      });
      const item = await getDatasetItemForApi({ projectId, datasetItemId });

      expect(references).toEqual([
        expect.objectContaining({
          media: expect.objectContaining({ mediaId: media.mediaId, url: null }),
        }),
      ]);
      expect(item.mediaReferences).toEqual([]);
    } finally {
      storage.canOverrideResponseHeaders = true;
    }
  });

  it("resolves saved media for the exact viewed version", async () => {
    const oldMedia = await createMediaRow();
    const newMedia = await createMediaRow();
    const dataset = await prisma.dataset.create({
      data: { id: v4(), name: v4(), projectId },
    });
    const datasetItemId = v4();
    const oldValidFrom = new Date("2023-01-01T00:00:00.000Z");
    const newValidFrom = new Date("2023-02-01T00:00:00.000Z");

    // Two versions of the same item, each with its own linked media.
    await prisma.datasetItemMedia.createMany({
      data: [oldValidFrom, newValidFrom].map((validFrom, i) => ({
        projectId,
        datasetId: dataset.id,
        datasetItemId,
        datasetItemValidFrom: validFrom,
        mediaId: i === 0 ? oldMedia.mediaId : newMedia.mediaId,
        field: "input",
        jsonPath: "$['image']",
        referenceString:
          i === 0 ? oldMedia.referenceString : newMedia.referenceString,
      })),
    });

    // The historical version resolves its own media, not the latest.
    await expect(
      caller.datasets.itemMediaByItemId({
        projectId,
        datasetItemId,
        datasetItemValidFrom: oldValidFrom,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        referenceString: oldMedia.referenceString,
        media: expect.objectContaining({ mediaId: oldMedia.mediaId }),
      }),
    ]);

    await expect(
      caller.datasets.itemMediaByItemId({
        projectId,
        datasetItemId,
        datasetItemValidFrom: newValidFrom,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        referenceString: newMedia.referenceString,
        media: expect.objectContaining({ mediaId: newMedia.mediaId }),
      }),
    ]);
  });

  it("links media for items copied by duplicateDataset", async () => {
    const media = await createMediaRow();
    const dataset = await prisma.dataset.create({
      data: { id: v4(), name: v4(), projectId },
    });
    const sourceItem = await createDatasetItem({
      projectId,
      datasetId: dataset.id,
      input: { image: media.referenceString },
    });
    if (!sourceItem.success) throw new Error(sourceItem.message);

    const { id: duplicateDatasetId } = await caller.datasets.duplicateDataset({
      projectId,
      datasetId: dataset.id,
    });

    // The duplicate's item has a fresh id/validFrom; it must own its own
    // dataset_item_media rows so the reference resolves even if the source
    // dataset is later deleted.
    const duplicatedItem = await prisma.datasetItem.findFirstOrThrow({
      where: { projectId, datasetId: duplicateDatasetId },
    });
    expect(duplicatedItem.id).not.toBe(sourceItem.datasetItem.id);

    await expect(
      caller.datasets.itemMediaByItemId({
        projectId,
        datasetItemId: duplicatedItem.id,
        datasetItemValidFrom: duplicatedItem.validFrom,
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        field: "input",
        jsonPath: "$['image']",
        referenceString: media.referenceString,
        media: expect.objectContaining({ mediaId: media.mediaId }),
      }),
    ]);
  });

  it("fails to duplicate when a copied item references missing media", async () => {
    const media = await createMediaRow();
    const dataset = await prisma.dataset.create({
      data: { id: v4(), name: v4(), projectId },
    });
    const sourceItem = await createDatasetItem({
      projectId,
      datasetId: dataset.id,
      input: { image: media.referenceString },
    });
    if (!sourceItem.success) throw new Error(sourceItem.message);

    // Media is deleted after the item was created (e.g. retention); the item
    // JSON still carries the reference string. dataset_item_media has no FK to
    // media, so the duplicate must validate and fail rather than orphan-link.
    await prisma.media.delete({
      where: { projectId_id: { projectId, id: media.mediaId } },
    });

    await expect(
      caller.datasets.duplicateDataset({ projectId, datasetId: dataset.id }),
    ).rejects.toThrow(/unknown media/);
  });
});
