import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";
import {
  BatchExportFileFormat,
  exportOptions,
  ForbiddenError,
  InvalidRequestError,
  UnauthorizedError,
} from "@langfuse/shared";
import {
  getAuditLogsCount,
  getAuditLogsForExport,
  logger,
  streamTransformations,
  toAuditLogExportRow,
} from "@langfuse/shared/src/server";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { hasEntitlement } from "@/src/features/entitlements/server/hasEntitlement";
import { hasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { getServerAuthSession } from "@/src/server/auth";

const PAGE_SIZE = 1_000;

// The file is built within the request. Organization-level events are
// changes and organization API key reads, which stay far below this.
const ROW_LIMIT = 100_000;

const querySchema = z.object({
  orgId: z.string().min(1),
  format: z.enum(BatchExportFileFormat).default(BatchExportFileFormat.CSV),
});

type OrgAuditLogPage = Awaited<ReturnType<typeof getAuditLogsForExport>>;

async function authorizeOrgAuditLogDownload(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const session = await getServerAuthSession({ req, res });
  const user = session?.user;
  if (!session || !user) throw new UnauthorizedError("Unauthorized");

  const query = querySchema.safeParse(req.query);
  if (!query.success) throw new InvalidRequestError(query.error.message);
  const { orgId, format } = query.data;

  const allowed =
    hasEntitlement({ entitlement: "audit-logs", sessionUser: user, orgId }) &&
    hasOrganizationAccess({
      session,
      organizationId: orgId,
      scope: "orgAuditLogs:read",
    });
  if (!allowed) {
    throw new ForbiddenError(
      "Forbidden, user does not have access to this resource or action",
    );
  }

  return { session: { ...session, user }, orgId, format };
}

async function assertWithinRowLimit(orgId: string) {
  const count = await getAuditLogsCount({ orgId, projectId: null });
  if (count > ROW_LIMIT) {
    throw new InvalidRequestError(
      `The organization audit log has ${count} events, more than the ${ROW_LIMIT} a download can contain.`,
    );
  }
}

const fetchOrgAuditLogPage = (
  orgId: string,
  timestampBefore: Date,
  after?: { timestamp: Date; id: string },
) =>
  getAuditLogsForExport({
    orgId,
    projectId: null,
    limit: PAGE_SIZE,
    timestampBefore,
    after,
  });

async function* orgAuditLogExportRows(
  orgId: string,
  timestampBefore: Date,
  firstPage: OrgAuditLogPage,
) {
  let page = firstPage;
  while (true) {
    yield* page.map(toAuditLogExportRow);

    const last = page.at(-1);
    if (!last || page.length < PAGE_SIZE) return;
    page = await fetchOrgAuditLogPage(orgId, timestampBefore, {
      timestamp: last.timestamp,
      id: last.id,
    });
  }
}

function setAttachmentHeaders(
  res: NextApiResponse,
  format: BatchExportFileFormat,
) {
  const { extension, fileType } = exportOptions[format];
  res.setHeader("Content-Type", fileType);
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="organization-audit-logs.${extension}"`,
  );
}

/**
 * Once streaming starts, a failure, including the client going away, can only
 * abort the response; pipeline destroys every stream and stops reading pages.
 */
async function streamOrgAuditLogExport(params: {
  res: NextApiResponse;
  orgId: string;
  format: BatchExportFileFormat;
  timestampBefore: Date;
  firstPage: OrgAuditLogPage;
}) {
  try {
    await pipeline(
      Readable.from(
        orgAuditLogExportRows(
          params.orgId,
          params.timestampBefore,
          params.firstPage,
        ),
      ),
      streamTransformations[params.format](),
      params.res,
    );
  } catch (error) {
    logger.error("Organization audit log download failed mid-stream", {
      orgId: params.orgId,
      error,
    });
  }
}

/**
 * Downloads the organization-level audit log: organization and project
 * changes, membership changes and organization API keys. Project audit logs
 * are exported per project through batch exports.
 */
export default withMiddlewares({
  GET: async (req, res) => {
    const { session, orgId, format } = await authorizeOrgAuditLogDownload(
      req,
      res,
    );
    const timestampBefore = new Date();
    await assertWithinRowLimit(orgId);
    // Read before any header is set, so a failing query still gets an error
    // response.
    const firstPage = await fetchOrgAuditLogPage(orgId, timestampBefore);

    await auditLog({
      session: { ...session, orgId },
      resourceType: "organization",
      resourceId: orgId,
      action: "downloadAuditLogs",
    });

    setAttachmentHeaders(res, format);
    await streamOrgAuditLogExport({
      res,
      orgId,
      format,
      timestampBefore,
      firstPage,
    });
  },
});
