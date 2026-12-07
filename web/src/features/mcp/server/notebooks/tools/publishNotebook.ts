import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  notebookDocumentId,
  notebookVersion,
} from "@/src/features/notebooks/schema";
import { publishNotebook } from "@/src/features/notebooks/server/services/notebookService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { UserInputError } from "../../../core/errors";

const schema = z.strictObject({
  notebookId: notebookDocumentId,
  revision: notebookVersion,
});

export const [publishNotebookTool, handlePublishNotebook] = defineHaloOnlyTool({
  name: "publish_notebook",
  description:
    "After approval, publish the exact revision returned by validate_notebook. If the draft changed, validate it and request approval again.",
  action: "notebooks:CUD",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: false },
  handler: async (input, context) => {
    try {
      return await publishNotebook({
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
