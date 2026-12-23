import { type NextApiRequest, type NextApiResponse } from "next";
import { prisma, type BlobStorageIntegration } from "@langfuse/shared/src/db";
import {
  AUDIT_LOG_EXPORT_ENTITLEMENTS,
  ForbiddenError,
  hasEntitlementBasedOnPlan,
  LangfuseNotFoundError,
  type Plan,
  toAuditLogExportFieldGroups,
} from "@langfuse/shared";
import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { authenticateOrganizationApiRequest } from "@/src/features/public-api/server/authenticateOrganizationApiRequest";
import {
  toBlobStorageExportResponseBase,
  toPublicApiStorageData,
} from "@/src/features/public-api/server/blobStorageExport";
import {
  UpsertAuditLogExportRequest,
  type AuditLogExportResponseType,
} from "@/src/features/public-api/types/audit-log-export";
import {
  deleteBlobStorageIntegration,
  upsertBlobStorageIntegration,
} from "@/src/features/blobstorage-integration/service";
import { deriveSyncStatus } from "@/src/features/blobstorage-integration/deriveSyncStatus";
import {
  canPlanUseStorageRoleAuth,
  getStorageRoleAuthAvailability,
} from "@/src/ee/features/storage-role-auth/server/storageRoleAuthEntitlement";
import { getAuditRequestContext } from "@/src/features/audit-logs/server/getAuditRequestContext";

const NOT_CONFIGURED_MESSAGE =
  "Audit log export is not configured for this organization";

function toAuditLogExportResponse(
  integration: BlobStorageIntegration,
  orgId: string,
  plan: Plan,
): AuditLogExportResponseType {
  return {
    ...toBlobStorageExportResponseBase(
      integration,
      getStorageRoleAuthAvailability(plan).crossAccountRoleArn,
    ),
    id: integration.id,
    orgId,
    exportFieldGroups: toAuditLogExportFieldGroups(
      integration.exportFieldGroups,
    ),
    syncStatus: deriveSyncStatus(integration),
  };
}

// Every method needs the admin API. Reading and deleting skip the audit log
// and blob export entitlements, so an organization that lost them can see why
// its export stopped and remove the credentials.
const authenticate = (req: NextApiRequest, res: NextApiResponse) =>
  authenticateOrganizationApiRequest(req, res, "orgAuditLogExport:CRUD");

export default withMiddlewares({
  GET: async (req, res) => {
    const scope = await authenticate(req, res);
    if (!scope) return;

    const integration = await prisma.blobStorageIntegration.findUnique({
      where: { orgId: scope.orgId },
    });
    if (!integration) throw new LangfuseNotFoundError(NOT_CONFIGURED_MESSAGE);

    return res
      .status(200)
      .json(toAuditLogExportResponse(integration, scope.orgId, scope.plan));
  },

  PUT: async (req, res) => {
    const scope = await authenticate(req, res);
    if (!scope) return;
    for (const entitlement of AUDIT_LOG_EXPORT_ENTITLEMENTS)
      if (!hasEntitlementBasedOnPlan({ plan: scope.plan, entitlement }))
        throw new ForbiddenError(
          `${entitlement} entitlement required for this feature.`,
        );

    const body = UpsertAuditLogExportRequest.parse(req.body);
    const existing = await prisma.blobStorageIntegration.findUnique({
      where: { orgId: scope.orgId },
      select: { authType: true, roleArn: true },
    });

    const integration = await upsertBlobStorageIntegration({
      prisma,
      owner: { scope: "ORGANIZATION", orgId: scope.orgId },
      canUseRoleAuth: canPlanUseStorageRoleAuth(scope.plan),
      audit: {
        actor: { apiKeyId: scope.apiKeyId, orgId: scope.orgId },
        request: getAuditRequestContext(req.headers, req.socket.remoteAddress),
      },
      data: {
        ...toPublicApiStorageData(body, existing),
        // An update without groups keeps the stored ones.
        exportFieldGroups: body.exportFieldGroups ?? undefined,
      },
    });

    return res
      .status(200)
      .json(toAuditLogExportResponse(integration, scope.orgId, scope.plan));
  },

  DELETE: async (req, res) => {
    const scope = await authenticate(req, res);
    if (!scope) return;

    const deleted = await deleteBlobStorageIntegration({
      prisma,
      owner: { scope: "ORGANIZATION", orgId: scope.orgId },
      audit: {
        actor: { apiKeyId: scope.apiKeyId, orgId: scope.orgId },
        request: getAuditRequestContext(req.headers, req.socket.remoteAddress),
      },
    });
    if (!deleted) throw new LangfuseNotFoundError(NOT_CONFIGURED_MESSAGE);

    return res
      .status(200)
      .json({ message: "Audit log export successfully deleted" });
  },
});
