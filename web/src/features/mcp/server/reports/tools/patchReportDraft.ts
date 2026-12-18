import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { authorize } from "@/src/features/rbac/authorize";
import {
  reportDraftPatchBaseSchema as baseSchema,
  reportDraftPatchSchema as schema,
} from "@/src/features/reports/reportAuthoringSchemas";
import { patchReportDraft } from "@/src/features/reports/server/services/reportAuthoringService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { withReportToolErrors } from "../withReportToolErrors";

export const [patchReportDraftTool, handlePatchReportDraft] =
  defineHaloOnlyTool({
    name: "patchReportDraft",
    description:
      "Create or edit a report draft. To create, supply a report title and either a titled main document or an inbox layout with its documents. To edit, pass reportId and the latest revision as baseRevision. A supplied layout replaces the existing layout. Upsert whole blocks or delete by blockId; replace the top-level row to edit nested blocks. For chart@1, use the multiQuery config from getDashboardWidgetGuide and set timeRange with ISO fromTimestamp/toTimestamp. For cta@1 (top-level only, not inside row@1), set props { title, description?, action } where action is { kind: 'halo', label?, prompt } or { kind: 'coding_agent', prompt }; the reader appends report provenance automatically. In text@1 link marks, link between documents in the same report with doc:<documentId>, ./<documentId>, or the full report document URL (validateReport requires every target documentId to exist). Links to traces, observations, sessions, prompts, skills, and report documents render as inline pills labeled with the entity's title, so keep explanatory prose outside the link mark. Returns a new draft revision.",
    action: "reports:CUD",
    baseSchema,
    inputSchema: schema,
    annotations: { readOnlyHint: false },
    handler: (input, { projectId, userId, apiKeyId, orgId }) =>
      withReportToolErrors(async () => {
        const readDecision = authorize(
          { policies: [await getPoliciesForUser(prisma, userId)] },
          OrganizationId(orgId),
          "reports:read",
          ProjectId(projectId),
        );
        if (!readDecision.success) throw readDecision.error;
        return patchReportDraft(
          input,
          { projectId, ownerId: userId },
          { apiKeyId, orgId },
        );
      }),
  });
