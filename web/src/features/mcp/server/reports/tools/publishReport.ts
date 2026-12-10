import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { reportDocumentId, reportVersion } from "@/src/features/reports/schema";
import { publishReport } from "@/src/features/reports/server/services/reportService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { UserInputError } from "../../../core/errors";

const schema = z.strictObject({
  reportId: reportDocumentId,
  revision: reportVersion,
});

export const [publishReportTool, handlePublishReport] = defineHaloOnlyTool({
  name: "publishReport",
  description:
    "After approval, publish the exact revision returned by validateReport. If the draft changed, validate it and request approval again.",
  action: "reports:CUD",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: false },
  handler: async (input, context) => {
    try {
      return await publishReport({
        ...input,
        projectId: context.projectId,
        ownerId: context.userId,
        actor: { apiKeyId: context.apiKeyId, orgId: context.orgId },
      });
    } catch (error) {
      if (
        error instanceof TRPCError &&
        ["BAD_REQUEST", "CONFLICT", "NOT_FOUND"].includes(error.code)
      ) {
        throw new UserInputError(error.message);
      }
      throw error;
    }
  },
});
