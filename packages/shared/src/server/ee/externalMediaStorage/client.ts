import { type ExternalMediaStorageIntegration } from "@prisma/client";
import { prisma } from "../../../db";
import { decrypt } from "../../../encryption/encryption";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { isS3KeyWithinPrefix, parseS3Uri } from "../../../utils/s3Uri";
import {
  StorageServiceFactory,
  storageKeys,
} from "../../services/StorageService";
import {
  externalMediaStorageEndpointConnectionValidationOptions,
  validateExternalMediaStorageEndpoint,
} from "../externalMediaStorageEndpointValidation/externalMediaStorageEndpointValidation";
import {
  getCrossAccountRoleArn,
  getStorageRoleCredentialsProvider,
} from "../storageRoleAuth/storageRoleCredentials";
import { buildStorageReadSessionPolicy } from "../storageRoleAuth/storageSessionPolicy";
import { hasExternalMediaStorageAccess } from "./access";

type Integration = ExternalMediaStorageIntegration & {
  project: { orgId: string };
};

export function isExternalMediaKeyWithinPrefix(
  key: string,
  prefix: string | null,
) {
  const normalizedPrefix = prefix?.trim().replace(/\/+$/, "");
  // HTTP clients may normalize dot segments when following the signed URL.
  if (key.split("/").some((segment) => segment === "." || segment === "..")) {
    return false;
  }
  return !normalizedPrefix || isS3KeyWithinPrefix(key, normalizedPrefix);
}

export function assertExternalMediaStorageRoleAuthAvailable() {
  if (!getCrossAccountRoleArn()) {
    throw new InvalidRequestError(
      "IAM role auth is not available on this Langfuse deployment",
    );
  }
}

function getCredentials(integration: Integration) {
  if (integration.authType === "ROLE_ARN") {
    assertExternalMediaStorageRoleAuthAvailable();
    if (!integration.roleArn || !integration.externalId) {
      throw new InvalidRequestError("The IAM role is not configured");
    }
    const provider = getStorageRoleCredentialsProvider({
      cacheKey: `external-media-storage:${integration.projectId}`,
      version: integration.updatedAt.toISOString(),
      roleArn: integration.roleArn,
      externalId: decrypt(integration.externalId),
      projectId: integration.projectId,
      orgId: integration.project.orgId,
      sessionPolicy: buildStorageReadSessionPolicy({
        roleArn: integration.roleArn,
        bucketName: integration.bucketName,
        prefix: integration.prefix,
        region: integration.region,
      }),
    });
    return { type: "role" as const, provider };
  }

  if (!integration.accessKeyId || !integration.secretAccessKey) {
    throw new InvalidRequestError(
      "External media storage access keys are not configured",
    );
  }
  return storageKeys(
    integration.accessKeyId,
    decrypt(integration.secretAccessKey),
  );
}

export function createExternalMediaStorageClient(integration: Integration) {
  return StorageServiceFactory.getInstance({
    credentials: getCredentials(integration),
    bucketName: integration.bucketName,
    endpoint: integration.endpoint ?? undefined,
    region: integration.region,
    forcePathStyle: integration.forcePathStyle,
    useAzureBlob: false,
    useGoogleCloudStorage: false,
    useOCIObjectStorage: false,
    googleCloudCredentials: undefined,
    awsSse: undefined,
    awsSseKmsKeyId: undefined,
    externalEndpoint: undefined,
    connectionValidation:
      externalMediaStorageEndpointConnectionValidationOptions(integration),
  });
}

/** A project has at most one integration. Share its lookup within one evaluation. */
export function createExternalMediaObjectResolver(projectId: string) {
  async function getIntegration() {
    const integration = await prisma.externalMediaStorageIntegration.findUnique(
      {
        where: { projectId },
        include: { project: { select: { orgId: true, organization: true } } },
      },
    );
    return integration &&
      hasExternalMediaStorageAccess(integration.project.organization)
      ? integration
      : null;
  }
  let integrationPromise: ReturnType<typeof getIntegration> | undefined;

  // Validate the endpoint and build the client once per evaluation instead of
  // once per referenced object.
  const storages = new WeakMap<
    Integration,
    Promise<ReturnType<typeof createExternalMediaStorageClient>>
  >();
  function getStorage(integration: Integration) {
    let storage = storages.get(integration);
    if (!storage) {
      storage = (async () => {
        if (integration.endpoint) {
          await validateExternalMediaStorageEndpoint(integration.endpoint);
        }
        return createExternalMediaStorageClient(integration);
      })();
      storages.set(integration, storage);
    }
    return storage;
  }

  return async ({ uri, ttlSeconds }: { uri: string; ttlSeconds: number }) => {
    const parsed = parseS3Uri(uri);
    if (!parsed) return null;
    if (!integrationPromise) {
      integrationPromise = getIntegration();
    }
    const integration = await integrationPromise;
    if (
      !integration ||
      integration.bucketName !== parsed.bucket ||
      !isExternalMediaKeyWithinPrefix(parsed.key, integration.prefix)
    ) {
      return null;
    }
    const storage = await getStorage(integration);
    const [url, contentLength] = await Promise.all([
      storage.getSignedUrl(parsed.key, ttlSeconds, true),
      storage.getObjectContentLength(parsed.key),
    ]);
    return {
      url,
      contentLength,
      downloadBytes: (maxBytes: number) =>
        storage.downloadBytes(parsed.key, maxBytes),
    };
  };
}
