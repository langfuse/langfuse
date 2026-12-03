import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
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
  firstPage: Awaited<ReturnType<typeof fetchOrgAuditLogPage>>,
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

/**
 * Downloads the organization-level audit log: organization and project
 * changes, membership changes and organization API keys. Project audit logs
 * are exported per project through batch exports.
 */
export default withMiddlewares({
  GET: async (req, res) => {
    const session = await getServerAuthSession({ req, res });
    if (!session?.user) throw new UnauthorizedError("Unauthorized");

    const query = querySchema.safeParse(req.query);
    if (!query.success) throw new InvalidRequestError(query.error.message);
    const { orgId, format } = query.data;

    if (
      !hasEntitlement({
        entitlement: "audit-logs",
        sessionUser: session.user,
        orgId,
      }) ||
      !hasOrganizationAccess({
        session,
        organizationId: orgId,
        scope: "orgAuditLogs:read",
      })
    ) {
      throw new ForbiddenError(
        "Forbidden, user does not have access to this resource or action",
      );
    }

    const timestampBefore = new Date();
    const count = await getAuditLogsCount({ orgId, projectId: null });
    if (count > ROW_LIMIT) {
      throw new InvalidRequestError(
        `The organization audit log has ${count} events, more than the ${ROW_LIMIT} a download can contain.`,
      );
    }

    // Read before any header is set, so a failing query still gets an error
    // response; once streaming starts, a failure can only abort the response.
    const firstPage = await fetchOrgAuditLogPage(orgId, timestampBefore);

    const { extension, fileType } = exportOptions[format];
    res.setHeader("Content-Type", fileType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="organization-audit-logs.${extension}"`,
    );

    try {
      await pipeline(
        Readable.from(orgAuditLogExportRows(orgId, timestampBefore, firstPage)),
        streamTransformations[format](),
        res,
      );
    } catch (error) {
      logger.error("Organization audit log download failed mid-stream", {
        orgId,
        error,
      });
    }
  },
});
