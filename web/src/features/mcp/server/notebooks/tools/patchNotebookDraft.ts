import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { decodeNotebookBlockLine } from "@/src/features/notebooks/fns/decodeNotebookBlockLine";
import {
  inboxPropertyDisplay,
  MAX_NOTEBOOK_BLOCKS,
  MAX_NOTEBOOK_DOCUMENTS,
  notebookDocumentId,
  notebookDocumentLabel,
  notebookDocumentSchema,
  notebookDraftSchema,
  notebookPropertySchema,
  notebookVersion,
} from "@/src/features/notebooks/schema";
import {
  readLatestDraft,
  saveDraft,
} from "@/src/features/notebooks/server/services/notebookService";
import { UserInputError } from "../../../core/errors";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";

const block = z.strictObject({
  id: notebookDocumentId,
  schema: z.string(),
  props: z.record(z.string(), z.unknown()),
  content: z.array(z.unknown()).optional(),
});
const blockEdit = z.strictObject({
  op: z.enum(["upsert", "delete"]),
  blockId: notebookDocumentId.optional(),
  block: block.optional(),
});
const documentEdit = z.strictObject({
  op: z.enum(["upsert", "delete"]),
  documentId: notebookDocumentId,
  title: notebookDocumentLabel.optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  blocks: z.array(blockEdit).max(MAX_NOTEBOOK_BLOCKS).optional(),
});
const baseSchema = z.strictObject({
  notebookId: notebookDocumentId.optional(),
  title: notebookDocumentLabel.optional(),
  baseRevision: notebookVersion.optional(),
  layout: z
    .strictObject({
      kind: z.enum(["default", "inbox"]),
      propertySchema: notebookPropertySchema.optional(),
      documentIds: z.array(notebookDocumentId).optional(),
      propertyDisplay: z.array(inboxPropertyDisplay).optional(),
    })
    .optional(),
  documents: z.array(documentEdit).max(MAX_NOTEBOOK_DOCUMENTS).optional(),
});

// MCP tool definitions cannot advertise unions, but runtime validation can.
const schema = baseSchema.extend({
  documents: z
    .array(
      z.discriminatedUnion("op", [
        z.strictObject({
          op: z.literal("delete"),
          documentId: notebookDocumentId,
        }),
        documentEdit.extend({
          op: z.literal("upsert"),
          blocks: z
            .array(
              z.discriminatedUnion("op", [
                z.strictObject({
                  op: z.literal("delete"),
                  blockId: notebookDocumentId,
                }),
                z.strictObject({
                  op: z.literal("upsert"),
                  block,
                }),
              ]),
            )
            .max(MAX_NOTEBOOK_BLOCKS)
            .optional(),
        }),
      ]),
    )
    .max(MAX_NOTEBOOK_DOCUMENTS)
    .optional(),
});

export const [patchNotebookDraftTool, handlePatchNotebookDraft] =
  defineHaloOnlyTool({
    name: "patchNotebookDraft",
    description:
      "Apply a small batch of edits to a notebook draft. To create, provide a title and upsert the 'main' document with a title (or supply an inbox layout and its documents). To edit, pass notebookId and the latest baseRevision from getNotebook or the previous patch. Omit layout and documents you do not want to change; a supplied layout replaces the old one. For document edits use op and documentId. For block edits use op='upsert' with the complete block object (id, schema, props, and content for text blocks), or op='delete' with blockId. For chart@1, set props.config to the dashboard multiQuery widget config (see getDashboardWidgetGuide) and props.timeRange to {fromTimestamp, toTimestamp} using ISO timestamps. New blocks append and existing blocks retain their position. To edit a nested block, replace its enclosing top-level row. Each batch returns a new unpublished revision. After the last batch, call validateNotebook, then request approval to publish that revision with publishNotebook.",
    action: "notebooks:CUD",
    baseSchema,
    inputSchema: schema,
    annotations: { readOnlyHint: false },
    handler: async ({ layout, documents: edits, ...input }, context) => {
      try {
        const owner = { projectId: context.projectId, ownerId: context.userId };
        const current = input.notebookId
          ? await readLatestDraft({ ...owner, notebookId: input.notebookId })
          : undefined;
        if (current && input.baseRevision !== current.number) {
          throw new UserInputError(
            "The notebook has changed. Reload before patching.",
          );
        }
        if (!layout && (edits?.length ?? 0) === 0) {
          throw new UserInputError(
            "Provide a layout or at least one document edit.",
          );
        }
        if (
          layout?.kind === "default" &&
          (layout.documentIds !== undefined ||
            layout.propertyDisplay !== undefined)
        ) {
          throw new UserInputError(
            "Default layouts cannot specify documentIds or propertyDisplay.",
          );
        }
        const documents = new Map(
          current?.documents.map(
            ({ documentId, title, properties, jsonl }) =>
              [documentId, { documentId, title, properties, jsonl }] as const,
          ),
        );
        const blockIdentity = z.object({ id: notebookDocumentId });
        for (const edit of edits ?? []) {
          const { documentId } = edit;
          if (edit.op === "delete") {
            if (!documents.delete(documentId)) {
              throw new UserInputError(
                `Document '${documentId}' does not exist.`,
              );
            }
            continue;
          }
          const previous = documents.get(documentId);
          const title = edit.title ?? previous?.title;
          if (title === undefined) {
            throw new UserInputError(
              `New document '${documentId}' requires a title.`,
            );
          }
          let jsonl = previous?.jsonl ?? "";
          if (edit.blocks && edit.blocks.length > 0) {
            const lines = new Map<string, string>();
            for (const line of jsonl.split("\n")) {
              const decoded = decodeNotebookBlockLine(line);
              if (decoded.kind === "empty") continue;
              const block = blockIdentity.safeParse(
                decoded.kind === "decoded" ? decoded.value : undefined,
              );
              if (!block.success || lines.has(block.data.id)) {
                throw new UserInputError(
                  `Document '${documentId}' contains invalid block data.`,
                );
              }
              lines.set(block.data.id, line);
            }
            for (const change of edit.blocks) {
              if (change.op === "upsert") {
                lines.set(change.block.id, JSON.stringify(change.block));
              } else if (!lines.delete(change.blockId)) {
                throw new UserInputError(
                  `Top-level block '${change.blockId}' does not exist in '${documentId}'.`,
                );
              }
            }
            jsonl = [...lines.values()].join("\n");
          }
          const document = notebookDocumentSchema.parse({
            documentId,
            title,
            properties: edit.properties ?? previous?.properties,
            jsonl,
          });
          documents.set(documentId, document);
        }
        const draftLayout = (() => {
          if (!layout) return current?.layout ?? { kind: "default" };
          if (layout.kind === "default") {
            return { kind: "default", propertySchema: layout.propertySchema };
          }
          return {
            kind: "inbox",
            documents: layout.documentIds,
            propertyDisplay: layout.propertyDisplay,
            propertySchema: layout.propertySchema,
          };
        })();
        const draft = notebookDraftSchema.parse({
          layout: draftLayout,
          documents: [...documents.values()],
        });
        const result = await saveDraft({
          ...input,
          ...owner,
          actor: { apiKeyId: context.apiKeyId, orgId: context.orgId },
          draft,
        });
        return {
          ...result,
          url: `/project/${encodeURIComponent(context.projectId)}/notebooks/${result.notebookId}`,
        };
      } catch (error) {
        if (error instanceof z.ZodError) {
          throw new UserInputError(
            error.issues
              .map(({ path, message }) => `${path.join(".")}: ${message}`)
              .join("; "),
          );
        }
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
