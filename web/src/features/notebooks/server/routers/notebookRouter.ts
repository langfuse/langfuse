import { InvalidRequestError, PayloadTooLargeError } from "@langfuse/shared";
import { type NotebookRevision } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { env } from "@/src/env.mjs";
import { auditedQuery } from "@/src/features/audit-logs/server/auditedQuery";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import {
  notebookDocumentId,
  notebookLayoutSchema,
  notebookVersion,
} from "../../schema";
import {
  publishNotebook,
  readLatestDraft,
  validateNotebook,
  visibleDocuments,
} from "../services/notebookService";
import {
  queryNotebookChart,
  queryNotebookTable,
} from "../services/notebookBlockService";

import {
  readNotebook,
  readNotebookBlock,
} from "../services/notebookReadService";

const projectInput = z.object({ projectId: z.string() });
const ref = projectInput.extend({ notebookId: notebookDocumentId });
const viewInput = ref.extend({
  documentId: notebookDocumentId.optional(),
  revision: notebookVersion.optional(),
});

const project = protectedProjectProcedureWithoutTracing.input(projectInput);
const read = project.use(({ ctx, input, next }) => {
  throwIfNoProjectAccess({
    session: ctx.session,
    projectId: input.projectId,
    scope: "notebooks:read",
  });
  return next();
});
const write = project.use(({ ctx, input, next }) => {
  throwIfNoProjectAccess({
    session: ctx.session,
    projectId: input.projectId,
    scope: "notebooks:CUD",
  });
  return next();
});

const readEvidence = read.use(async ({ next }) => {
  const result = await next();
  if (result.ok) return result;
  const cause = result.error.cause;
  if (cause instanceof InvalidRequestError) {
    throw new TRPCError({ code: "BAD_REQUEST", message: cause.message, cause });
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

const blockInput = viewInput.extend({
  blockId: notebookDocumentId,
  expectedRevision: notebookVersion,
  // Keeps client caches separate across read paths; the session selects the source.
  readPath: z.enum(["v3", "v4"]).optional(),
});

export const notebookRouter = createTRPCRouter({
  list: read.query(({ ctx, input }) =>
    ctx.prisma.notebook.findMany({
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
      readNotebook(ctx.prisma, { ...input, ownerId: ctx.session.user.id }),
    ),
  history: read.input(ref).query(async ({ ctx, input }) => {
    const revisions = await ctx.prisma.$queryRaw<
      Pick<NotebookRevision, "number" | "editedAt" | "publishedAt" | "layout">[]
    >`
      SELECT r.number, r.edited_at AS "editedAt", r.published_at AS "publishedAt", r.layout
      FROM notebook_revisions r
      JOIN notebooks n ON n.id = r.notebook_id
      WHERE n.id = ${input.notebookId} AND n.project_id = ${input.projectId} AND n.owner_id = ${ctx.session.user.id}
        AND (
          r.published_at IS NOT NULL OR r.number = (
            SELECT latest.number
            FROM notebook_revisions latest
            WHERE latest.notebook_id = n.id
            ORDER BY latest.number DESC
            LIMIT 1
          )
        )
      ORDER BY r.number DESC
      `;
    return revisions.map(({ layout, ...revision }) => ({
      ...revision,
      documentIds: visibleDocuments(notebookLayoutSchema.parse(layout)),
    }));
  }),
  draft: read
    .input(ref)
    .query(({ ctx, input }) =>
      readLatestDraft({ ...input, ownerId: ctx.session.user.id }),
    ),
  validate: read
    .input(ref)
    .mutation(({ ctx, input }) =>
      validateNotebook({ ...input, ownerId: ctx.session.user.id }),
    ),
  publish: write
    .input(ref.extend({ revision: notebookVersion }))
    .mutation(({ ctx, input }) =>
      publishNotebook({
        ...input,
        ownerId: ctx.session.user.id,
        actor: { session: ctx.session },
      }),
    ),
  chart: readEvidence.input(blockInput).query(async ({ ctx, input }) => {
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
    const block = await readNotebookBlock(ctx.prisma, {
      ...input,
      ownerId: ctx.session.user.id,
    });
    if (block.schema !== "chart@1") throw new TRPCError({ code: "NOT_FOUND" });
    const org = ctx.session.user.organizations.find(({ projects }) =>
      projects.some(({ id }) => id === input.projectId),
    );
    return queryNotebookChart(input.projectId, block, org?.plan ?? null);
  }),
  liveTable: auditedQuery(
    readEvidence.input(blockInput),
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
      const block = await readNotebookBlock(ctx.prisma, {
        ...input,
        ownerId: ctx.session.user.id,
      });
      if (block.schema !== "table@1" || !("source" in block.props))
        throw new TRPCError({ code: "NOT_FOUND" });
      const { source, columns } = block.props;
      const org = ctx.session.user.organizations.find(({ projects }) =>
        projects.some(({ id }) => id === input.projectId),
      );
      return queryNotebookTable({
        projectId: input.projectId,
        source,
        columns,
        plan: org?.plan ?? null,
        audit,
      });
    },
  ),
});
