import { reportDocumentReadSchema as schema } from "@/src/features/reports/reportAuthoringSchemas";
import { getReportDocumentSlice } from "@/src/features/reports/server/services/reportAuthoringService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { withReportToolErrors } from "../withReportToolErrors";

export const [getReportDocumentTool, handleGetReportDocument] =
  defineHaloOnlyTool({
    name: "getReportDocument",
    description:
      "Read blocks from one report document. Use blockId for one block (including nested blocks), startLine/endLine for an inclusive 1-based range, or afterBlockId/beforeBlockId for exclusive top-level bounds. Defaults to the first 10 blocks. To page, use nextStartLine as startLine with the same revision and endLine.",
    action: "reports:read",
    baseSchema: schema,
    inputSchema: schema,
    annotations: { readOnlyHint: true },
    handler: (input, { projectId, userId }) =>
      withReportToolErrors(() =>
        getReportDocumentSlice(input, { projectId, viewerId: userId }),
      ),
  });
