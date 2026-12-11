import { isInternalViewEnabled } from "@/src/features/feature-flags/utils";
import {
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
  PayloadTooLargeError,
} from "@langfuse/shared";
import { type ReportRevision } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { env } from "@/src/env.mjs";
import { auditedQuery } from "@/src/features/audit-logs/server/auditedQuery";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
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
  publishReport,
  readLatestDraft,
  validateReport,
} from "../services/reportService";
import {
  queryReportChart,
  queryReportTable,
} from "../services/reportBlockService";

import { readReport, readReportBlock } from "../services/reportReadService";

const projectInput = z.object({ projectId: z.string() });
const ref = projectInput.extend({ reportId: ReportDocumentIdSchema });
const viewInput = ref.extend({
  documentId: ReportDocumentIdSchema.optional(),
  revision: ReportVersionSchema.optional(),
});

const project = protectedProjectProcedureWithoutTracing
  .input(projectInput)
  .use(({ ctx, next }) => {
    if (!isInternalViewEnabled(ctx.session))
      throw new TRPCError({ code: "FORBIDDEN" });
    return next();
  })
  .use(async ({ next }) => {
    const result = await next();
    if (result.ok) return result;
    const cause = result.error.cause;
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
  // Keeps client caches separate across read paths; the session selects the source.
  readPath: z.enum(["v3", "v4"]).optional(),
});

export const reportRouter = createTRPCRouter({
  list: read.query(({ ctx, input }) =>
    ctx.prisma.report.findMany({
      where: { projectId: input.projectId, ownerId: ctx.session.user.id },
      select: {
        id: true,
        title: true,
        createdAt: true,
        updatedAt: true,
        revisions: {
          orderBy: { number: "desc" },
          take: 1,
          select: { publishedAt: true },
        },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    }),
  ),
  view: read
    .input(viewInput)
    .query(({ ctx, input }) =>
      readReport(ctx.prisma, { ...input, ownerId: ctx.session.user.id }),
    ),
  history: read.input(ref).query(async ({ ctx, input }) => {
    const revisions = await ctx.prisma.$queryRaw<
      Pick<ReportRevision, "number" | "editedAt" | "publishedAt" | "layout">[]
    >`
      SELECT r.number, r.edited_at AS "editedAt", r.published_at AS "publishedAt", r.layout
      FROM report_revisions r
      JOIN reports n ON n.id = r.report_id
      WHERE n.id = ${input.reportId} AND n.project_id = ${input.projectId} AND n.owner_id = ${ctx.session.user.id}
      ORDER BY r.number DESC
      `;
    return revisions.map(({ layout, ...revision }) => ({
      ...revision,
      documentIds: visibleDocuments(ReportLayoutSchema.parse(layout)),
    }));
  }),
  draft: read.input(ref).query(async ({ ctx, input }) => {
    const { documents, ...draft } = await readLatestDraft({
      ...input,
      ownerId: ctx.session.user.id,
    });
    return {
      ...draft,
      documents: documents.map(({ blocks, ...document }) => ({
        ...document,
        jsonl: encodeReportBlocks(blocks),
      })),
    };
  }),
  validate: read
    .input(ref)
    .mutation(({ ctx, input }) =>
      validateReport({ ...input, ownerId: ctx.session.user.id }),
    ),
  publish: write
    .input(ref.extend({ revision: ReportVersionSchema }))
    .mutation(({ ctx, input }) =>
      publishReport({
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
    if (
      ctx.session.user.v4BetaEnabled !== true ||
      env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy"
    )
      throw new TRPCError({ code: "PRECONDITION_FAILED" });
    const block = await readReportBlock(ctx.prisma, {
      ...input,
      ownerId: ctx.session.user.id,
    });
    if (block.schema !== "chart@1") throw new TRPCError({ code: "NOT_FOUND" });
    const org = ctx.session.user.organizations.find(({ projects }) =>
      projects.some(({ id }) => id === input.projectId),
    );
    return queryReportChart(input.projectId, block, org?.plan ?? null);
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
      if (
        ctx.session.user.v4BetaEnabled !== true ||
        env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy"
      )
        throw new TRPCError({ code: "PRECONDITION_FAILED" });
      const block = await readReportBlock(ctx.prisma, {
        ...input,
        ownerId: ctx.session.user.id,
      });
      if (block.schema !== "table@1" || !("source" in block.props))
        throw new TRPCError({ code: "NOT_FOUND" });
      const { source, columns } = block.props;
      const org = ctx.session.user.organizations.find(({ projects }) =>
        projects.some(({ id }) => id === input.projectId),
      );
      return queryReportTable({
        projectId: input.projectId,
        source,
        columns,
        plan: org?.plan ?? null,
        audit,
      });
    },
  ),
});
