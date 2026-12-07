import { TRPCError } from "@trpc/server";
import { InvalidRequestError } from "@langfuse/shared";
import { type Prisma, prisma } from "@langfuse/shared/src/db";
import { planNotebookChart } from "../../fns/planNotebookChart";
import { prepareExecuteQuery } from "@langfuse/shared/query/server";
import { validatePublicApiObservationsFilters } from "@langfuse/shared/src/server";
import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { type z } from "zod";
import { decodeNotebookBlockLine } from "../../fns/decodeNotebookBlockLine";
import {
  hasValidDocumentPropertyDepth,
  MAIN_NOTEBOOK_DOCUMENT,
  MAX_NOTEBOOK_BLOCKS,
  MAX_NOTEBOOK_DOCUMENT_BYTES,
  MAX_NOTEBOOK_NESTING,
  type notebookDraftSchema,
  notebookLayoutSchema,
  storedNotebookBlockSchema,
} from "../../schema";

type Draft = z.output<typeof notebookDraftSchema>;
type NotebookOwner = { projectId: string; ownerId: string };
type NotebookRef = NotebookOwner & { notebookId: string };

export function visibleDocuments(layout: Draft["layout"]) {
  return layout.kind === "default"
    ? [MAIN_NOTEBOOK_DOCUMENT]
    : layout.documents;
}

async function validateDocument(jsonl: string, projectId: string) {
  if (jsonl.includes("\0")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document cannot contain NUL.",
    });
  }
  if (Buffer.byteLength(jsonl) > MAX_NOTEBOOK_DOCUMENT_BYTES) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document is too large.",
    });
  }
  const ids = new Set<string>();
  const liveBlocks: { blockId: string; definition: string }[] = [];
  function visit(value: unknown, depth: number): void {
    if (depth > MAX_NOTEBOOK_NESTING)
      throw new Error("Document is nested too deeply.");
    if (typeof value !== "object" || value === null) return;
    for (const child of Object.values(value)) visit(child, depth + 1);
  }
  const chartQueries: ReturnType<typeof planNotebookChart>["queries"] = [];
  function checkIds(block: z.output<typeof storedNotebookBlockSchema>): void {
    if (ids.has(block.id)) throw new Error(`Duplicate block ID: ${block.id}`);
    ids.add(block.id);
    if (ids.size > MAX_NOTEBOOK_BLOCKS) throw new Error("Too many blocks.");
    if (block.schema === "row@1") block.props.children.forEach(checkIds);
    if (block.schema === "chart@1") {
      chartQueries.push(...planNotebookChart(block).queries);
    }
    if (block.schema === "table@1" && "source" in block.props) {
      const { name, filters } = block.props.source.query;
      validatePublicApiObservationsFilters({
        projectId,
        params: { name },
        advancedFilters: filters,
      });
    }
    if (
      block.schema === "chart@1" ||
      (block.schema === "table@1" && "source" in block.props)
    ) {
      liveBlocks.push({ blockId: block.id, definition: JSON.stringify(block) });
    }
  }
  for (const [index, line] of jsonl.split("\n").entries()) {
    try {
      const decoded = decodeNotebookBlockLine(line);
      if (decoded.kind === "empty") continue;
      if (decoded.kind === "invalid") throw decoded.error;
      visit(decoded.value, 0);
      checkIds(storedNotebookBlockSchema.parse(decoded.value));
    } catch (cause) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Invalid block on line ${index + 1}: ${cause instanceof Error ? cause.message : "invalid JSONL"}`,
        cause,
      });
    }
  }
  for (const { query, version, homeScoreFilters } of chartQueries) {
    if (homeScoreFilters) continue;
    try {
      await prepareExecuteQuery({
        projectId,
        query,
        version,
        enableSingleLevelOptimization: version === "v2",
      });
    } catch (cause) {
      if (!(cause instanceof InvalidRequestError)) throw cause;
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: cause.message,
        cause,
      });
    }
  }
  return liveBlocks;
}

const documents = {
  orderBy: { documentId: "asc" },
  select: {
    notebookId: true,
    revision: true,
    documentId: true,
    title: true,
    properties: true,
    jsonl: true,
  },
} as const;

async function lockNotebook(tx: Prisma.TransactionClient, ref: NotebookRef) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM notebooks WHERE id = ${ref.notebookId}
    AND project_id = ${ref.projectId} AND owner_id = ${ref.ownerId} FOR UPDATE
  `;
  if (rows.length === 0) throw new TRPCError({ code: "NOT_FOUND" });
}

