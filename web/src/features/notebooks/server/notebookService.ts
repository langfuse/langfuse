import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { type Prisma, prisma } from "@langfuse/shared/src/db";
import { validateQuery } from "@langfuse/shared/query";
import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { z } from "zod";
import {
  MAIN_NOTEBOOK_DOCUMENT,
  MAX_NOTEBOOK_BLOCKS,
  MAX_NOTEBOOK_DOCUMENT_BYTES,
  MAX_NOTEBOOK_NESTING,
  notebookDraftSchema,
  notebookLayoutSchema,
  storedNotebookBlockSchema,
} from "../schema";

type Draft = z.output<typeof notebookDraftSchema>;
type NotebookRef = { projectId: string; notebookId: string };

export function visibleDocuments(layout: Draft["layout"]) {
  return layout.kind === "default"
    ? [MAIN_NOTEBOOK_DOCUMENT]
    : layout.documents;
}

export function validateDocument(jsonl: string) {
  if (
    jsonl.includes("\0") ||
    Buffer.byteLength(jsonl) > MAX_NOTEBOOK_DOCUMENT_BYTES
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document is too large.",
    });
  }
  const ids = new Set<string>();
  function visit(value: unknown, depth: number): void {
    if (depth > MAX_NOTEBOOK_NESTING)
      throw new Error("Document is nested too deeply.");
    if (typeof value !== "object" || value === null) return;
    for (const child of Object.values(value)) visit(child, depth + 1);
  }
  function checkIds(block: z.output<typeof storedNotebookBlockSchema>): void {
    if (ids.has(block.id)) throw new Error(`Duplicate block ID: ${block.id}`);
    ids.add(block.id);
    if (ids.size > MAX_NOTEBOOK_BLOCKS) throw new Error("Too many blocks.");
    if (block.schema === "row@1") block.props.children.forEach(checkIds);
    if (block.schema === "chart@1") {
      const result = validateQuery(block.props.query, "v2");
      if (!result.valid) throw new Error(result.reason);
    }
  }
  for (const [index, line] of jsonl.split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      visit(value, 0);
      checkIds(storedNotebookBlockSchema.parse(value));
    } catch (cause) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Invalid block on line ${index + 1}: ${cause instanceof Error ? cause.message : "invalid JSONL"}`,
        cause,
      });
    }
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const documents = { orderBy: { documentId: "asc" } } as const;

async function lockNotebook(tx: Prisma.TransactionClient, ref: NotebookRef) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM notebooks WHERE id = ${ref.notebookId}
    AND project_id = ${ref.projectId} FOR UPDATE
  `;
  if (!rows.length) throw new TRPCError({ code: "NOT_FOUND" });
}

function latestRevision(tx: Prisma.TransactionClient, notebookId: string) {
  return tx.notebookRevision.findFirstOrThrow({
    where: { notebookId },
    orderBy: { number: "desc" },
    include: { documents },
  });
}

function fingerprint(revision: Awaited<ReturnType<typeof latestRevision>>) {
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
  revision.documents.forEach(({ jsonl }) => validateDocument(jsonl));
  return createHash("sha256")
    .update(
      canonical({
        notebookId: revision.notebookId,
        number: revision.number,
        layout,
        documents: revision.documents,
      }),
    )
    .digest("hex");
}

export async function saveDraft(input: {
  projectId: string;
  notebookId?: string;
  title?: string;
  baseRevision?: number;
  authorId: string;
  actor: AuditLogActor;
  draft: Draft;
}) {
  input.draft.documents.forEach(({ jsonl, properties }) => {
    validateDocument(jsonl);
    const serialized = JSON.stringify(properties);
    if (Buffer.byteLength(serialized) > MAX_NOTEBOOK_DOCUMENT_BYTES) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Document properties are too large.",
      });
    }
    // PostgreSQL JSONB cannot represent NUL in a key or string.
    const values: unknown[] = [properties];
    while (values.length) {
      const value = values.pop();
      if (typeof value === "string" && value.includes("\0")) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Document properties cannot contain NUL.",
        });
      }
      if (value !== null && typeof value === "object") {
        for (const [key, child] of Object.entries(value))
          values.push(key, child);
      }
    }
  });
  if (
    visibleDocuments(input.draft.layout).some(
      (id) =>
        !input.draft.documents.some(({ documentId }) => documentId === id),
    )
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Layout references a missing document.",
    });
  }
  return prisma.$transaction(async (tx) => {
    let notebookId = input.notebookId;
    let number = 1;
    if (notebookId) {
      await lockNotebook(tx, { projectId: input.projectId, notebookId });
      const latest = await latestRevision(tx, notebookId);
      if (input.baseRevision !== latest.number) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "The notebook has changed. Reload before saving.",
        });
      }
      number = latest.number + 1;
      await tx.notebook.update({
        where: { id: notebookId },
        data: { updatedAt: new Date() },
      });
    } else {
      if (!input.title)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "A notebook title is required.",
        });
      const notebook = await tx.notebook.create({
        data: { projectId: input.projectId, title: input.title },
      });
      notebookId = notebook.id;
    }
    await tx.notebookRevision.create({
      data: {
        notebookId,
        number,
        authorId: input.authorId,
        editedAt: new Date(),
        layout: input.draft.layout,
        documents: { create: input.draft.documents },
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
  return { revision: revision.number, fingerprint: fingerprint(revision) };
}

export async function readLatestDraft(ref: NotebookRef) {
  const revision = await prisma.notebookRevision.findFirst({
    where: {
      notebookId: ref.notebookId,
      notebook: { projectId: ref.projectId },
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
    fingerprint: string;
    actor: AuditLogActor;
  },
) {
  return prisma.$transaction(async (tx) => {
    await lockNotebook(tx, ref);
    const revision = await tx.notebookRevision.findUnique({
      where: {
        notebookId_number: { notebookId: ref.notebookId, number: ref.revision },
      },
      include: { documents },
    });
    if (!revision) throw new TRPCError({ code: "NOT_FOUND" });
    const result = {
      revision: revision.number,
      url: `/project/${encodeURIComponent(ref.projectId)}/notebooks/${encodeURIComponent(ref.notebookId)}?revision=${revision.number}`,
    };
    if (revision.publishedAt) return result;
    const latest = await latestRevision(tx, ref.notebookId);
    if (
      revision.number !== latest.number ||
      fingerprint(revision) !== ref.fingerprint
    ) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "The draft has changed. Validate it and request approval again.",
      });
    }
    await tx.notebookRevision.update({
      where: {
        notebookId_number: {
          notebookId: ref.notebookId,
          number: revision.number,
        },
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
