import type { McpFeatureModule } from "../tools";
import { haloUser } from "../../core/define-halo-only-tool";
import { getReportTool, handleGetReport } from "./tools/getReport";
import {
  getReportDocumentTool,
  handleGetReportDocument,
} from "./tools/getReportDocument";
import { handlePublishReport, publishReportTool } from "./tools/publishReport";
import {
  handlePatchReportDraft,
  patchReportDraftTool,
} from "./tools/patchReportDraft";
import {
  handleValidateReport,
  validateReportTool,
} from "./tools/validateReport";

export const reportsFeature = {
  name: "reports",
  description: "Author and publish Halo reports.",
  isEnabled: (context) => Boolean(haloUser(context)),
  tools: [
    { definition: getReportTool, handler: handleGetReport },
    { definition: getReportDocumentTool, handler: handleGetReportDocument },
    { definition: patchReportDraftTool, handler: handlePatchReportDraft },
    { definition: validateReportTool, handler: handleValidateReport },
    { definition: publishReportTool, handler: handlePublishReport },
  ],
} as const satisfies McpFeatureModule;