function latestRevisionNumber(tx: Prisma.TransactionClient, ref: NotebookRef) {
  return tx.notebookRevision.findFirstOrThrow({
    where: {
      notebookId: ref.notebookId,
      notebook: { projectId: ref.projectId, ownerId: ref.ownerId },
    },
    orderBy: { number: "desc" },
    select: { number: true },
  });
}

async function validatePublication(
  revision: Awaited<ReturnType<typeof readLatestDraft>>,
  projectId: string,
) {
  const layout = notebookLayoutSchema.parse(revision.layout);
  const visible = new Set(visibleDocuments(layout));
  if (
    visible.size !== revision.documents.length ||
    revision.documents.some(({ documentId }) => !visible.has(documentId))
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "All documents must be reachable before publication.",
    });
  }
  for (const { jsonl } of revision.documents) {
    await validateDocument(jsonl, projectId);
  }
}

function validateDocumentProperties(
  properties: Draft["documents"][number]["properties"],
) {
  if (!hasValidDocumentPropertyDepth(properties)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document properties are nested too deeply.",
    });
  }
  if (
    Buffer.byteLength(JSON.stringify(properties)) > MAX_NOTEBOOK_DOCUMENT_BYTES
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document properties are too large.",
    });
  }
  // PostgreSQL JSONB cannot represent NUL in a key or string.
  const values: unknown[] = [properties];
  while (values.length > 0) {
    const value = values.pop();
    if (typeof value === "string" && value.includes("\0")) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Document properties cannot contain NUL.",
      });
    }
    if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) values.push(key, child);
    }
  }
}

function validatePropertyRules({ layout, documents }: Draft) {
  const rules = layout.propertySchema;
  if (!rules) return;

  const issues: string[] = [];
  for (const { documentId, properties } of documents) {
    for (const key of Object.keys(properties)) {
      if (!Object.hasOwn(rules, key)) {
        issues.push(`${documentId}.${key}: undeclared property`);
      }
    }
    for (const [key, rule] of Object.entries(rules)) {
      const path = `${documentId}.${key}`;
      if (!Object.hasOwn(properties, key)) {
        if (rule.required) issues.push(`${path}: required`);
        continue;
      }

      const value = properties[key];
      if (rule.type === "enum") {
        if (typeof value !== "string" || !rule.values?.includes(value)) {
          issues.push(
            `${path}: expected one of ${JSON.stringify(rule.values)}`,
          );
        }
      } else if (typeof value !== rule.type) {
        issues.push(`${path}: expected ${rule.type}`);
      } else if (typeof value === "number") {
        if (rule.min !== undefined && value < rule.min) {
          issues.push(`${path}: must be at least ${rule.min}`);
        }
        if (rule.max !== undefined && value > rule.max) {
          issues.push(`${path}: must be at most ${rule.max}`);
        }
      }
    }
  }
  if (issues.length > 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: issues.join("; ") });
  }
}

async function validateDraft(draft: Draft, projectId: string) {
  const documentIds = new Set(
    draft.documents.map(({ documentId }) => documentId),
  );
  if (visibleDocuments(draft.layout).some((id) => !documentIds.has(id))) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Layout references a missing document.",
    });
  }
  const documents = [];
  for (const document of draft.documents) {
    const liveBlocks = await validateDocument(document.jsonl, projectId);
    validateDocumentProperties(document.properties);
    documents.push({
      ...document,
      liveBlocksIndexed: true,
      liveBlocks: { createMany: { data: liveBlocks } },
    });
  }
  validatePropertyRules(draft);
  return documents;
}

async function prepareExistingNotebookRevision(
  tx: Prisma.TransactionClient,
  ref: NotebookRef,
  baseRevision: number | undefined,
) {
  await lockNotebook(tx, ref);
  const latest = await latestRevisionNumber(tx, ref);
  if (baseRevision !== latest.number) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "The notebook has changed. Reload before saving.",
    });
  }
  await tx.notebook.update({
    where: {
      id: ref.notebookId,
      projectId: ref.projectId,
      ownerId: ref.ownerId,
    },
    data: { updatedAt: new Date() },
  });
  return { notebookId: ref.notebookId, number: latest.number + 1 };
}

