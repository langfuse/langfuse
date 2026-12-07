import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  notebookDocumentId,
  notebookLayoutSchema,
} from "@/src/features/notebooks/schema";
import { readLatestDraft } from "@/src/features/notebooks/server/services/notebookService";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { UserInputError } from "../../../core/errors";

const schema = z.strictObject({ notebookId: notebookDocumentId });

export const [getNotebookTool, handleGetNotebook] = defineHaloOnlyTool({
  name: "get_notebook",
  description:
    "Read the latest notebook draft, including hidden documents. Call before editing and use the returned revision as baseRevision.",
  action: "notebooks:read",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: true },
  handler: async (input, { projectId, userId }) => {
    try {
      const revision = await readLatestDraft({
        ...input,
        projectId,
        ownerId: userId,
      });
      const layout = notebookLayoutSchema.parse(revision.layout);
      return {
        notebookId: input.notebookId,
        revision: revision.number,
        publishedAt: revision.publishedAt,
        layout:
          layout.kind === "default"
            ? layout
            : {
                kind: layout.kind,
                documentIds: layout.documents,
                propertyDisplay: layout.propertyDisplay,
                propertySchema: layout.propertySchema,
              },
        documents: revision.documents.map(
          ({ documentId, title, jsonl, properties }) => ({
            documentId,
            title,
            jsonl,
            properties,
          }),
        ),
      };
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
