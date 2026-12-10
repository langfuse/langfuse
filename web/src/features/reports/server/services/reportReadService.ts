import { type prisma } from "@langfuse/shared/src/db";
import { TRPCError } from "@trpc/server";
import { encodeReportBlocks } from "../../fns/encodeReportBlocks";
import { visibleDocuments } from "../../fns/visibleDocuments";
import { ReportLayoutSchema, StoredReportBlockSchema } from "../../schema";

type ReportViewRef = {
  projectId: string;
  reportId: string;
  ownerId: string;
  documentId?: string;
  revision?: number;
};

async function resolveReport(db: typeof prisma, input: ReportViewRef) {
  const report = await db.report.findFirst({
    where: {
      id: input.reportId,
      projectId: input.projectId,
      ownerId: input.ownerId,
    },
    select: {
      title: true,
      revisions: {
        where:
          input.revision === undefined ? undefined : { number: input.revision },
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
            },
          },
        },
      },
    },
  });
  const revision = report?.revisions[0];
  if (!report || !revision) throw new TRPCError({ code: "NOT_FOUND" });
  const layout = ReportLayoutSchema.parse(revision.layout);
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
    title: report.title,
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
  key: { reportId: string; revision: number; documentId: string },
  owner: { projectId: string; ownerId: string },
) {
  const document = await db.reportRevisionDocument.findUnique({
    where: {
      reportId_revision_documentId: key,
      snapshot: {
        report: { projectId: owner.projectId, ownerId: owner.ownerId },
      },
    },
    select: {
      reportId: true,
      revision: true,
      documentId: true,
      title: true,
      properties: true,
      blocks: true,
    },
  });
  if (!document) throw new TRPCError({ code: "NOT_FOUND" });
  return document;
}

export async function readReport(db: typeof prisma, input: ReportViewRef) {
  const { selected, ...report } = await resolveReport(db, input);
  const document = selected
    ? await readDocument(
        db,
        {
          reportId: input.reportId,
          revision: report.number,
          documentId: selected.documentId,
        },
        input,
      )
    : undefined;
  if (!document) return { ...report, document };
  const { blocks, ...metadata } = document;
  return {
    ...report,
    document: { ...metadata, jsonl: encodeReportBlocks(blocks) },
  };
}

export async function readReportBlock(
  db: typeof prisma,
  input: ReportViewRef & {
    blockId: string;
    expectedRevision: number;
  },
) {
  const report = await resolveReport(db, input);
  if (report.number !== input.expectedRevision)
    throw new TRPCError({ code: "CONFLICT" });
  if (!report.selected) throw new TRPCError({ code: "NOT_FOUND" });
  const key = {
    reportId: input.reportId,
    revision: report.number,
    documentId: report.selected.documentId,
  };
  const entry = await db.reportRevisionLiveBlock.findUnique({
    where: {
      reportId_revision_documentId_blockId: {
        ...key,
        blockId: input.blockId,
      },
      document: {
        snapshot: {
          report: { projectId: input.projectId, ownerId: input.ownerId },
        },
      },
    },
    select: { definition: true },
  });
  if (!entry) throw new TRPCError({ code: "NOT_FOUND" });
  return StoredReportBlockSchema.parse(JSON.parse(entry.definition));
}
