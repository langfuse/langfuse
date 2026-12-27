import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { prisma } from "@langfuse/shared/src/db";
import { type NextApiRequest, type NextApiResponse } from "next";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";
import { deleteBlobStorageIntegration } from "@/src/features/blobstorage-integration/service";
import { InvalidRequestError, LangfuseNotFoundError } from "@langfuse/shared";
import type { BlobStorageIntegrationStatusResponseType } from "@/src/features/public-api/types/blob-storage-integrations";
import { deriveSyncStatus } from "@/src/features/blobstorage-integration/deriveSyncStatus";
import { authorizeBlobStorageRequest } from "@/src/features/blobstorage-integration/authorizeBlobStorageRequest";

export default withMiddlewares({
  GET: handleGetBlobStorageIntegrationStatus,
  DELETE: handleDeleteBlobStorageIntegration,
});

async function handleDeleteBlobStorageIntegration(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const scope = await authorizeBlobStorageRequest(req, res, {
    action: "organization:update",
    requireEntitlement: false,
  });
  if (!scope) return;

  const { id } = req.query;

  if (!id || typeof id !== "string") {
    throw new InvalidRequestError("Invalid integration ID");
  }

  // Check if the integration exists and belongs to a project in the organization
  const integration = await prisma.blobStorageIntegration.findUnique({
    where: { projectId: id },
    include: {
      project: {
        select: { orgId: true },
      },
    },
  });

  if (!integration?.project || integration.project.orgId !== scope.orgId) {
    throw new LangfuseNotFoundError("Blob storage integration not found");
  }

  const deleted = await deleteBlobStorageIntegration({
    prisma,
    owner: { scope: "PROJECT", projectId: id },
    audit: {
      actor: { apiKeyId: scope.apiKeyId, orgId: scope.orgId, projectId: id },
      request: getAuditRequestContext(req.headers, req.socket.remoteAddress),
    },
  });
  if (!deleted) {
    throw new LangfuseNotFoundError("Blob storage integration not found");
  }

  return res.status(200).json({
    message: "Blob storage integration successfully deleted",
  });
}

async function handleGetBlobStorageIntegrationStatus(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const scope = await authorizeBlobStorageRequest(req, res, {
    action: "projects:read",
    requireEntitlement: false,
  });
  if (!scope) return;

  const { id } = req.query;
  if (!id || typeof id !== "string") {
    throw new InvalidRequestError("Invalid integration ID");
  }

  const integration = await prisma.blobStorageIntegration.findUnique({
    where: { projectId: id },
    include: {
      project: {
        select: { orgId: true },
      },
    },
  });

  if (!integration?.project || integration.project.orgId !== scope.orgId) {
    throw new LangfuseNotFoundError("Blob storage integration not found");
  }

  const responseData: BlobStorageIntegrationStatusResponseType = {
    id,
    projectId: id,
    syncStatus: deriveSyncStatus(integration),
    enabled: integration.enabled,
    lastSyncAt: integration.lastSyncAt,
    nextSyncAt: integration.nextSyncAt,
    lastError: integration.lastError,
    lastErrorAt: integration.lastErrorAt,
  };

  return res.status(200).json(responseData);
}
