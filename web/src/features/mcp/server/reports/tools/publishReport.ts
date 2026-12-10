import { z } from "zod";
import { reportDocumentId, reportVersion } from "@/src/features/reports/schema";
import { publishReport } from "@/src/features/reports/server/services/reportService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { withReportToolErrors } from "../withReportToolErrors";

const schema = z.strictObject({
  reportId: reportDocumentId,
  revision: reportVersion,
});

export const [publishReportTool, handlePublishReport] = defineHaloOnlyTool({
  name: "publishReport",
  description:
    "Publish the revision returned by validateReport and get its report URL. If the draft changed, validate the latest revision before retrying.",
  action: "reports:CUD",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: false },
  handler: (input, context) =>
    withReportToolErrors(() =>
      publishReport({
        ...input,
        projectId: context.projectId,
        ownerId: context.userId,
        actor: { apiKeyId: context.apiKeyId, orgId: context.orgId },
      }),
    ),
});
