import { createHash, randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import {
  makeAPICall,
  makeZodVerifiedAPICall,
} from "@/src/__tests__/test-utils";
import { env } from "@/src/env.mjs";
import { getItemMediaUploadHeaders } from "@/src/features/datasets/server/dataset-router";
import {
  createMediaUploadUrl,
  createMediaUploadUrlsBatch,
  updateMediaUploadStatus,
} from "@/src/features/media/server/mediaService";
import {
  GetMediaUploadUrlQuerySchema,
  GetMediaUploadUrlsBatchResponseSchema,
  MAX_MEDIA_BATCH_SIZE,
} from "@/src/features/media/validation";

const endpoint = "/api/public/media/batch";
const bytes = readFileSync(path.join(__dirname, "../static/langfuse-logo.png"));
const image = {
  contentType: "image/png",
  contentLength: bytes.length,
  sha256Hash: createHash("sha256").update(bytes).digest("base64"),
};
const trace = { ...image, traceId: randomUUID(), field: "input" };

function postBatch(items: unknown[], auth: string) {
  return makeZodVerifiedAPICall(
    GetMediaUploadUrlsBatchResponseSchema,
    "POST",
    endpoint,
    { items },
    auth,
    201,
  );
}

describe("Batch media upload URLs", () => {
  it("retries a changed storage target signed through the single upload API", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const body = GetMediaUploadUrlQuerySchema.parse(trace);
    const { mediaId } = await createMediaUploadUrl({ projectId, body });
    await updateMediaUploadStatus({
      projectId,
      mediaId,
      body: { uploadedAt: new Date(), uploadHttpStatus: 200 },
    });

    const changed = GetMediaUploadUrlQuerySchema.parse({
      ...trace,
      contentType: "image/jpeg",
    });
    await createMediaUploadUrl({ projectId, body: changed });
    const { results } = await createMediaUploadUrlsBatch({
      projectId,
      items: [changed],
    });
    expect(results).toEqual([{ mediaId, uploadUrl: expect.any(String) }]);
  });

  it("signs once per asset, preserves every association on retries, and isolates projects", async () => {
    const { projectId, auth } = await createOrgProjectAndApiKey();
    const otherProject = await createOrgProjectAndApiKey();
    const dataset = await prisma.dataset.create({
      data: { projectId, name: randomUUID() },
    });
    const observationIds = ["first", "second", "third"];
    const observations = observationIds.map((observationId) => ({
      ...trace,
      observationId,
    }));
    const datasetItem = {
      ...image,
      datasetId: dataset.id,
      datasetItemId: randomUUID(),
      field: "expectedOutput",
    };
    const secondAsset = {
      ...trace,
      sha256Hash: createHash("sha256").update("another asset").digest("base64"),
    };
    const items = [
      observations[0],
      secondAsset,
      ...observations.slice(1),
      trace,
      datasetItem,
      datasetItem,
    ];
    const first = await postBatch(items, auth);
    const [firstResult, secondResult] = first.body.results;
    const { mediaId, uploadUrl } = firstResult;
    expect(uploadUrl).toEqual(expect.any(String));
    expect(secondResult.mediaId).not.toBe(mediaId);
    expect(secondResult.uploadUrl).toEqual(expect.any(String));
    const reused = { mediaId, uploadUrl: null };
    expect(first.body.results).toEqual([
      firstResult,
      secondResult,
      reused,
      reused,
      reused,
      reused,
      reused,
    ]);
    const where = { projectId, mediaId };
    const linkedObservations = () =>
      prisma.observationMedia.findMany({
        where: { ...where, traceId: trace.traceId, field: trace.field },
        select: { observationId: true },
        orderBy: { observationId: "asc" },
      });
    expect(
      (await linkedObservations()).map((row) => row.observationId),
    ).toEqual(observationIds);
    expect(
      await prisma.media.count({
        where: { projectId, sha256Hash: image.sha256Hash },
      }),
    ).toBe(1);

    const put = await fetch(uploadUrl!, {
      method: "PUT",
      headers: {
        "Content-Type": image.contentType,
        ...getItemMediaUploadHeaders({
          sha256Hash: image.sha256Hash,
          uploadUrl,
        }),
      } as HeadersInit,
      body: bytes as BodyInit,
    });
    expect([200, 201]).toContain(put.status);
    const patch = await makeAPICall(
      "PATCH",
      `/api/public/media/${mediaId}`,
      { uploadedAt: new Date().toISOString(), uploadHttpStatus: put.status },
      auth,
    );
    expect(patch.status).toBe(200);

    const retry = await postBatch(
      [...items, { ...trace, observationId: "fourth" }],
      auth,
    );
    expect(retry.body.results).toEqual([
      reused,
      { mediaId: secondResult.mediaId, uploadUrl: expect.any(String) },
      reused,
      reused,
      reused,
      reused,
      reused,
      reused,
    ]);
    expect(await prisma.media.count({ where: { projectId } })).toBe(2);
    expect(
      (await linkedObservations()).map((row) => row.observationId),
    ).toEqual([...observationIds, "fourth"].sort());
    expect(
      await prisma.traceMedia.count({
        where: { ...where, traceId: trace.traceId, field: trace.field },
      }),
    ).toBe(1);
    expect(
      await prisma.datasetItemMedia.count({
        where: {
          ...where,
          datasetId: dataset.id,
          datasetItemId: datasetItem.datasetItemId,
          field: "expectedOutput",
          datasetItemValidFrom: null,
          jsonPath: null,
          referenceString: null,
        },
      }),
    ).toBe(1);

    const otherTrace = { ...trace, traceId: randomUUID() };
    const other = await postBatch([otherTrace], otherProject.auth);
    expect(other.body.results).toEqual([
      { mediaId, uploadUrl: expect.any(String) },
    ]);
    const links = await prisma.traceMedia.findMany({
      where: {
        traceId: otherTrace.traceId,
        mediaId,
        projectId: { in: [projectId, otherProject.projectId] },
      },
      select: { projectId: true },
    });
    expect(links).toEqual([{ projectId: otherProject.projectId }]);

    const changedType = { ...trace, contentType: "image/jpeg" };
    await postBatch([changedType], auth);
    const retryChangedType = await postBatch([changedType], auth);
    expect(retryChangedType.body.results).toEqual([
      { mediaId, uploadUrl: expect.any(String) },
    ]);
  }, 20_000);

  describe("preflight validation", () => {
    let project: Awaited<ReturnType<typeof createOrgProjectAndApiKey>>;
    let foreignDatasetId: string;
    beforeEach(async () => {
      project = await createOrgProjectAndApiKey();
      const foreign = await createOrgProjectAndApiKey();
      const dataset = await prisma.dataset.create({
        data: { projectId: foreign.projectId, name: randomUUID() },
      });
      foreignDatasetId = dataset.id;
    });

    it.each([false, true])(
      "rejects a truncated ID collision before writing media (existing row: %s)",
      async (persistOriginal) => {
        const collidingHash =
          image.sha256Hash.slice(0, 22) +
          (image.sha256Hash[22] === "A" ? "B" : "A") +
          image.sha256Hash.slice(23);
        const unrelated = {
          ...trace,
          sha256Hash: createHash("sha256").update("unrelated").digest("base64"),
        };
        if (persistOriginal) await postBatch([trace], project.auth);

        const response = await makeAPICall(
          "POST",
          endpoint,
          {
            items: [
              persistOriginal ? unrelated : trace,
              { ...trace, sha256Hash: collidingHash },
            ],
          },
          project.auth,
        );
        expect(response.status).toBe(500);
        const where = { projectId: project.projectId };
        const media = await prisma.media.findMany({
          where,
          select: { sha256Hash: true },
        });
        expect(media).toEqual(
          persistOriginal ? [{ sha256Hash: image.sha256Hash }] : [],
        );
        expect(await prisma.traceMedia.count({ where })).toBe(
          persistOriginal ? 1 : 0,
        );
      },
    );

    it.each([
      { name: "empty batch", items: () => [], status: 400 },
      {
        name: "too many items",
        items: () =>
          Array.from({ length: MAX_MEDIA_BATCH_SIZE + 1 }, () => trace),
        status: 400,
      },
      { name: "missing context", items: () => [trace, image], status: 400 },
      {
        name: "oversized asset",
        items: () => [
          trace,
          {
            ...trace,
            sha256Hash: createHash("sha256")
              .update("oversize")
              .digest("base64"),
            contentLength: env.LANGFUSE_S3_MEDIA_MAX_CONTENT_LENGTH + 1,
          },
        ],
        status: 400,
      },
      {
        name: "conflicting content type",
        items: () => [trace, { ...trace, contentType: "image/jpeg" }],
        status: 400,
      },
      {
        name: "conflicting length",
        items: () => [
          trace,
          { ...trace, contentLength: image.contentLength + 1 },
        ],
        status: 400,
      },
      {
        name: "unknown dataset",
        items: () => [
          trace,
          {
            ...image,
            datasetId: randomUUID(),
            datasetItemId: randomUUID(),
            field: "input",
          },
        ],
        status: 404,
      },
      {
        name: "foreign dataset",
        items: () => [
          trace,
          {
            ...image,
            datasetId: foreignDatasetId,
            datasetItemId: randomUUID(),
            field: "input",
          },
        ],
        status: 404,
      },
    ])(
      "rejects $name before writing any records",
      async ({ items, status }) => {
        const response = await makeAPICall(
          "POST",
          endpoint,
          { items: items() },
          project.auth,
        );
        expect(response.status).toBe(status);
        const where = { projectId: project.projectId };
        expect(
          await Promise.all([
            prisma.media.count({ where }),
            prisma.traceMedia.count({ where }),
            prisma.observationMedia.count({ where }),
            prisma.datasetItemMedia.count({ where }),
          ]),
        ).toEqual([0, 0, 0, 0]);
      },
    );

    it("rejects invalid credentials", async () => {
      const response = await makeAPICall(
        "POST",
        endpoint,
        { items: [trace] },
        "Basic aW52YWxpZDppbnZhbGlk",
      );
      expect(response.status).toBe(401);
    });
  });
});
