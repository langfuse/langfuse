import {
  type Prisma,
  type ReportRevisionDocument,
} from "@langfuse/shared/src/db";

export function readRevisionDocuments(
  db: Prisma.TransactionClient,
  reportId: string,
  revision: number,
  includeBlocks: boolean,
  documentId?: string,
) {
  // Filter tombstones after selecting the latest row so older content cannot reappear.
  return db.$queryRaw<
    Pick<
      ReportRevisionDocument,
      "reportId" | "version" | "documentId" | "title" | "properties" | "blocks"
    >[]
  >`
    SELECT "reportId", version, "documentId", title, properties,
      CASE WHEN ${includeBlocks} THEN blocks END AS blocks
    FROM (
      SELECT DISTINCT ON (document_id)
        report_id AS "reportId", version, document_id AS "documentId",
        title, properties, blocks, deleted
      FROM report_version_documents
      WHERE report_id = ${reportId} AND version <= ${revision}
        AND (${documentId ?? null}::text IS NULL OR document_id = ${documentId ?? null})
      ORDER BY document_id, version DESC
    ) latest
    WHERE NOT deleted
    ORDER BY "documentId"
  `;
}
