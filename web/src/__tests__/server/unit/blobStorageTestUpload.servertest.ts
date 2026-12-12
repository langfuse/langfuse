import { afterEach, describe, expect, it, vi } from "vitest";
import { StorageServiceFactory } from "@langfuse/shared/src/server";
import { CrossAccountRoleError } from "@langfuse/shared/src/server/ee/customerRoleAuth/customerRoleCredentials";
import { encrypt } from "@langfuse/shared/encryption";
import {
  BlobStorageIntegrationType,
  GCS_USE_DEFAULT_CREDENTIALS,
  InvalidRequestError,
  StorageIntegrationAuthType,
} from "@langfuse/shared";
import { runBlobStorageTestUpload } from "@/src/features/blobstorage-integration/testUpload";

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

const fakeStorage = ({
  upload = async () => ({ signedUrl: "https://signed" }),
  deleteFiles = async () => {},
}: {
  upload?: () => Promise<unknown>;
  deleteFiles?: () => Promise<void>;
} = {}) =>
  vi.spyOn(StorageServiceFactory, "getInstance").mockReturnValue({
    uploadWithSignedUrl: upload,
    uploadFile: upload,
    deleteFiles,
  } as unknown as ReturnType<typeof StorageServiceFactory.getInstance>);

const run = (
  overrides: Partial<Parameters<typeof runBlobStorageTestUpload>[0]> = {},
) =>
  runBlobStorageTestUpload({
    projectId: "project-1",
    orgId: "org-1",
    config,
    stored: null,
    ...overrides,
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
      label: "provider 5xx",
      error: sdkError("InternalError", 500),
      outcome: "transient",
    },
    {
      label: "cross-account role",
      error: new Error("Failed to upload file to S3", {
        cause: new CrossAccountRoleError("sts down"),
      }),
      outcome: "transient",
    },
    {
      label: "role trust policy without external ID",
      error: new Error("Failed to upload file to S3", {
        cause: new InvalidRequestError("trust policy lacks the external ID"),
      }),
      outcome: "customer_fault",
    },
  ])("classifies $label as $outcome", async ({ error, outcome }) => {
    fakeStorage({ upload: () => Promise.reject(error) });

    const result = await run();

    expect(result.outcome).toBe(outcome);
  });

  it("refuses to fall back to the deployment's own credentials", async () => {
    const getInstance = fakeStorage();

    const result = await run({
      config: {
        ...config,
        type: BlobStorageIntegrationType.AZURE_BLOB_STORAGE,
        secretAccessKey: null,
      },
    });

    expect(result).toMatchObject({
      outcome: "customer_fault",
      reason: "invalid_config",
    });
    expect(getInstance).not.toHaveBeenCalled();
  });

  it("never reads a GCS secret as a key file path", async () => {
    const getInstance = fakeStorage();

    const result = await run({
      config: {
        ...config,
        type: BlobStorageIntegrationType.GOOGLE_CLOUD_STORAGE,
        secretAccessKey: "/var/run/secrets/gcp/key.json",
      },
    });

    expect(result).toMatchObject({
      outcome: "customer_fault",
      reason: "credentials",
    });
    expect(getInstance).not.toHaveBeenCalled();
  });

  it("reuses the stored secret when the GCS sentinel is sent for S3", async () => {
    const getInstance = fakeStorage();

    await run({
      config: { ...config, secretAccessKey: GCS_USE_DEFAULT_CREDENTIALS },
      stored: {
        ...config,
        secretAccessKey: encrypt("stored-secret"),
        externalId: null,
      },
    });

    expect(getInstance.mock.calls[0]?.[0].credentials).toMatchObject({
      secretAccessKey: "stored-secret",
    });
  });

  it("succeeds when the upload lands but the delete hangs", async () => {
    fakeStorage({ deleteFiles: () => new Promise<void>(() => {}) });

    const result = await run({ timeoutMs: 20 });

    expect(result.outcome).toBe("success");
  });

  it("treats a hung upload as transient once the timeout passes", async () => {
    fakeStorage({ upload: () => new Promise<never>(() => {}) });

    const result = await run({ timeoutMs: 20 });

    expect(result).toMatchObject({
      outcome: "transient",
      error: { name: "BlobStorageTestUploadTimeoutError" },
    });
  });
});
