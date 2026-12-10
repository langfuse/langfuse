import { prisma } from "@langfuse/shared/src/db";
import { z } from "zod";
import {
  reportDocumentId,
  reportLayoutSchema,
} from "@/src/features/reports/schema";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { UserInputError } from "../../../core/errors";

const schema = z.strictObject({ reportId: reportDocumentId });

export const [getReportTool, handleGetReport] = defineHaloOnlyTool({
  name: "getReport",
  description:
    "Read a compact overview of the latest report draft, including IDs and titles of hidden documents. Use the returned revision as baseRevision for patchReportDraft, or pass it to getReportDocument to read selected content.",
  action: "reports:read",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: true },
  handler: async ({ reportId }, { projectId, userId }) => {
    const revision = await prisma.reportRevision.findFirst({
      where: {
        reportId,
        report: { projectId, ownerId: userId },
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
    if (!revision) throw new UserInputError("Report not found.");
    const layout = reportLayoutSchema.parse(revision.layout);
    return {
      reportId,
      title: revision.report.title,
      revision: revision.number,
      publishedAt: revision.publishedAt,
      layout:
        layout.kind === "default"
          ? layout
          : {
              kind: layout.kind,
              documentIds: layout.documents,
              propertyDisplay: layout.propertyDisplay,
              propertySchema: layout.propertySchema,
            },
      documents: revision.documents,
    };
  },
});
