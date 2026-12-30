import { describe, expect, it, vi } from "vitest";
import { prisma } from "@langfuse/shared/src/db";
import { BlobStorageIntegrationType } from "@langfuse/shared";
import { encrypt } from "@langfuse/shared/encryption";
import {
  QueueJobs,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";

const { addBulk } = vi.hoisted(() => ({ addBulk: vi.fn() }));

// The scheduler reads every enabled integration in the shared test database.
// An Enterprise plan keeps it from disabling other tests' integrations.
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  BlobStorageIntegrationProcessingQueue: {
    getInstance: () => ({ addBulk, clean: vi.fn() }),
  },
  getOrganizationPlanServerSide: () => "cloud:enterprise",
}));

import { handleBlobStorageIntegrationSchedule } from "../features/blobstorage/handleBlobStorageIntegrationSchedule";

const destination = {
  type: BlobStorageIntegrationType.S3,
  bucketName: "bucket",
  prefix: "",
  region: "auto",
  forcePathStyle: false,
  accessKeyId: "key",
  secretAccessKey: encrypt("secret"),
  exportFrequency: "hourly",
};

describe("handleBlobStorageIntegrationSchedule", () => {
  it("enqueues enabled project and organization exports and skips disabled ones", async () => {
    const { projectId } = await createOrgProjectAndApiKey();
    const { orgId } = await createOrgProjectAndApiKey();
    const { orgId: disabledOrgId } = await createOrgProjectAndApiKey();
    await prisma.blobStorageIntegration.createMany({
      data: [
        {
          ...destination,
          scope: "PROJECT",
          projectId,
          exportSource: "EVENTS",
          enabled: true,
        },
        { ...destination, scope: "ORGANIZATION", orgId, enabled: true },
        {
          ...destination,
          scope: "ORGANIZATION",
          orgId: disabledOrgId,
          enabled: false,
        },
      ],
    });

    await handleBlobStorageIntegrationSchedule();

    const enqueued = addBulk.mock.calls.flatMap(
      ([jobs]: [{ name: string; data: { payload: unknown } }[]]) =>
        jobs.map((job) => [job.name, job.data.payload]),
    );
    expect(enqueued).toContainEqual([
      QueueJobs.BlobStorageIntegrationProcessingJob,
      { projectId },
    ]);
    expect(enqueued).toContainEqual([
      QueueJobs.BlobStorageIntegrationOrgProcessingJob,
      { orgId },
    ]);
    expect(enqueued).not.toContainEqual([
      QueueJobs.BlobStorageIntegrationOrgProcessingJob,
      { orgId: disabledOrgId },
    ]);
  });
});
