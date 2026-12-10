import { z } from "zod";
import {
  inboxPropertyDisplay,
  MAX_REPORT_BLOCKS,
  MAX_REPORT_DOCUMENTS,
  reportDocumentId,
  reportDocumentLabel,
  reportPropertySchema,
  reportVersion,
} from "./schema";

const lineNumber = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const reportDocumentReadSchema = z.strictObject({
  reportId: reportDocumentId,
  documentId: reportDocumentId,
  revision: reportVersion.optional(),
  blockId: reportDocumentId.optional(),
  startLine: lineNumber.optional(),
  endLine: lineNumber.optional(),
  afterBlockId: reportDocumentId.optional(),
  beforeBlockId: reportDocumentId.optional(),
  limit: z.number().int().min(1).max(25).optional(),
});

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
export const reportDraftPatchBaseSchema = z.strictObject({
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
export const reportDraftPatchSchema = reportDraftPatchBaseSchema.extend({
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
