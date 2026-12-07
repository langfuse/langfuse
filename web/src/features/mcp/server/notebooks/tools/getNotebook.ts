import { prisma } from "@langfuse/shared/src/db";
import { z } from "zod";
import {
  notebookDocumentId,
  notebookLayoutSchema,
} from "@/src/features/notebooks/schema";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { UserInputError } from "../../../core/errors";

const schema = z.strictObject({ notebookId: notebookDocumentId });

export const [getNotebookTool, handleGetNotebook] = defineHaloOnlyTool({
  name: "getNotebook",
  description:
    "Read a compact overview of the latest notebook draft, including IDs and titles of hidden documents. Use the returned revision as baseRevision for patchNotebookDraft, or pass it to getNotebookDocument to read selected content.",
  action: "notebooks:read",
  baseSchema: schema,
  inputSchema: schema,
  annotations: { readOnlyHint: true },
  handler: async ({ notebookId }, { projectId, userId }) => {
    const revision = await prisma.notebookRevision.findFirst({
      where: {
        notebookId,
        notebook: { projectId, ownerId: userId },
      },
      orderBy: { number: "desc" },
      select: {
        number: true,
        publishedAt: true,
        layout: true,
        notebook: { select: { title: true } },
        documents: {
          orderBy: { documentId: "asc" },
          select: { documentId: true, title: true },
        },
      },
    });
    if (!revision) throw new UserInputError("Notebook not found.");
    const layout = notebookLayoutSchema.parse(revision.layout);
    return {
      notebookId,
      title: revision.notebook.title,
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
      documents: revision.documents,
    };
  },
});
