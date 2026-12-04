import { InvalidRequestError, PayloadTooLargeError } from "@langfuse/shared";
import { type NotebookRevision, type prisma } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { env } from "@/src/env.mjs";
import { auditedQuery } from "@/src/features/audit-logs/server/auditedQuery";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import { decodeNotebookBlockLine } from "../fns/decodeNotebookBlockLine";
import {
  notebookDocumentId,
  notebookDocumentLabel,
  notebookDraftSchema,
  notebookLayoutSchema,
  notebookVersion,
  storedNotebookBlockSchema,
  type NotebookBlock,
} from "../schema";
import {
  publishNotebook,
  readLatestDraft,
  saveDraft,
  validateNotebook,
  visibleDocuments,
} from "./notebookService";
import {
  queryNotebookChart,
  queryNotebookEmbed,
  queryNotebookTable,
} from "./notebookBlockQueries";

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

async function readNotebook(
  db: typeof prisma,
  input: z.infer<typeof viewInput>,
) {
  const notebook = await db.notebook.findFirst({
    where: { id: input.notebookId, projectId: input.projectId },
    select: {
      title: true,
      revisions: {
        where:
          input.revision === undefined
            ? undefined
            : { number: input.revision, publishedAt: { not: null } },
        orderBy: { number: "desc" },
        take: 1,
        select: {
          number: true,
          publishedAt: true,
          layout: true,
          documents: {
            select: { documentId: true, title: true, properties: true },
          },
        },
      },
    },
  });
  const revision = notebook?.revisions[0];
  if (!notebook || !revision) throw new TRPCError({ code: "NOT_FOUND" });
  const layout = notebookLayoutSchema.parse(revision.layout);
  const visible = visibleDocuments(layout).flatMap((id) => {
    const document = revision.documents.find(
      ({ documentId }) => documentId === id,
    );
    return document ? [document] : [];
  });
  const selected = input.documentId
    ? visible.find(({ documentId }) => documentId === input.documentId)
    : visible[0];
  if (!selected && (input.documentId || layout.kind !== "inbox")) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }
  const document = selected
    ? await db.notebookRevisionDocument.findUnique({
        where: {
          notebookId_revision_documentId: {
            notebookId: input.notebookId,
            revision: revision.number,
            documentId: selected.documentId,
          },
          snapshot: { notebook: { projectId: input.projectId } },
        },
      })
    : undefined;
  if (selected && !document) throw new TRPCError({ code: "NOT_FOUND" });
  return {
    title: notebook.title,
    number: revision.number,
    publishedAt: revision.publishedAt,
    layout,
    document: document ?? undefined,
    documents: visible,
  };
}

async function readBlock(
  db: typeof prisma,
  input: z.infer<typeof viewInput> & {
    blockId: string;
    expectedRevision: number;
  },
) {
  const notebook = await readNotebook(db, input);
  if (notebook.number !== input.expectedRevision)
    throw new TRPCError({ code: "CONFLICT" });
  if (!notebook.document) throw new TRPCError({ code: "NOT_FOUND" });
  for (const line of notebook.document.jsonl.split("\n")) {
    const decoded = decodeNotebookBlockLine(line);
    if (decoded.kind !== "decoded") continue;
    const block = storedNotebookBlockSchema.safeParse(decoded.value).data;
    if (!block) continue;
    const match = findBlock(block, input.blockId);
    if (match) return match;
  }
  throw new TRPCError({ code: "NOT_FOUND" });
}

function findBlock(
  block: NotebookBlock,
  id: string,
): NotebookBlock | undefined {
  if (block.id === id) return block;
  if (block.schema !== "row@1") return undefined;
  for (const child of block.props.children) {
    const match = findBlock(child, id);
    if (match) return match;
  }
}

const blockInput = viewInput.extend({
  blockId: notebookDocumentId,
  expectedRevision: notebookVersion,
  // Keeps client caches separate across read paths; the session selects the source.
  readPath: z.enum(["v3", "v4"]).optional(),
});

export const notebookRouter = createTRPCRouter({
  list: read.query(({ ctx, input }) =>
    ctx.prisma.notebook.findMany({
      where: { projectId: input.projectId },
      select: { id: true, title: true, updatedAt: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    }),
  ),
  view: read
    .input(viewInput)
    .query(({ ctx, input }) => readNotebook(ctx.prisma, input)),
  history: read.input(ref).query(async ({ ctx, input }) => {
    const revisions = await ctx.prisma.$queryRaw<
      Pick<NotebookRevision, "number" | "editedAt" | "publishedAt" | "layout">[]
    >`
      SELECT r.number, r.edited_at AS "editedAt", r.published_at AS "publishedAt", r.layout
      FROM notebook_revisions r
      JOIN notebooks n ON n.id = r.notebook_id
      WHERE n.id = ${input.notebookId} AND n.project_id = ${input.projectId}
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
  draft: write.input(ref).query(({ input }) => readLatestDraft(input)),
  save: write
    .input(
      projectInput.extend({
        notebookId: notebookDocumentId.optional(),
        title: notebookDocumentLabel.optional(),
        baseRevision: notebookVersion.optional(),
        draft: notebookDraftSchema,
      }),
    )
    .mutation(({ ctx, input }) =>
      saveDraft({
        ...input,
        authorId: ctx.session.user.id,
        actor: { session: ctx.session },
      }),
    ),
  validate: read.input(ref).mutation(({ input }) => validateNotebook(input)),
  publish: write
    .input(ref.extend({ revision: notebookVersion }))
    .mutation(({ ctx, input }) =>
      publishNotebook({ ...input, actor: { session: ctx.session } }),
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
    const block = await readBlock(ctx.prisma, input);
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
      const block = await readBlock(ctx.prisma, input);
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
  embed: auditedQuery(
    readEvidence.input(blockInput),
    { resourceType: "trace", action: "read" },
    async ({ ctx, input, audit }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "traces:read",
      });
      const block = await readBlock(ctx.prisma, input);
      if (block.schema !== "embed@1")
        throw new TRPCError({ code: "NOT_FOUND" });
      const { projectId } = input;
      const org = ctx.session.user.organizations.find(({ projects }) =>
        projects.some(({ id }) => id === projectId),
      );
      return queryNotebookEmbed({
        projectId,
        target: block.props.target,
        readPath: ctx.session.user.v4BetaEnabled === true ? "v4" : "v3",
        plan: org?.plan ?? null,
        audit,
      });
    },
  ),
});
