import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { env } from "@/src/env.mjs";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { INTERNAL_FEATURE_FLAG } from "@/src/features/feature-flags/available-flags";
import {
  getFeaturePreviewOptOutFlag,
  hasInternalAccess,
} from "@/src/features/feature-flags/utils";
import { authorize } from "@/src/features/rbac/authorize";
import type { ServerContext } from "../../types";
import type { McpFeatureModule } from "../tools";
import { getReportTool, handleGetReport } from "./tools/getReport";
import {
  getReportDocumentTool,
  handleGetReportDocument,
} from "./tools/getReportDocument";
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
    !context.inAppAgent
  )
    return false;
  const userId =
    context.inAppAgent.permissions === "automation"
      ? context.inAppAgent.owner?.id
      : principal.userId;
  if (!userId) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, featureFlags: true },
  });
  if (!user) return false;
  const hasFeatureFlag =
    user.featureFlags.includes("reports") &&
    !user.featureFlags.includes(getFeaturePreviewOptOutFlag("reports")) &&
    hasInternalAccess({
      email: user.email,
      isExperimentalFeaturesEnabled:
        env.LANGFUSE_ENABLE_EXPERIMENTAL_FEATURES === "true",
    }) &&
    !user.featureFlags.includes(
      getFeaturePreviewOptOutFlag(INTERNAL_FEATURE_FLAG),
    );
  if (!hasFeatureFlag || !context.orgId || !context.projectId) return false;

  return authorize(
    { policies: [await getPoliciesForUser(prisma, userId)] },
    OrganizationId(context.orgId),
    "reports:read",
    ProjectId(context.projectId),
  ).success;
}

export const reportsFeature = {
  name: "reports",
  toolset: "reports",
  isEnabled: canUseReports,
  description: "Author and validate Halo reports.",
  tools: [
    { definition: getReportTool, handler: handleGetReport },
    { definition: getReportDocumentTool, handler: handleGetReportDocument },
    { definition: patchReportDraftTool, handler: handlePatchReportDraft },
    { definition: validateReportTool, handler: handleValidateReport },
  ],
} as const satisfies McpFeatureModule;
