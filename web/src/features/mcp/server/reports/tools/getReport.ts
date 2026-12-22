import { z } from "zod";
import { formatReportLayout } from "@/src/features/reports/fns/formatReportLayout";
import { ReportDocumentIdSchema } from "@/src/features/reports/schema";
import { getReportOverview } from "@/src/features/reports/server/services/reportAuthoringService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { withReportToolErrors } from "../withReportToolErrors";

const schema = z.strictObject({ reportId: ReportDocumentIdSchema });

export const [getReportTool, handleGetReport] = defineHaloOnlyTool({
  name: "getReport",
  description:
    "Inspect the latest report revision's layout and document IDs, including hidden documents. Pass revision to getReportDocument to read content, or use it as baseRevision in patchReportDraft.",
  action: "reports:read",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: true },
  handler: ({ reportId }, { projectId, userId }) =>
    withReportToolErrors(async () => {
      const { layout, ...report } = await getReportOverview({
        reportId,
        projectId,
        viewerId: userId,
      });
      return { ...report, layout: formatReportLayout(layout) };
    }),
});
