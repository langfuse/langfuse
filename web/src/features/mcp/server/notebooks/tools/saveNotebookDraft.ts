import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  inboxPropertyDisplay,
  notebookDocumentId,
  notebookDocumentLabel,
  notebookDocumentSchema,
  notebookDraftSchema,
  notebookPropertySchema,
  notebookVersion,
} from "@/src/features/notebooks/schema";
import { saveDraft } from "@/src/features/notebooks/server/services/notebookService";
import { UserInputError } from "../../../core/errors";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";

const schema = z.strictObject({
  notebookId: notebookDocumentId.optional(),
  title: notebookDocumentLabel.optional(),
  baseRevision: notebookVersion.optional(),
  layout: z.strictObject({
    kind: z.enum(["default", "inbox"]),
    propertySchema: notebookPropertySchema.optional(),
    documentIds: z.array(notebookDocumentId).optional(),
    propertyDisplay: z.array(inboxPropertyDisplay).optional(),
  }),
  documents: z.array(
    notebookDocumentSchema.extend({
      // MCP tool definitions cannot advertise the recursive JSON union.
      properties: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});

export const [saveNotebookDraftTool, handleSaveNotebookDraft] =
  defineHaloOnlyTool({
    name: "save_notebook_draft",
    description:
      "Save a complete notebook draft, not a patch. Provide title to create, or notebookId and baseRevision from get_notebook to edit. Keep hidden documents and the existing layout.propertySchema unless intentionally changing them. If a property schema is set, every document must follow it. Write one block per JSONL line with id, schema, and props (plus content for text blocks). Share the returned link for review.",
    action: "notebooks:CUD",
    baseSchema: schema,
    inputSchema: schema,
    annotations: { readOnlyHint: false },
    handler: async ({ layout, documents, ...input }, context) => {
      try {
        if (
          layout.kind === "default" &&
          (layout.documentIds !== undefined ||
            layout.propertyDisplay !== undefined)
        ) {
          throw new UserInputError(
            "Default layouts cannot specify documentIds or propertyDisplay.",
          );
        }
        const draft = notebookDraftSchema.parse({
          layout:
            layout.kind === "default"
              ? { kind: "default", propertySchema: layout.propertySchema }
              : {
                  kind: "inbox",
                  documents: layout.documentIds,
                  propertyDisplay: layout.propertyDisplay,
                  propertySchema: layout.propertySchema,
                },
          documents,
        });
        const result = await saveDraft({
          ...input,
          projectId: context.projectId,
          ownerId: context.userId,
          actor: { apiKeyId: context.apiKeyId, orgId: context.orgId },
          draft,
        });
        return {
          ...result,
          url: `/project/${encodeURIComponent(context.projectId)}/notebooks/${result.notebookId}`,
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
