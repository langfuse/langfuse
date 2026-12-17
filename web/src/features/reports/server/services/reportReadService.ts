import {
  type Prisma,
  type prisma,
  type ReportVersion,
} from "@langfuse/shared/src/db";
import { LangfuseConflictError, LangfuseNotFoundError } from "@langfuse/shared";
import { encodeReportBlocks } from "../../fns/encodeReportBlocks";
import { findReportBlock } from "../../fns/findReportBlock";
import { visibleDocuments } from "../../fns/visibleDocuments";
import { ReportLayoutSchema, StoredReportBlockSchema } from "../../schema";
import { readRevisionDocuments } from "./reportDocuments";

export function readableReportWhere(
  projectId: string,
  viewerId: string,
): Prisma.ReportWhereInput {
  return {
    projectId,
    OR: [{ visibility: "PROJECT" }, { ownerId: viewerId }],
  };
}

type ReportViewRef = {
  projectId: string;
  reportId: string;
  viewerId: string;
  documentId?: string;
  revision?: number;
};

export async function readReportHistory(
  db: typeof prisma,
  input: Pick<ReportViewRef, "projectId" | "reportId" | "viewerId">,
) {
  const revisions = await db.$queryRaw<
    (Pick<ReportVersion, "editedAt" | "layout"> & { number: number })[]
  >`
    SELECT r.version AS number, r.edited_at AS "editedAt", r.layout
    FROM report_versions r
    JOIN reports n ON n.id = r.report_id
    WHERE n.id = ${input.reportId}
      AND n.project_id = ${input.projectId}
      AND (n.visibility = 'PROJECT' OR n.owner_id = ${input.viewerId})
    ORDER BY r.version DESC
  `;
  return revisions.map(({ layout, ...revision }) => ({
    ...revision,
    documentIds: visibleDocuments(ReportLayoutSchema.parse(layout)),
  }));
}

async function resolveReport(db: typeof prisma, input: ReportViewRef) {
  const report = await db.report.findFirst({
    where: {
      id: input.reportId,
      ...readableReportWhere(input.projectId, input.viewerId),
    },
    select: {
      title: true,
      visibility: true,
      ownerId: true,
      owner: {
        select: {
          name: true,
          email: true,
          image: true,
        },
      },
      versions: {
        where:
          input.revision === undefined
            ? undefined
            : { version: input.revision },
        orderBy: { version: "desc" },
        take: 1,
        select: {
          version: true,
          layout: true,
        },
      },
    },
  });
  const revision = report?.versions[0];
  if (!report || !revision) throw new LangfuseNotFoundError();
  const layout = ReportLayoutSchema.parse(revision.layout);
  const documents = await readRevisionDocuments(
    db,
    input.reportId,
    revision.version,
    false,
  );
  const byId = new Map(
    documents.map((document) => [document.documentId, document]),
  );
  const visible = visibleDocuments(layout).flatMap((id) => {
    const document = byId.get(id);
    return document ? [document] : [];
  });
  const selected = input.documentId
    ? visible.find(({ documentId }) => documentId === input.documentId)
    : visible[0];
  if (!selected && (input.documentId || layout.kind !== "inbox")) {
    throw new LangfuseNotFoundError();
  }
  return {
    title: report.title,
    visibility: report.visibility,
    isOwner: report.ownerId === input.viewerId,
    isOrphaned: report.ownerId === null,
    owner: report.owner,
    number: revision.version,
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
  key: { reportId: string; version: number; documentId: string },
  viewer: { projectId: string; viewerId: string },
) {
  const document = await db.reportVersionDocument.findUnique({
    where: {
      reportId_version_documentId: key,
      reportVersion: {
        report: readableReportWhere(viewer.projectId, viewer.viewerId),
      },
    },
    select: {
      reportId: true,
      documentId: true,
      title: true,
      properties: true,
      blocks: true,
    },
  });
  if (!document) throw new LangfuseNotFoundError();
  return document;
}

export async function readReport(db: typeof prisma, input: ReportViewRef) {
  const { selected, ...report } = await resolveReport(db, input);
  const document = selected
    ? await readDocument(
        db,
        {
          reportId: input.reportId,
          version: selected.version,
          documentId: selected.documentId,
        },
        input,
      )
    : undefined;
  if (!document) return { ...report, document, documentBlocks: undefined };
  const { blocks, ...metadata } = document;
  return {
    ...report,
    document: {
      ...metadata,
      revision: report.number,
      jsonl: encodeReportBlocks(blocks),
    },
    documentBlocks: blocks,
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
    throw new LangfuseConflictError();
  if (!report.selected) throw new LangfuseNotFoundError();
  const key = {
    reportId: input.reportId,
    version: report.selected.version,
    documentId: report.selected.documentId,
  };
  const { blocks } = await readDocument(db, key, input);
  if (!Array.isArray(blocks)) throw new LangfuseNotFoundError();
  for (const root of blocks) {
    const match = findReportBlock(root, input.blockId);
    if (!match) continue;
    const block = StoredReportBlockSchema.parse(match);
    if (
      block.schema === "chart@1" ||
      (block.schema === "table@1" && "source" in block.props)
    ) {
      return block;
    }
  }
  throw new LangfuseNotFoundError();
}
