import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { decodeReportBlockLine } from "@/src/features/reports/fns/decodeReportBlockLine";
import { encodeReportBlocks } from "@/src/features/reports/fns/encodeReportBlocks";
import {
  inboxPropertyDisplay,
  MAX_REPORT_BLOCKS,
  MAX_REPORT_DOCUMENTS,
  reportDocumentId,
  reportDocumentLabel,
  reportDocumentSchema,
  reportDraftSchema,
  reportPropertySchema,
  reportVersion,
} from "@/src/features/reports/schema";
import {
  readLatestDraft,
  saveDraft,
} from "@/src/features/reports/server/services/reportService";
import { UserInputError } from "../../../core/errors";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";

const block = z.strictObject({
  id: reportDocumentId,
  schema: z.string(),
  props: z.record(z.string(), z.unknown()),
  content: z.array(z.unknown()).optional(),
});
const blockEdit = z.strictObject({
  op: z.enum(["upsert", "delete"]),
  blockId: reportDocumentId.optional(),
  block: block.optional(),
});
const documentEdit = z.strictObject({
  op: z.enum(["upsert", "delete"]),
  documentId: reportDocumentId,
  title: reportDocumentLabel.optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  blocks: z.array(blockEdit).max(MAX_REPORT_BLOCKS).optional(),
});
const baseSchema = z.strictObject({
  reportId: reportDocumentId.optional(),
  title: reportDocumentLabel.optional(),
  baseRevision: reportVersion.optional(),
  layout: z
    .strictObject({
      kind: z.enum(["default", "inbox"]),
      propertySchema: reportPropertySchema.optional(),
      documentIds: z.array(reportDocumentId).optional(),
      propertyDisplay: z.array(inboxPropertyDisplay).optional(),
    })
    .optional(),
  documents: z.array(documentEdit).max(MAX_REPORT_DOCUMENTS).optional(),
});

// MCP tool definitions cannot advertise unions, but runtime validation can.
const schema = baseSchema.extend({
  documents: z
    .array(
      z.discriminatedUnion("op", [
        z.strictObject({
          op: z.literal("delete"),
          documentId: reportDocumentId,
        }),
        documentEdit.extend({
          op: z.literal("upsert"),
          blocks: z
            .array(
              z.discriminatedUnion("op", [
                z.strictObject({
                  op: z.literal("delete"),
                  blockId: reportDocumentId,
                }),
                z.strictObject({
                  op: z.literal("upsert"),
                  block,
                }),
              ]),
            )
            .max(MAX_REPORT_BLOCKS)
            .optional(),
        }),
      ]),
    )
    .max(MAX_REPORT_DOCUMENTS)
    .optional(),
});

export const [patchReportDraftTool, handlePatchReportDraft] =
  defineHaloOnlyTool({
    name: "patchReportDraft",
    description:
      "Apply a small batch of edits to a report draft. To create, provide a title and upsert the 'main' document with a title (or supply an inbox layout and its documents). To edit, pass reportId and the latest baseRevision from getReport or the previous patch. Omit layout and documents you do not want to change; a supplied layout replaces the old one. For document edits use op and documentId. For block edits use op='upsert' with the complete block object (id, schema, props, and content for text blocks), or op='delete' with blockId. For chart@1, set props.config to the dashboard multiQuery widget config (see getDashboardWidgetGuide) and props.timeRange to {fromTimestamp, toTimestamp} using ISO timestamps. New blocks append and existing blocks retain their position. To edit a nested block, replace its enclosing top-level row. Each batch returns a new unpublished revision. After the last batch, call validateReport, then request approval to publish that revision with publishReport.",
    action: "reports:CUD",
    baseSchema,
    inputSchema: schema,
    annotations: { readOnlyHint: false },
    handler: async ({ layout, documents: edits, ...input }, context) => {
      try {
        const owner = { projectId: context.projectId, ownerId: context.userId };
        const current = input.reportId
          ? await readLatestDraft({ ...owner, reportId: input.reportId })
          : undefined;
        if (current && input.baseRevision !== current.number) {
          throw new UserInputError(
            "The report has changed. Reload before patching.",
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
            ({ documentId, title, properties, blocks }) =>
              [
                documentId,
                {
                  documentId,
                  title,
                  properties,
                  jsonl: encodeReportBlocks(blocks),
                },
              ] as const,
          ),
        );
        const blockIdentity = z.object({ id: reportDocumentId });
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
              const decoded = decodeReportBlockLine(line);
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
          const document = reportDocumentSchema.parse({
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
        const draft = reportDraftSchema.parse({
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
          url: `/project/${encodeURIComponent(context.projectId)}/reports/${result.reportId}`,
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
