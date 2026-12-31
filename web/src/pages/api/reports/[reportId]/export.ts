import {
  assertUnreachable,
  BaseError,
  ForbiddenError,
  InvalidRequestError,
  UnauthorizedError,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { type Session } from "next-auth";
import { z } from "zod";
import { env } from "@/src/env.mjs";
import { recordInternalApiAccess } from "@/src/features/audit-logs/server/recordAccessEvent";
import { isReportsEnabled } from "@/src/features/feature-flags/utils";
import { RateLimitService } from "@/src/features/public-api/server/RateLimitService";
import { withMiddlewares } from "@/src/features/public-api/server/withMiddlewares";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { buildReportMarkdownExport } from "@/src/features/reports/server/fns/buildReportMarkdownExport";
import { buildReportPdfExport } from "@/src/features/reports/server/fns/buildReportPdfExport";
import {
  ReportDocumentIdSchema,
  ReportVersionSchema,
} from "@/src/features/reports/schema";
import { resolveReportExportSnapshot } from "@/src/features/reports/server/services/reportExportService";
import { getServerAuthSession } from "@/src/server/auth";

export const config = {
  api: {
    responseLimit: "25mb",
  },
};

const ExportQuerySchema = z.object({
  reportId: ReportDocumentIdSchema,
  projectId: z.string().min(1),
  format: z.enum(["markdown", "pdf"]).default("markdown"),
  mode: z.enum(["download", "copy"]).default("download"),
  revision: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform((value) => Number(value))
    .pipe(ReportVersionSchema)
    .optional(),
  documentId: ReportDocumentIdSchema.optional(),
});

const MAX_IN_FLIGHT_EXPORTS_PER_USER = 2;
const MAX_IN_FLIGHT_EXPORTS_PER_PROCESS = 20;

let activeExportsInProcess = 0;
const activeExportsByUser = new Map<string, number>();

async function withReportExportInFlightLimit<T>(
  userId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const userInFlight = activeExportsByUser.get(userId) ?? 0;
  if (
    activeExportsInProcess >= MAX_IN_FLIGHT_EXPORTS_PER_PROCESS ||
    userInFlight >= MAX_IN_FLIGHT_EXPORTS_PER_USER
  ) {
    throw new BaseError(
      "TooManyRequestsError",
      429,
      "Too many concurrent report exports. Please retry shortly.",
      true,
    );
  }

  activeExportsInProcess += 1;
  activeExportsByUser.set(userId, userInFlight + 1);
  try {
    return await fn();
  } finally {
    activeExportsInProcess = Math.max(0, activeExportsInProcess - 1);
    const remaining = (activeExportsByUser.get(userId) ?? 1) - 1;
    if (remaining <= 0) {
      activeExportsByUser.delete(userId);
    } else {
      activeExportsByUser.set(userId, remaining);
    }
  }
}

function getProjectOrganization(
  organizations: NonNullable<Session["user"]>["organizations"],
  projectId: string,
) {
  return (
    organizations.find(({ projects }) =>
      projects.some(({ id }) => id === projectId),
    ) ?? null
  );
}

function setAttachmentDisposition(
  res: { setHeader: (name: string, value: string) => void },
  filename: string,
) {
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
}

export default withMiddlewares({
  GET: async (req, res) => {
    const session = await getServerAuthSession({ req, res });
    if (!session?.user) {
      throw new UnauthorizedError("Unauthorized");
    }

    const parsed = ExportQuerySchema.safeParse({
      reportId: req.query.reportId,
      projectId: req.query.projectId,
      format: req.query.format,
      mode: req.query.mode,
      revision: req.query.revision,
      documentId: req.query.documentId,
    });
    if (!parsed.success) {
      throw new InvalidRequestError(parsed.error.message);
    }

    const { reportId, projectId, format, mode, revision, documentId } =
      parsed.data;

    if (format === "pdf" && mode === "copy") {
      throw new InvalidRequestError("PDF export only supports download mode.");
    }

    if (
      !isReportsEnabled(session) ||
      !hasProjectAccess({ session, projectId, scope: "reports:read" })
    ) {
      throw new ForbiddenError(
        "Forbidden, user does not have access to this resource or action",
      );
    }

    const organization = getProjectOrganization(
      session.user.organizations,
      projectId,
    );
    if (organization) {
      const rateLimitCheck =
        await RateLimitService.getInstance().rateLimitRequest(
          {
            orgId: organization.id,
            plan: organization.plan,
            rateLimitOverrides:
              organization.cloudConfig?.rateLimitOverrides ?? [],
            projectId,
            apiKeyId: "report-export-session",
            publicKey: "report-export-session",
          },
          "report-export",
        );
      if (rateLimitCheck?.isRateLimited()) {
        return rateLimitCheck.sendRestResponseIfLimited(res);
      }
    }

    const liveAccessEnabled =
      session.user.v4BetaEnabled === true &&
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "legacy";
    const hasMetricsRead = hasProjectAccess({
      session,
      projectId,
      scope: "metrics:read",
    });
    const hasTracesRead = hasProjectAccess({
      session,
      projectId,
      scope: "traces:read",
    });

    const userId = session.user.id;
    const artifact = await withReportExportInFlightLimit(userId, async () => {
      const { snapshot, observationAudit } = await resolveReportExportSnapshot({
        db: prisma,
        projectId,
        reportId,
        viewerId: userId,
        revision,
        target:
          mode === "copy" ? { kind: "single", documentId } : { kind: "all" },
        plan: organization?.plan ?? null,
        liveAccessEnabled,
        hasMetricsRead,
        hasTracesRead,
      });

      if (observationAudit.queried) {
        await recordInternalApiAccess({ session, req }, projectId, {
          route: "GET /api/reports/[reportId]/export",
          resourceType: "observation",
          action: "list",
          resourceRefs: observationAudit.refs,
          params: {
            projectId,
            reportId,
            revision: snapshot.revision,
            documentId: mode === "copy" ? documentId : undefined,
            format,
            mode,
          },
          resultCount: observationAudit.resultCount,
        });
      }

      if (format === "markdown") {
        return buildReportMarkdownExport({ snapshot, mode });
      }
      if (format === "pdf") {
        return buildReportPdfExport({ snapshot });
      }
      return assertUnreachable(format);
    });

    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (artifact.kind === "zip") {
      res.setHeader("Content-Type", "application/zip");
      setAttachmentDisposition(res, artifact.filename);
      return res.status(200).send(Buffer.from(artifact.bytes));
    }

    if (artifact.kind === "markdown") {
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      if (mode === "download") {
        setAttachmentDisposition(res, artifact.filename);
      }
      return res.status(200).send(artifact.markdown);
    }

    if (artifact.kind === "pdf") {
      res.setHeader("Content-Type", "application/pdf");
      setAttachmentDisposition(res, artifact.filename);
      return res.status(200).send(artifact.bytes);
    }

    return assertUnreachable(artifact);
  },
});
