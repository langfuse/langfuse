import { type prisma } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { decodeNotebookBlockLine } from "../../fns/decodeNotebookBlockLine";
import {
  notebookLayoutSchema,
  storedNotebookBlockSchema,
  type NotebookBlock,
} from "../../schema";
import { visibleDocuments } from "./notebookService";

type NotebookViewRef = {
  projectId: string;
  notebookId: string;
  ownerId: string;
  documentId?: string;
  revision?: number;
};

async function resolveNotebook(db: typeof prisma, input: NotebookViewRef) {
  const notebook = await db.notebook.findFirst({
    where: {
      id: input.notebookId,
      projectId: input.projectId,
      ownerId: input.ownerId,
    },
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
            select: {
              documentId: true,
              title: true,
              properties: true,
              liveBlocksIndexed: true,
            },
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
  return {
    title: notebook.title,
    number: revision.number,
    publishedAt: revision.publishedAt,
    layout,
    selected,
    documents: visible.map(({ documentId, title, properties }) => ({
      documentId,
      title,
      properties,
    })),
  };
}

async function readDocument(
  db: typeof prisma,
  key: { notebookId: string; revision: number; documentId: string },
  owner: { projectId: string; ownerId: string },
) {
  const document = await db.notebookRevisionDocument.findUnique({
    where: {
      notebookId_revision_documentId: key,
      snapshot: {
        notebook: { projectId: owner.projectId, ownerId: owner.ownerId },
      },
    },
    select: {
      notebookId: true,
      revision: true,
      documentId: true,
      title: true,
      properties: true,
      jsonl: true,
    },
  });
  if (!document) throw new TRPCError({ code: "NOT_FOUND" });
  return document;
}

export async function readNotebook(db: typeof prisma, input: NotebookViewRef) {
  const { selected, ...notebook } = await resolveNotebook(db, input);
  const document = selected
    ? await readDocument(
        db,
        {
          notebookId: input.notebookId,
          revision: notebook.number,
          documentId: selected.documentId,
        },
        input,
      )
    : undefined;
  return { ...notebook, document };
}

export async function readNotebookBlock(
  db: typeof prisma,
  input: NotebookViewRef & {
    blockId: string;
    expectedRevision: number;
  },
) {
  const notebook = await resolveNotebook(db, input);
  if (notebook.number !== input.expectedRevision)
    throw new TRPCError({ code: "CONFLICT" });
  if (!notebook.selected) throw new TRPCError({ code: "NOT_FOUND" });
  const key = {
    notebookId: input.notebookId,
    revision: notebook.number,
    documentId: notebook.selected.documentId,
  };
  if (notebook.selected.liveBlocksIndexed) {
    const entry = await db.notebookRevisionLiveBlock.findUnique({
      where: {
        notebookId_revision_documentId_blockId: {
          ...key,
          blockId: input.blockId,
        },
        document: {
          snapshot: {
            notebook: { projectId: input.projectId, ownerId: input.ownerId },
          },
        },
      },
      select: { definition: true },
    });
    if (!entry) throw new TRPCError({ code: "NOT_FOUND" });
    return storedNotebookBlockSchema.parse(JSON.parse(entry.definition));
  }

  // Revisions saved before the index was introduced only have JSONL.
  const document = await readDocument(db, key, input);
  for (const line of document.jsonl.split("\n")) {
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
