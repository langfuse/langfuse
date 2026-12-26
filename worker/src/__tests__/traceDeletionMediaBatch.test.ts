import { randomUUID } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

const { deleteFiles, deleteTraces } = vi.hoisted(() => ({
  deleteFiles: vi.fn(),
  deleteTraces: vi.fn(),
}));

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  commandClickhouse: vi.fn(),
  deleteEventsByTraceIds: vi.fn(),
  deleteObservationsByTraceIds: vi.fn(),
  deleteScoresByTraceIds: vi.fn(),
  deleteTraces,
  getS3MediaStorageClient: () => ({ deleteFiles }),
  queryClickhouse: vi.fn().mockResolvedValue([]),
  removeIngestionEventsFromS3AndDeleteClickhouseRefsForTraces: vi.fn(),
}));

import { env } from "../env";
import { processClickhouseTraceDelete } from "../features/traces/processClickhouseTraceDelete";

// Above the 32,767 bind variables Prisma allows per Postgres statement
const MEDIA_COUNT = 33_000;

describe("trace deletion with many media items", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    env.LANGFUSE_S3_MEDIA_UPLOAD_BUCKET ??= "media";
  });

  it("deletes more media than fit into one statement's bind variables", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const traceId = randomUUID();
    await prisma.$executeRaw`
      INSERT INTO media (id, sha_256_hash, project_id, bucket_path, bucket_name, content_type, content_length)
      SELECT 'media-' || i, lpad(i::text, 44, '0'), ${projectId}, 'path-' || i, 'media', 'image/png', 1
      FROM generate_series(1, ${MEDIA_COUNT}::int) i
    `;
    await prisma.$executeRaw`
      INSERT INTO trace_media (id, project_id, media_id, trace_id, field)
      SELECT gen_random_uuid()::text, ${projectId}, 'media-' || i, ${traceId}, 'input'
      FROM generate_series(1, ${MEDIA_COUNT}::int) i
    `;
    // Without fresh statistics the planner treats the bulk-loaded tables as empty
    await prisma.$executeRaw`ANALYZE media, trace_media`;
    await prisma.datasetItemMedia.create({
      data: {
        projectId,
        mediaId: "media-1",
        datasetId: randomUUID(),
        datasetItemId: randomUUID(),
        field: "input",
      },
    });

    await processClickhouseTraceDelete(projectId, [traceId]);

    expect(deleteFiles.mock.calls.flatMap(([paths]) => paths)).toHaveLength(
      MEDIA_COUNT,
    );
    expect(await prisma.media.count({ where: { projectId } })).toBe(0);
    expect(await prisma.traceMedia.count({ where: { projectId } })).toBe(0);
    expect(await prisma.datasetItemMedia.count({ where: { projectId } })).toBe(
      0,
    );
    expect(deleteTraces).toHaveBeenCalledWith(projectId, [traceId]);
  }, 30_000);
});
