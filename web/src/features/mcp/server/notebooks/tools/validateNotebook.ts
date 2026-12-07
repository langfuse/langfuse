import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { notebookDocumentId } from "@/src/features/notebooks/schema";
import { validateNotebook } from "@/src/features/notebooks/server/services/notebookService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { UserInputError } from "../../../core/errors";

const schema = z.strictObject({ notebookId: notebookDocumentId });

export const [validateNotebookTool, handleValidateNotebook] =
  defineHaloOnlyTool({
    name: "validate_notebook",
    action: "notebooks:read",
    description:
      "Check whether the latest draft can be published. Use the returned revision when requesting approval to publish.",
    baseSchema: schema,
    inputSchema: schema,
    annotations: { readOnlyHint: true },
    handler: async (input, { projectId, userId }) => {
      try {
        return await validateNotebook({ ...input, projectId, ownerId: userId });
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
