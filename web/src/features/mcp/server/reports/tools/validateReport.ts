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
    "Validate the latest saved report revision and return its revision number along with any non-blocking authoring warnings (for example, overly long or text-heavy table columns) to review before finishing.",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: true },
  handler: (input, { projectId, userId }) =>
    withReportToolErrors(() =>
      validateReport({ ...input, projectId, viewerId: userId }),
    ),
});
