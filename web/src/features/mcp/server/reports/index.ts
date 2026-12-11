import { prisma } from "@langfuse/shared/src/db";
import { env } from "@/src/env.mjs";
import { INTERNAL_FEATURE_FLAG } from "@/src/features/feature-flags/available-flags";
import {
  getFeaturePreviewOptOutFlag,
  hasInternalAccess,
} from "@/src/features/feature-flags/utils";
import type { ServerContext } from "../../types";
import type { McpFeatureModule } from "../tools";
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

async function canUseReports(context: ServerContext) {
  const principal = context.auth?.principal;
  if (
    principal?.kind !== "apiKey" ||
    !principal.isInAppAgentKey ||
    !principal.userId ||
    !context.inAppAgent
  )
    return false;
  const user = await prisma.user.findUnique({
    where: { id: principal.userId },
    select: { email: true, featureFlags: true },
  });
  if (!user) return false;
  return (
    user.featureFlags.includes("reports") &&
    hasInternalAccess({
      email: user.email,
      isExperimentalFeaturesEnabled:
        env.LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES === "true",
    }) &&
    !user.featureFlags.includes(
      getFeaturePreviewOptOutFlag(INTERNAL_FEATURE_FLAG),
    )
  );
}

export const reportsFeature = {
  name: "reports",
  isEnabled: canUseReports,
  description: "Author and publish Halo reports.",
  tools: [
    { definition: getReportTool, handler: handleGetReport },
    { definition: getReportDocumentTool, handler: handleGetReportDocument },
    { definition: patchReportDraftTool, handler: handlePatchReportDraft },
    { definition: validateReportTool, handler: handleValidateReport },
    { definition: publishReportTool, handler: handlePublishReport },
  ],
} as const satisfies McpFeatureModule;
