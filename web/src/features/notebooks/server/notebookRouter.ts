import { type prisma } from "@langfuse/shared/src/db";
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
  notebookDocumentLabel,
  notebookDraftSchema,
  notebookLayoutSchema,
  notebookVersion,
  storedNotebookBlockSchema,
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
        include: { documents: true },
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
  const document = input.documentId
    ? visible.find(({ documentId }) => documentId === input.documentId)
    : visible[0];
  if (!document && (input.documentId || layout.kind !== "inbox")) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }
  return {
    title: notebook.title,
    number: revision.number,
    publishedAt: revision.publishedAt,
    layout,
    document,
    documents: visible.map(({ documentId, title, properties }) => ({
      documentId,
      title,
      properties,
    })),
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
  const blocks: unknown[] = notebook.document.jsonl
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as unknown];
      } catch {
        return [];
      }
    });
  for (const candidate of blocks) {
    if (typeof candidate !== "object" || candidate === null) continue;
    if ("id" in candidate && candidate.id === input.blockId) {
      const parsed = storedNotebookBlockSchema.safeParse(candidate);
      if (parsed.success) return parsed.data;
      break;
    }
    if (
      "schema" in candidate &&
      candidate.schema === "row@1" &&
      "props" in candidate &&
      typeof candidate.props === "object" &&
      candidate.props !== null &&
      "children" in candidate.props &&
      Array.isArray(candidate.props.children)
    ) {
      blocks.push(...candidate.props.children);
    }
  }
  throw new TRPCError({ code: "NOT_FOUND" });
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
    const revisions = await ctx.prisma.notebookRevision.findMany({
      where: {
        notebookId: input.notebookId,
        notebook: { projectId: input.projectId },
      },
      orderBy: { number: "desc" },
      select: { number: true, editedAt: true, publishedAt: true },
    });
    return revisions.filter(
      ({ publishedAt }, index) => index === 0 || publishedAt !== null,
    );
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
  validate: write.input(ref).mutation(({ input }) => validateNotebook(input)),
  publish: write
    .input(
      ref.extend({
        revision: notebookVersion,
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .mutation(({ ctx, input }) =>
      publishNotebook({ ...input, actor: { session: ctx.session } }),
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
    const block = await readBlock(ctx.prisma, input);
    if (block.schema !== "chart@1") throw new TRPCError({ code: "NOT_FOUND" });
    const org = ctx.session.user.organizations.find(({ projects }) =>
      projects.some(({ id }) => id === input.projectId),
    );
    return queryNotebookChart(input.projectId, block, org?.plan ?? null);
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
    read.input(blockInput),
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
