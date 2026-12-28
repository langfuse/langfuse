import { beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "../../../encryption/encryption";
import { createExternalMediaObjectResolver } from "./client";

const mocks = vi.hoisted(() => ({
  cloudRegion: "EU" as string | undefined,
  allowlist: [] as string[],
  findIntegration: vi.fn(),
  getInstance: vi.fn(),
}));

vi.mock("../../../env", async (importOriginal) => {
  const { env } = await importOriginal<typeof import("../../../env")>();
  return {
    env: {
      ...env,
      ENCRYPTION_KEY: "ab".repeat(32),
      LANGFUSE_EE_LICENSE_KEY: undefined,
      get NEXT_PUBLIC_LANGFUSE_CLOUD_REGION() {
        return mocks.cloudRegion;
      },
      get LANGFUSE_EXTERNAL_MEDIA_STORAGE_ORGANIZATION_ID_ALLOWLIST() {
        return mocks.allowlist;
      },
    },
  };
});

vi.mock("../../../db", () => ({
  prisma: {
    externalMediaStorageIntegration: { findUnique: mocks.findIntegration },
  },
}));

vi.mock("../../services/StorageService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/StorageService")>()),
  StorageServiceFactory: { getInstance: mocks.getInstance },
}));

const projectId = "media-project";
const organization = { id: "media-org", cloudConfig: { plan: "Enterprise" } };
const uri = "s3://media-bucket/allowed/image.png";
const request = { uri, ttlSeconds: 120 };

describe("project external media resolver", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.cloudRegion = "EU";
    mocks.allowlist = [];
    const integration = {
      projectId,
      project: { orgId: organization.id, organization },
      bucketName: "media-bucket",
      prefix: "allowed/",
      endpoint: "https://1.1.1.1",
      forcePathStyle: true,
      authType: "ACCESS_KEYS",
      accessKeyId: "test-key",
      secretAccessKey: encrypt("test-secret"),
      region: "us-east-1",
    };
    mocks.findIntegration.mockImplementation(({ where }) =>
      where.projectId === projectId ? integration : null,
    );
  });

  it("signs an attachment and lazily downloads the same key using the validated client", async () => {
    const bytes = Uint8Array.from([1, 2]);
    const storage = {
      getSignedUrl: vi.fn().mockResolvedValue("https://signed.example/image"),
      getObjectContentLength: vi.fn().mockResolvedValue(bytes.length),
      downloadBytes: vi.fn().mockResolvedValue(bytes),
    };
    mocks.getInstance.mockReturnValue(storage);
    const resolve = createExternalMediaObjectResolver(projectId);
    const media = await resolve(request);
    expect(media).toMatchObject({
      url: "https://signed.example/image",
      contentLength: 2,
    });
    expect(mocks.getInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        credentials: {
          type: "keys",
          accessKeyId: "test-key",
          secretAccessKey: "test-secret",
        },
        connectionValidation: expect.objectContaining({
          whitelist: expect.any(Object),
        }),
      }),
    );
    expect(storage.getSignedUrl).toHaveBeenCalledWith(
      "allowed/image.png",
      120,
      true,
    );
    expect(storage.downloadBytes).not.toHaveBeenCalled();
    await expect(media?.downloadBytes(2)).resolves.toEqual(bytes);
    expect(storage.downloadBytes).toHaveBeenCalledWith("allowed/image.png", 2);
    await resolve({ ...request, uri: "s3://media-bucket/allowed/other.png" });
    expect(mocks.findIntegration).toHaveBeenCalledTimes(1);
    expect(mocks.getInstance).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another project", "another-project", uri],
    ["another bucket", projectId, "s3://other-bucket/allowed/image.png"],
    [
      "a sibling prefix",
      projectId,
      "s3://media-bucket/allowed-other/image.png",
    ],
    ["a path traversal", projectId, "s3://media-bucket/allowed/../secret.png"],
  ])(
    "keeps references to %s unresolved",
    async (_reason, project, candidate) => {
      const resolve = createExternalMediaObjectResolver(project);
      await expect(resolve({ ...request, uri: candidate })).resolves.toBeNull();
      expect(mocks.getInstance).not.toHaveBeenCalled();
    },
  );

  it("ignores a Cloud allowlist entry on an unlicensed self-hosted deployment", async () => {
    mocks.cloudRegion = undefined;
    mocks.allowlist = [organization.id];
    await expect(
      createExternalMediaObjectResolver(projectId)(request),
    ).resolves.toBeNull();
    expect(mocks.getInstance).not.toHaveBeenCalled();
  });

  it("rejects a private endpoint before creating a client", async () => {
    const integration = await mocks.findIntegration({ where: { projectId } });
    mocks.findIntegration.mockResolvedValue({
      ...integration,
      endpoint: "https://127.0.0.1",
    });
    await expect(
      createExternalMediaObjectResolver(projectId)(request),
    ).rejects.toMatchObject({
      code: "blocked-ip",
    });
    expect(mocks.getInstance).not.toHaveBeenCalled();
  });
});
