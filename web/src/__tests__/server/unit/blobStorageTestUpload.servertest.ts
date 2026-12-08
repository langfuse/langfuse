import { afterEach, describe, expect, it, vi } from "vitest";
import { StorageServiceFactory } from "@langfuse/shared/src/server";
import { CrossAccountRoleError } from "@langfuse/shared/src/server/ee/customerRoleAuth/customerRoleCredentials";
import {
  BlobStorageIntegrationType,
  StorageIntegrationAuthType,
} from "@langfuse/shared";
import {
  BlobStorageTestUploadTimeoutError,
  runBlobStorageTestUpload,
} from "@/src/features/blobstorage-integration/testUpload";

const config = {
  type: BlobStorageIntegrationType.S3,
  bucketName: "customer-bucket",
  endpoint: null,
  region: "us-east-1",
  prefix: "",
  forcePathStyle: false,
  authType: StorageIntegrationAuthType.ACCESS_KEYS,
  roleArn: null,
  accessKeyId: "AKIAEXAMPLE",
  secretAccessKey: "secret",
};

// StorageService rethrows SDK errors as `new Error(msg, { cause })`.
const sdkError = (name: string, httpStatusCode: number) =>
  new Error("Failed to upload file to S3", {
    cause: Object.assign(new Error(name), {
      name,
      $metadata: { httpStatusCode },
    }),
  });

const failUploadWith = (upload: () => Promise<never>) =>
  vi.spyOn(StorageServiceFactory, "getInstance").mockReturnValue({
    uploadWithSignedUrl: upload,
    uploadFile: upload,
    deleteFiles: async () => {},
  } as unknown as ReturnType<typeof StorageServiceFactory.getInstance>);

const run = (timeoutMs?: number) =>
  runBlobStorageTestUpload({
    projectId: "project-1",
    orgId: "org-1",
    config,
    stored: null,
    timeoutMs,
  });

describe("runBlobStorageTestUpload", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    {
      label: "dead access key",
      error: sdkError("InvalidAccessKeyId", 403),
      outcome: "customer_fault",
    },
    {
      label: "missing bucket",
      error: sdkError("NoSuchBucket", 404),
      outcome: "customer_fault",
    },
    {
      label: "provider 5xx",
      error: sdkError("InternalError", 500),
      outcome: "transient",
    },
    {
      label: "cross-account role",
      error: new CrossAccountRoleError("sts down"),
      outcome: "transient",
    },
  ])("classifies $label as $outcome", async ({ error, outcome }) => {
    failUploadWith(() => Promise.reject(error));

    const result = await run();

    expect(result.outcome).toBe(outcome);
  });

  it("refuses to fall back to the deployment's own credentials", async () => {
    const getInstance = vi.spyOn(StorageServiceFactory, "getInstance");

    const result = await runBlobStorageTestUpload({
      projectId: "project-1",
      orgId: "org-1",
      config: {
        ...config,
        type: BlobStorageIntegrationType.AZURE_BLOB_STORAGE,
        secretAccessKey: null,
      },
      stored: null,
    });

    expect(result).toMatchObject({
      outcome: "customer_fault",
      reason: "invalid_config",
    });
    expect(getInstance).not.toHaveBeenCalled();
  });

  it("treats a hung upload as transient once the timeout passes", async () => {
    failUploadWith(() => new Promise<never>(() => {}));

    const result = await run(20);

    expect(result).toMatchObject({ outcome: "transient" });
    expect(result.outcome !== "success" && result.error).toBeInstanceOf(
      BlobStorageTestUploadTimeoutError,
    );
  });
});
