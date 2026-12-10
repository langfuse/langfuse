import { z } from "zod";
import { ReportDocumentIdSchema } from "@/src/features/reports/schema";
import { validateReport } from "@/src/features/reports/server/services/reportService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { withReportToolErrors } from "../withReportToolErrors";

const schema = z.strictObject({ reportId: ReportDocumentIdSchema });

export const [validateReportTool, handleValidateReport] = defineHaloOnlyTool({
  name: "validateReport",
  action: "reports:read",
  description:
    "Check whether the latest draft can be published. If valid, pass the returned revision to publishReport.",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: true },
  handler: (input, { projectId, userId }) =>
    withReportToolErrors(() =>
      validateReport({ ...input, projectId, ownerId: userId }),
    ),
});
