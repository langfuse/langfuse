import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { reportDocumentId } from "@/src/features/reports/schema";
import { validateReport } from "@/src/features/reports/server/services/reportService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { UserInputError } from "../../../core/errors";

const schema = z.strictObject({ reportId: reportDocumentId });

export const [validateReportTool, handleValidateReport] = defineHaloOnlyTool({
  name: "validateReport",
  action: "reports:read",
  description:
    "Check whether the latest draft can be published. Use the returned revision when requesting approval to publish.",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: true },
  handler: async (input, { projectId, userId }) => {
    try {
      return await validateReport({ ...input, projectId, ownerId: userId });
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