async function prepareFirstNotebookRevision(
  tx: Prisma.TransactionClient,
  owner: NotebookOwner,
  title: string | undefined,
) {
  if (!title) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "A notebook title is required.",
    });
  }
  const notebook = await tx.notebook.create({ data: { ...owner, title } });
  return { notebookId: notebook.id, number: 1 };
}

export async function saveDraft(
  input: NotebookOwner & {
    notebookId?: string;
    title?: string;
    baseRevision?: number;
    actor: AuditLogActor;
    draft: Draft;
  },
) {
  if (input.notebookId && input.title !== undefined) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Notebook titles cannot be changed.",
    });
  }
  if (!input.notebookId && input.baseRevision !== undefined) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "A base revision requires an existing notebook.",
    });
  }
  const documents = await validateDraft(input.draft, input.projectId);
  return prisma.$transaction(async (tx) => {
    const { notebookId, number } = input.notebookId
      ? await prepareExistingNotebookRevision(
          tx,
          {
            projectId: input.projectId,
            notebookId: input.notebookId,
            ownerId: input.ownerId,
          },
          input.baseRevision,
        )
      : await prepareFirstNotebookRevision(
          tx,
          { projectId: input.projectId, ownerId: input.ownerId },
          input.title,
        );
    await tx.notebookRevision.create({
      data: {
        notebookId,
        number,
        editedAt: new Date(),
        layout: input.draft.layout,
        documents: { create: documents },
      },
    });
    await auditLog(
      {
        ...input.actor,
        projectId: input.projectId,
        resourceType: "notebook",
        resourceId: notebookId,
        action: input.notebookId ? "saveDraft" : "create",
        after: { revision: number },
      },
      tx,
    );
    return { notebookId, revision: number };
  });
}

export async function validateNotebook(ref: NotebookRef) {
  const revision = await readLatestDraft(ref);
  await validatePublication(revision, ref.projectId);
  return { revision: revision.number };
}

export async function readLatestDraft(ref: NotebookRef) {
  const revision = await prisma.notebookRevision.findFirst({
    where: {
      notebookId: ref.notebookId,
      notebook: { projectId: ref.projectId, ownerId: ref.ownerId },
    },
    orderBy: { number: "desc" },
    include: { documents },
  });
  if (!revision)
    throw new TRPCError({ code: "NOT_FOUND", message: "Notebook not found." });
  return revision;
}

export async function publishNotebook(
  ref: NotebookRef & {
    revision: number;
    actor: AuditLogActor;
  },
) {
  return prisma.$transaction(async (tx) => {
    await lockNotebook(tx, ref);
    const revision = await tx.notebookRevision.findUnique({
      where: {
        notebookId_number: { notebookId: ref.notebookId, number: ref.revision },
        notebook: { projectId: ref.projectId, ownerId: ref.ownerId },
      },
      include: { documents },
    });
    if (!revision) throw new TRPCError({ code: "NOT_FOUND" });
    const result = {
      revision: revision.number,
      url: `/project/${encodeURIComponent(ref.projectId)}/notebooks/${encodeURIComponent(ref.notebookId)}?revision=${revision.number}`,
    };
    const latest = await latestRevisionNumber(tx, ref);
    if (revision.number !== latest.number) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "The draft has changed. Validate it before publishing again.",
      });
    }
    if (revision.publishedAt) return result;
    await validatePublication(revision, ref.projectId);
    await tx.notebookRevision.update({
      where: {
        notebookId_number: {
          notebookId: ref.notebookId,
          number: revision.number,
        },
        notebook: { projectId: ref.projectId, ownerId: ref.ownerId },
      },
      data: { publishedAt: new Date() },
    });
    await auditLog(
      {
        ...ref.actor,
        projectId: ref.projectId,
        resourceType: "notebook",
        resourceId: ref.notebookId,
        action: "publish",
        after: { revision: ref.revision },
      },
      tx,
    );
    return result;
  });
}
