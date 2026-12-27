import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { prisma, type BlobStorageIntegration } from "@langfuse/shared/src/db";
import { type NextApiRequest, type NextApiResponse } from "next";
import {
  CreateBlobStorageIntegrationRequest,
  toInternalExportSource,
  toPublicExportFieldGroups,
  toPublicExportSource,
  type BlobStorageIntegrationResponseType,
} from "@/src/features/public-api/types/blob-storage-integrations";
import {
  LangfuseNotFoundError,
  TRACE_EXPORT_FIELD_GROUPS,
  type ExportFieldGroup,
} from "@langfuse/shared";
import {
  canPlanUseStorageRoleAuth,
  getStorageRoleAuthAvailability,
} from "@/src/ee/features/storage-role-auth/server/storageRoleAuthEntitlement";
import {
  toBlobStorageExportResponseBase,
  toPublicApiStorageData,
} from "@/src/features/public-api/server/blobStorageExport";
import {
  upsertBlobStorageIntegration,
  withProjectExportSource,
} from "@/src/features/blobstorage-integration/service";
import { resolveExportSource } from "@/src/features/analytics-integrations/server/exportSource";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";
import { authorizeBlobStorageRequest } from "@/src/features/blobstorage-integration/authorizeBlobStorageRequest";

function toBlobStorageIntegrationResponse(
  integration: BlobStorageIntegration,
  projectId: string,
  crossAccountRoleArn: string | null,
): BlobStorageIntegrationResponseType {
  return {
    ...toBlobStorageExportResponseBase(integration, crossAccountRoleArn),
    // The public API identifies a project integration by its project id.
    id: projectId,
    projectId,
    exportSource: toPublicExportSource(
      withProjectExportSource(integration).exportSource,
    ),
    exportFieldGroups: toPublicExportFieldGroups(integration.exportFieldGroups),
  };
}

export default withMiddlewares({
  GET: handleGetBlobStorageIntegrations,
  PUT: handleUpsertBlobStorageIntegration,
});

async function handleGetBlobStorageIntegrations(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const scope = await authorizeBlobStorageRequest(req, res, {
    action: "projects:read",
    requireEntitlement: false,
  });
  if (!scope) return;

  // Get all projects for the organization
  const projects = await prisma.project.findMany({
    where: { orgId: scope.orgId },
    select: { id: true },
  });

  // Get all blob storage integrations for these projects
  const integrations = await prisma.blobStorageIntegration.findMany({
    where: {
      projectId: { in: projects.map((p) => p.id) },
    },
  });

  const { crossAccountRoleArn } = getStorageRoleAuthAvailability(scope.plan);
  // Rows matched by project id always have one; the check narrows the type.
  const responseData = integrations.flatMap((integration) =>
    integration.projectId
      ? [
          toBlobStorageIntegrationResponse(
            integration,
            integration.projectId,
            crossAccountRoleArn,
          ),
        ]
      : [],
  );

  return res.status(200).json({
    data: responseData,
  });
}

async function handleUpsertBlobStorageIntegration(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const scope = await authorizeBlobStorageRequest(req, res, {
    action: "organization:update",
  });
  if (!scope) return;

  // Validate request body
  const validatedData = CreateBlobStorageIntegrationRequest.parse(req.body);

  // Check if the project exists and belongs to the organization
  const project = await prisma.project.findUnique({
    where: { id: validatedData.projectId },
    select: { id: true, orgId: true, createdAt: true },
  });
  if (!project || project.orgId !== scope.orgId) {
    throw new LangfuseNotFoundError("Project not found");
  }

  const internalExportSource =
    validatedData.exportSource != null
      ? toInternalExportSource(validatedData.exportSource)
      : undefined;

  // Feeds both write-time gates: the legacy upsert gate needs the row's
  // createdAt when exportSource is provided; the enriched gate needs the
  // persisted exportSource when it is omitted (partial PUT), so a stale
  // enriched value is rejected.
  const existingIntegration = await prisma.blobStorageIntegration.findUnique({
    where: { projectId: validatedData.projectId },
    select: {
      createdAt: true,
      exportSource: true,
      exportFieldGroups: true,
      authType: true,
      roleArn: true,
    },
  });

  // Explicit sources must pass every check; an omitted source keeps the
  // persisted one, capability-checked only, and a create falls back to the
  // shared default. Same call the tRPC routers make, so a PUT and a settings
  // save agree. See export-source-policy.ts.
  const createExportSource = await resolveExportSource({
    db: prisma,
    projectId: validatedData.projectId,
    // Already loaded above for the org-ownership check; reuse it rather than
    // making the helper re-read the same row.
    projectCreatedAt: project.createdAt,
    requestedExportSource: internalExportSource,
    existingIntegration:
      existingIntegration && withProjectExportSource(existingIntegration),
  });

  // Trace groups are set in the UI only; keep them when the API replaces the
  // public groups.
  const storedTraceFieldGroups = (
    existingIntegration?.exportFieldGroups ?? []
  ).filter((group): group is ExportFieldGroup =>
    (TRACE_EXPORT_FIELD_GROUPS as readonly string[]).includes(group),
  );

  const integration = await upsertBlobStorageIntegration({
    prisma,
    owner: {
      scope: "PROJECT",
      projectId: validatedData.projectId,
      createExportSource,
    },
    canUseRoleAuth: canPlanUseStorageRoleAuth(scope.plan),
    audit: {
      actor: {
        apiKeyId: scope.apiKeyId,
        orgId: scope.orgId,
        projectId: validatedData.projectId,
      },
      request: getAuditRequestContext(req.headers, req.socket.remoteAddress),
    },
    data: {
      ...toPublicApiStorageData(validatedData, existingIntegration),
      exportSource: internalExportSource,
      exportFieldGroups: validatedData.exportFieldGroups
        ? [...validatedData.exportFieldGroups, ...storedTraceFieldGroups]
        : undefined,
    },
  });

  const responseData = toBlobStorageIntegrationResponse(
    integration,
    validatedData.projectId,
    getStorageRoleAuthAvailability(scope.plan).crossAccountRoleArn,
  );

  return res.status(200).json(responseData);
}
