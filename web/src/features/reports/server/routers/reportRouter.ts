import { isReportsEnabled } from "@/src/features/feature-flags/utils";
import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
  PayloadTooLargeError,
  type Plan,
} from "@langfuse/shared";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { env } from "@/src/env.mjs";
import { auditedQuery } from "@/src/features/audit-logs/server/auditedQuery";
import {
  hasProjectAccess,
  throwIfNoProjectAccess,
} from "@/src/features/rbac/utils/checkProjectAccess";
import { Prisma } from "@langfuse/shared/src/db";
import { encodeReportBlocks } from "../../fns/encodeReportBlocks";
import { visibleDocuments } from "../../fns/visibleDocuments";
import {
  createTRPCRouter,
  protectedProjectProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import {
  ReportDocumentIdSchema,
  ReportLayoutSchema,
  ReportVersionSchema,
} from "../../schema";
import {
  extractReportPreview,
  type ReportListPreview,
} from "../fns/extractReportPreview";
import {
  deleteReport,
  readLatestDraft,
  shareReport,
  unshareReport,
  validateReport,
} from "../services/reportService";
import {
  queryReportChart,
  queryReportTable,
} from "../services/reportBlockService";
import {
  EMPTY_RESOLVED_REPORT_ENTITY_LINKS,
  extractReportBlockEntityRefs,
  getReportAppOrigin,
  resolveReportEntityLinks,
} from "../services/reportEntityLinksService";

import { buildReadableReportWhere } from "../fns/buildReadableReportWhere";
import {
  readReport,
  readReportBlock,
  readReportHistory,
} from "../services/reportReadService";

const projectInput = z.object({ projectId: z.string() });
const listInput = projectInput.extend({
  includePreview: z.boolean().optional(),
});

const EMPTY_REPORT_PREVIEW: ReportListPreview = {
  headings: [],
  excerpt: null,
  includesChart: false,
  includesTable: false,
  documentCount: 0,
  layoutKind: "default",
};
const ref = projectInput.extend({ reportId: ReportDocumentIdSchema });
const viewInput = ref.extend({
  documentId: ReportDocumentIdSchema.optional(),
  revision: ReportVersionSchema.optional(),
  // Selects the entity-title read path (capped to v3 when write mode is legacy) and keeps client caches separate.
  readPath: z.enum(["v3", "v4"]).optional(),
});

const project = protectedProjectProcedureWithoutTracing
  .input(projectInput)
  .use(({ ctx, next }) => {
    if (!isReportsEnabled(ctx.session))
      throw new TRPCError({ code: "FORBIDDEN" });
    return next();
  })
  .use(async ({ next }) => {
    const result = await next();
    if (result.ok) return result;
    const cause = result.error.cause;
    if (cause instanceof ForbiddenError) {
      throw new TRPCError({ code: "FORBIDDEN", message: cause.message, cause });
    }
    if (cause instanceof LangfuseNotFoundError) {
      throw new TRPCError({ code: "NOT_FOUND", message: cause.message, cause });
    }
    if (cause instanceof LangfuseConflictError) {
      throw new TRPCError({ code: "CONFLICT", message: cause.message, cause });
    }
    if (cause instanceof InvalidRequestError) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: cause.message,
        cause,
      });
    }
    if (cause instanceof PayloadTooLargeError) {
      throw new TRPCError({
        code: "PAYLOAD_TOO_LARGE",
        message: cause.message,
        cause,
      });
    }
    return result;
  });
const read = project.use(({ ctx, input, next }) => {
  throwIfNoProjectAccess({
    session: ctx.session,
    projectId: input.projectId,
    scope: "reports:read",
  });
  return next();
});
const write = project.use(({ ctx, input, next }) => {
  throwIfNoProjectAccess({
    session: ctx.session,
    projectId: input.projectId,
    scope: "reports:CUD",
  });
  return next();
});

const blockInput = viewInput.extend({
  blockId: ReportDocumentIdSchema,
  expectedRevision: ReportVersionSchema,
});

function requireLiveReportAccess(v4BetaEnabled: boolean | undefined) {
  if (
    v4BetaEnabled !== true ||
    env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy"
  ) {
    throw new TRPCError({ code: "PRECONDITION_FAILED" });
  }
}

function getProjectPlan(
  organizations: { plan: Plan; projects: { id: string }[] }[],
  projectId: string,
) {
  return (
    organizations.find(({ projects }) =>
      projects.some(({ id }) => id === projectId),
    )?.plan ?? null
  );
}

function maskOwnerEmail<T extends { owner: { email: string | null } | null }>(
  report: T,
  canReadProjectMembers: boolean,
): T {
  if (canReadProjectMembers || !report.owner) return report;
  return { ...report, owner: { ...report.owner, email: null } };
}

