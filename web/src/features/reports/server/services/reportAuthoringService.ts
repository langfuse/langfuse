import { prisma } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { type AuditLogActor } from "@/src/features/audit-logs/auditLog";
import { decodeReportBlockLine } from "../../fns/decodeReportBlockLine";
import { encodeReportBlocks } from "../../fns/encodeReportBlocks";
import {
  type reportDocumentReadSchema,
  type reportDraftPatchSchema,
} from "../../reportAuthoringSchemas";
import {
  ReportDocumentIdSchema,
  MAX_REPORT_DOCUMENT_BYTES,
  ReportDocumentSchema,
  ReportDraftSchema,
  ReportLayoutSchema,
} from "../../schema";
import { readLatestDraft, saveDraft } from "./reportService";

type ReportOwner = { projectId: string; ownerId: string };
const MAX_BLOCK_BYTES = 24_000;
const blockIdentity = z.object({ id: ReportDocumentIdSchema });

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function findBlock(
  value: unknown,
  id: string,
): Record<string, unknown> | undefined {
  if (!isObject(value)) return;
  if (value.id === id) return value;
  if (
    value.schema === "row@1" &&
    isObject(value.props) &&
    Array.isArray(value.props.children)
  ) {
    for (const child of value.props.children) {
      const match = findBlock(child, id);
      if (match) return match;
    }
  }
}

export async function getReportOverview({
  reportId,
  projectId,
  ownerId,
}: ReportOwner & { reportId: string }) {
  const revision = await prisma.reportRevision.findFirst({
    where: {
      reportId,
      report: { projectId, ownerId },
    },
    orderBy: { number: "desc" },
    select: {
      number: true,
      publishedAt: true,
      layout: true,
      report: { select: { title: true } },
      documents: {
        orderBy: { documentId: "asc" },
        select: { documentId: true, title: true },
      },
    },
  });
  if (!revision)
    throw new TRPCError({ code: "NOT_FOUND", message: "Report not found." });
  return {
    reportId,
    title: revision.report.title,
    revision: revision.number,
    publishedAt: revision.publishedAt,
    layout: ReportLayoutSchema.parse(revision.layout),
    documents: revision.documents,
  };
}

export async function getReportDocumentSlice(
  input: z.output<typeof reportDocumentReadSchema>,
  { projectId, ownerId }: ReportOwner,
) {
  const {
    reportId,
    documentId,
    revision,
    blockId,
    startLine,
    endLine,
    afterBlockId,
    beforeBlockId,
    limit = 10,
  } = input;
  const lineRange = startLine !== undefined || endLine !== undefined;
  const blockRange = afterBlockId !== undefined || beforeBlockId !== undefined;
  if (
    (lineRange && blockRange) ||
    (input.propertiesOnly &&
      (blockId || lineRange || blockRange || input.limit !== undefined)) ||
    (blockId && (lineRange || blockRange || input.limit !== undefined))
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Choose a block ID, a line range, or block boundaries.",
    });
  }
  if (startLine !== undefined && endLine !== undefined && startLine > endLine) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "startLine must not be greater than endLine.",
    });
  }

  const snapshot = await prisma.reportRevision.findFirst({
    where: {
      reportId,
      ...(revision !== undefined && { number: revision }),
      report: { projectId, ownerId },
    },
    orderBy: { number: "desc" },
    select: {
      number: true,
      documents: {
        where: { documentId },
        select: { title: true, properties: true, blocks: true },
      },
    },
  });
  if (!snapshot)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Report or revision not found.",
    });
  const [document] = snapshot.documents;
  if (!document)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Document not found in this revision.",
    });

  if (!Array.isArray(document.blocks)) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Invalid report block array.",
    });
  }
  const blocks = document.blocks;
  if (input.propertiesOnly) {
    return {
      reportId,
      documentId,
      revision: snapshot.number,
      properties: document.properties,
    };
  }
  const metadata = {
    reportId,
    documentId,
    revision: snapshot.number,
    title: document.title,
    totalLines: blocks.length,
    ...(Buffer.byteLength(JSON.stringify(document.properties)) <= 4096
      ? { properties: document.properties }
      : { propertiesOmitted: true }),
  };
  if (blockId) {
    for (let index = 0; index < blocks.length; index++) {
      const block = findBlock(blocks[index], blockId);
      if (!block) continue;
      if (
        Buffer.byteLength(JSON.stringify(block)) > MAX_REPORT_DOCUMENT_BYTES
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "This block exceeds the read limit. If it is a row, request a child block by ID.",
        });
      }
      return { ...metadata, line: index + 1, block };
    }
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Block '${blockId}' not found.`,
    });
  }

  const findBoundary = (id: string) => {
    const index = blocks.findIndex((block) => {
      return isObject(block) && block.id === id;
    });
    if (index === -1)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Top-level block '${id}' not found.`,
      });
    return index;
  };
  const start = afterBlockId
    ? findBoundary(afterBlockId) + 1
    : (startLine ?? 1) - 1;
  const end = beforeBlockId
    ? findBoundary(beforeBlockId)
    : Math.min(endLine ?? blocks.length, blocks.length);
  if (blockRange && start > end) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "afterBlockId must precede beforeBlockId.",
    });
  }

  const items = [];
  let bytes = 0;
  let index = start;
  for (; index < end && items.length < limit; index++) {
    const block = blocks[index];
    const line = index + 1;
    const item = { line, block };
    const size = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (size > MAX_BLOCK_BYTES) {
      const omitted = {
        line,
        blockId:
          isObject(block) && typeof block.id === "string"
            ? block.id.slice(0, 128)
            : undefined,
        omitted: "Block exceeds the page size. Request it by block ID.",
      };
      const omittedSize = Buffer.byteLength(JSON.stringify(omitted)) + 1;
      if (bytes + omittedSize > MAX_BLOCK_BYTES) break;
      items.push(omitted);
      bytes += omittedSize;
      continue;
    }
    if (bytes + size > MAX_BLOCK_BYTES) break;
    items.push(item);
    bytes += size;
  }
  return {
    ...metadata,
    items,
    endLine: end,
    nextStartLine: index < end ? index + 1 : null,
  };
}

