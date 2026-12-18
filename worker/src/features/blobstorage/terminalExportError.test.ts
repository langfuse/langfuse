import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  dispatchProjectNotification: vi.fn(async () => {}),
  env: {
    NEXTAUTH_URL: undefined as string | undefined,
    LANGFUSE_BLOB_STORAGE_FAILURE_NOTIFICATION_COOLDOWN_HOURS: 24,
  },
}));

vi.mock("@langfuse/shared/src/db", () => ({
  Prisma: {},
  prisma: {
    blobStorageIntegration: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      findUnique: vi.fn(async () => ({ bucketName: "my-bucket" })),
    },
    project: { findUnique: vi.fn(async () => ({ name: "My Project" })) },
  },
}));

vi.mock("@langfuse/shared/src/server", () => ({
  // Base-path handling is tested in shared; here we only check the link goes
  // through buildProductUrl rather than raw NEXTAUTH_URL.
  buildProductUrl: (path: string) => `https://example.com/langfuse${path}`,
  dispatchProjectNotification: h.dispatchProjectNotification,
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  recordIncrement: vi.fn(),
}));

vi.mock("../../env", () => ({ env: h.env }));

import { notifyBlobStorageExportFailed } from "./terminalExportError";

describe("notifyBlobStorageExportFailed", () => {
  beforeEach(() => {
    h.dispatchProjectNotification.mockClear();
    h.env.NEXTAUTH_URL = undefined;
  });

  it("builds the settings link from the product base URL", async () => {
    h.env.NEXTAUTH_URL = "https://example.com/langfuse/api/auth";

    await notifyBlobStorageExportFailed("project-1");

    expect(h.dispatchProjectNotification).toHaveBeenCalledWith({
      projectId: "project-1",
      event: expect.objectContaining({
        eventType: "blob-export-failed",
        url: "https://example.com/langfuse/project/project-1/settings/integrations/blobstorage",
      }),
    });
  });

  it("omits the link when NEXTAUTH_URL is unset", async () => {
    await notifyBlobStorageExportFailed("project-1");

    expect(h.dispatchProjectNotification).toHaveBeenCalledWith({
      projectId: "project-1",
      event: expect.objectContaining({ url: undefined }),
    });
  });
});