export const reportRouter = createTRPCRouter({
  list: read.input(listInput).query(async ({ ctx, input }) => {
    const canReadProjectMembers = hasProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "projectMembers:read",
    });
    const includePreview = input.includePreview === true;
    const reports = await ctx.prisma.report.findMany({
      where: buildReadableReportWhere(input.projectId, ctx.session.user.id),
      select: {
        id: true,
        title: true,
        visibility: true,
        ownerId: true,
        owner: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
          },
        },
        createdAt: true,
        updatedAt: true,
        ...(includePreview
          ? {
              versions: {
                orderBy: { version: "desc" as const },
                take: 1,
                select: {
                  version: true,
                  layout: true,
                },
              },
            }
          : {}),
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    });

    if (!includePreview) {
      return reports.map((report) => ({
        ...maskOwnerEmail(report, canReadProjectMembers),
        preview: EMPTY_REPORT_PREVIEW,
      }));
    }

    const layoutMetaByReportId = new Map<
      string,
      {
        layoutKind: "default" | "inbox";
        documentCount: number;
        primaryDocumentId: string | null;
      }
    >();
    const primaryDocumentPairs: Prisma.Sql[] = [];

    for (const report of reports) {
      const latestVersion =
        "versions" in report && Array.isArray(report.versions)
          ? report.versions[0]
          : undefined;
      const parsedLayout = latestVersion
        ? ReportLayoutSchema.safeParse(latestVersion.layout)
        : null;
      const layout = parsedLayout?.success
        ? parsedLayout.data
        : ({ kind: "default" } as const);
      const visible = visibleDocuments(layout);
      const primaryDocumentId = visible[0] ?? null;

      layoutMetaByReportId.set(report.id, {
        layoutKind: layout.kind,
        documentCount: visible.length,
        primaryDocumentId,
      });

      if (primaryDocumentId) {
        primaryDocumentPairs.push(
          Prisma.sql`(${report.id}, ${primaryDocumentId})`,
        );
      }
    }

    const primaryDocPreviewByReportId = new Map<
      string,
      {
        textBlocks: unknown;
        includesChart: boolean;
        includesTable: boolean;
      }
    >();
    if (primaryDocumentPairs.length > 0) {
      const primaryDocs = await ctx.prisma.$queryRaw<
        Array<{
          reportId: string;
          deleted: boolean;
          includesChart: boolean;
          includesTable: boolean;
          textBlocks: unknown;
        }>
      >`
        SELECT DISTINCT ON (report_id)
          report_id AS "reportId",
          deleted,
          CASE
            WHEN deleted THEN false
            ELSE jsonb_path_exists(blocks, '$**.schema ? (@ == "chart@1")')
          END AS "includesChart",
          CASE
            WHEN deleted THEN false
            ELSE jsonb_path_exists(blocks, '$**.schema ? (@ == "table@1")')
          END AS "includesTable",
          CASE
            WHEN deleted THEN '[]'::jsonb
            ELSE COALESCE(
              (
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'schema', 'text@1',
                    'content',
                    CASE
                      WHEN jsonb_typeof(text_blocks.elem->'content') = 'array' THEN COALESCE(
                        (
                          SELECT jsonb_agg(nodes.node ORDER BY nodes.node_ord)
                          FROM (
                            SELECT n.node, n.node_ord
                            FROM jsonb_array_elements(text_blocks.elem->'content') WITH ORDINALITY AS n(node, node_ord)
                            ORDER BY n.node_ord
                            LIMIT 6
                          ) nodes
                        ),
                        '[]'::jsonb
                      )
                      ELSE '[]'::jsonb
                    END
                  )
                  ORDER BY text_blocks.block_ord
                )
                FROM (
                  SELECT b.elem, b.block_ord
                  FROM jsonb_path_query(blocks, '$** ? (@.schema == "text@1")') WITH ORDINALITY AS b(elem, block_ord)
                  ORDER BY b.block_ord
                  LIMIT 4
                ) text_blocks
              ),
              '[]'::jsonb
            )
          END AS "textBlocks"
        FROM report_version_documents
        WHERE (report_id, document_id) IN (${Prisma.join(primaryDocumentPairs)})
        ORDER BY report_id, report_version DESC
      `;
      for (const doc of primaryDocs) {
        if (!doc.deleted) {
          primaryDocPreviewByReportId.set(doc.reportId, {
            textBlocks: doc.textBlocks,
            includesChart: doc.includesChart,
            includesTable: doc.includesTable,
          });
        }
      }
    }

    // Owner email follows projectMembers:read, the same scope as the members list.
    return reports.map((rawReport) => {
      const { versions: _versions, ...report } =
        rawReport as typeof rawReport & {
          versions?: unknown;
        };
      const meta = layoutMetaByReportId.get(report.id) ?? {
        layoutKind: "default" as const,
        documentCount: 0,
        primaryDocumentId: null,
      };
      const docPreview = primaryDocPreviewByReportId.get(report.id);
      return {
        ...maskOwnerEmail(report, canReadProjectMembers),
        preview: extractReportPreview({
          blocks: docPreview?.textBlocks ?? null,
          includesChart: docPreview?.includesChart ?? false,
          includesTable: docPreview?.includesTable ?? false,
          layoutKind: meta.layoutKind,
          documentCount: meta.documentCount,
        }),
      };
    });
  }),
  view: read.input(viewInput).query(async ({ ctx, input }) => {
    const appOrigin = getReportAppOrigin();
    const canReadProjectMembers = hasProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "projectMembers:read",
    });
    const { documentBlocks, ...rawReport } = await readReport(ctx.prisma, {
      ...input,
      viewerId: ctx.session.user.id,
    });
    const report = maskOwnerEmail(rawReport, canReadProjectMembers);
    if (!documentBlocks) {
      return {
        ...report,
        appOrigin,
        resolvedEntities: EMPTY_RESOLVED_REPORT_ENTITY_LINKS,
      };
    }

    const refs = extractReportBlockEntityRefs(documentBlocks, {
      projectId: input.projectId,
      reportId: input.reportId,
      origin: appOrigin,
      basePath: env.NEXT_PUBLIC_BASE_PATH,
    });
    const canReadTraces = hasProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "traces:read",
    });
    const canReadSkills = hasProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "skills:read",
    });
    const useV4 =
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE !== "legacy" &&
      (input.readPath === "v4" ||
        (input.readPath === undefined &&
          ctx.session.user.v4BetaEnabled === true));
    const resolvedEntities = await resolveReportEntityLinks({
      projectId: input.projectId,
      useV4,
      canReadTraces,
      canReadSkills,
      traceIds: refs.traceIds,
      observations: refs.observations,
      skillRefs: refs.skillRefs,
    });

    return {
      ...report,
      appOrigin,
      resolvedEntities,
    };
  }),
  history: read.input(ref).query(({ ctx, input }) =>
    readReportHistory(ctx.prisma, {
      ...input,
      viewerId: ctx.session.user.id,
    }),
  ),
  draft: read.input(ref).query(async ({ ctx, input }) => {
    const { documents, version, ...draft } = await readLatestDraft({
      ...input,
      access: "readable",
      viewerId: ctx.session.user.id,
    });
    return {
      ...draft,
      number: version,
      documents: documents.map(({ blocks, ...document }) => ({
        ...document,
        jsonl: encodeReportBlocks(blocks),
      })),
    };
  }),
  validate: read
    .input(ref)
    .mutation(({ ctx, input }) =>
      validateReport({ ...input, viewerId: ctx.session.user.id }),
    ),
  share: read.input(ref).mutation(({ ctx, input }) => {
    throwIfNoProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "reports:CUD",
    });
    return shareReport({
      projectId: input.projectId,
      reportId: input.reportId,
      userId: ctx.session.user.id,
      actor: { session: ctx.session },
    });
  }),
  unshare: read.input(ref).mutation(({ ctx, input }) => {
    const canUnshareAny = hasProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "reports:unshare",
    });
    return unshareReport({
      projectId: input.projectId,
      reportId: input.reportId,
      userId: ctx.session.user.id,
      canUnshareAny,
      actor: { session: ctx.session },
    });
  }),
  delete: write.input(ref).mutation(({ ctx, input }) =>
    deleteReport({
      ...input,
      ownerId: ctx.session.user.id,
      actor: { session: ctx.session },
    }),
  ),
  chart: read.input(blockInput).query(async ({ ctx, input }) => {
    throwIfNoProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "metrics:read",
    });
    requireLiveReportAccess(ctx.session.user.v4BetaEnabled);
    const block = await readReportBlock(ctx.prisma, {
      ...input,
      viewerId: ctx.session.user.id,
    });
    if (block.schema !== "chart@1") throw new TRPCError({ code: "NOT_FOUND" });
    return queryReportChart(
      input.projectId,
      block,
      getProjectPlan(ctx.session.user.organizations, input.projectId),
    );
  }),
  liveTable: auditedQuery(
    read.input(blockInput),
    { resourceType: "observation", action: "list" },
    async ({ ctx, input, audit }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "traces:read",
      });
      requireLiveReportAccess(ctx.session.user.v4BetaEnabled);
      const block = await readReportBlock(ctx.prisma, {
        ...input,
        viewerId: ctx.session.user.id,
      });
      if (block.schema !== "table@1" || !("source" in block.props))
        throw new TRPCError({ code: "NOT_FOUND" });
      const { source, columns } = block.props;
      return queryReportTable({
        projectId: input.projectId,
        source,
        columns,
        plan: getProjectPlan(ctx.session.user.organizations, input.projectId),
        audit,
      });
    },
  ),
});