type DraftPatch = z.output<typeof reportDraftPatchSchema>;
type CurrentDraft = Awaited<ReturnType<typeof readLatestDraft>>;
type DocumentPatch = Extract<
  NonNullable<DraftPatch["documents"]>[number],
  { op: "upsert" }
>;

function checkPatch(
  current: CurrentDraft | undefined,
  baseRevision: DraftPatch["baseRevision"],
  layout: DraftPatch["layout"],
  edits: DraftPatch["documents"],
) {
  if (current && baseRevision !== current.number) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "The report has changed. Reload before patching.",
    });
  }
  if (!layout && (edits?.length ?? 0) === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Provide a layout or at least one document edit.",
    });
  }
  if (
    layout?.kind === "default" &&
    (layout.documentIds !== undefined || layout.propertyDisplay !== undefined)
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Default layouts cannot specify documentIds or propertyDisplay.",
    });
  }
}

function applyBlockEdits(
  documentId: string,
  jsonl: string,
  changes: DocumentPatch["blocks"],
) {
  if ((changes?.length ?? 0) === 0) return jsonl;
  const lines = new Map<string, string>();
  for (const line of jsonl.split("\n")) {
    const decoded = decodeReportBlockLine(line);
    if (decoded.kind === "empty") continue;
    const block = blockIdentity.safeParse(
      decoded.kind === "decoded" ? decoded.value : undefined,
    );
    if (!block.success || lines.has(block.data.id)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Document '${documentId}' contains invalid block data.`,
      });
    }
    lines.set(block.data.id, line);
  }
  for (const change of changes ?? []) {
    if (change.op === "upsert") {
      lines.set(change.block.id, JSON.stringify(change.block));
    } else if (!lines.delete(change.blockId)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Top-level block '${change.blockId}' does not exist in '${documentId}'.`,
      });
    }
  }
  return [...lines.values()].join("\n");
}

function applyDocumentEdits(
  current: CurrentDraft | undefined,
  edits: DraftPatch["documents"],
) {
  const documents = new Map(
    current?.documents.map(
      ({ documentId, title, properties, blocks }) =>
        [
          documentId,
          {
            documentId,
            title,
            properties,
            jsonl: encodeReportBlocks(blocks),
          },
        ] as const,
    ),
  );
  for (const edit of edits ?? []) {
    const { documentId } = edit;
    if (edit.op === "delete") {
      if (!documents.delete(documentId)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Document '${documentId}' does not exist.`,
        });
      }
      continue;
    }
    const previous = documents.get(documentId);
    const title = edit.title ?? previous?.title;
    if (title === undefined) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `New document '${documentId}' requires a title.`,
      });
    }
    const jsonl = applyBlockEdits(
      documentId,
      previous?.jsonl ?? "",
      edit.blocks,
    );
    const document = ReportDocumentSchema.parse({
      documentId,
      title,
      properties: edit.properties ?? previous?.properties,
      jsonl,
    });
    documents.set(documentId, document);
  }
  return [...documents.values()];
}

function resolvePatchLayout(
  layout: DraftPatch["layout"],
  previousLayout: CurrentDraft["layout"] | undefined,
) {
  if (!layout) return previousLayout ?? { kind: "default" };
  if (layout.kind === "default") {
    return { kind: "default", propertySchema: layout.propertySchema };
  }
  return {
    kind: "inbox",
    documents: layout.documentIds,
    propertyDisplay: layout.propertyDisplay,
    propertySchema: layout.propertySchema,
  };
}

export async function patchReportDraft(
  {
    layout,
    documents: edits,
    ...input
  }: z.output<typeof reportDraftPatchSchema>,
  owner: ReportOwner,
  actor: AuditLogActor,
) {
  const current = input.reportId
    ? await readLatestDraft({ ...owner, reportId: input.reportId })
    : undefined;
  checkPatch(current, input.baseRevision, layout, edits);
  const draft = ReportDraftSchema.parse({
    layout: resolvePatchLayout(layout, current?.layout),
    documents: applyDocumentEdits(current, edits),
  });
  const result = await saveDraft({
    ...input,
    ...owner,
    actor,
    draft,
  });
  return {
    ...result,
    url: `/project/${encodeURIComponent(owner.projectId)}/reports/${result.reportId}`,
  };
}
