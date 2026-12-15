import { z } from "zod";
import {
  InboxPropertyDisplaySchema,
  MAX_REPORT_BLOCKS,
  MAX_REPORT_DOCUMENTS,
  ReportDocumentIdSchema,
  ReportDocumentLabelSchema,
  ReportPropertySchema,
  ReportVersionSchema,
} from "./schema";

const lineNumber = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const reportDocumentReadSchema = z.strictObject({
  reportId: ReportDocumentIdSchema,
  documentId: ReportDocumentIdSchema,
  revision: ReportVersionSchema.optional(),
  blockId: ReportDocumentIdSchema.optional(),
  propertiesOnly: z.literal(true).optional(),
  startLine: lineNumber.optional(),
  endLine: lineNumber.optional(),
  afterBlockId: ReportDocumentIdSchema.optional(),
  beforeBlockId: ReportDocumentIdSchema.optional(),
  limit: z.number().int().min(1).max(25).optional(),
});

const block = z.strictObject({
  id: ReportDocumentIdSchema,
  schema: z.string(),
  props: z.record(z.string(), z.unknown()),
  content: z.array(z.unknown()).optional(),
});
const blockEdit = z.strictObject({
  op: z.enum(["upsert", "delete"]),
  blockId: ReportDocumentIdSchema.optional(),
  block: block.optional(),
});
const documentEdit = z.strictObject({
  op: z.enum(["upsert", "delete"]),
  documentId: ReportDocumentIdSchema,
  title: ReportDocumentLabelSchema.optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  blocks: z.array(blockEdit).max(MAX_REPORT_BLOCKS).optional(),
});
export const reportDraftPatchBaseSchema = z.strictObject({
  reportId: ReportDocumentIdSchema.optional(),
  title: ReportDocumentLabelSchema.optional(),
  baseRevision: ReportVersionSchema.optional(),
  layout: z
    .strictObject({
      kind: z.enum(["default", "inbox"]),
      propertySchema: ReportPropertySchema.optional(),
      documentIds: z.array(ReportDocumentIdSchema).optional(),
      propertyDisplay: z.array(InboxPropertyDisplaySchema).optional(),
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
          documentId: ReportDocumentIdSchema,
        }),
        documentEdit.extend({
          op: z.literal("upsert"),
          blocks: z
            .array(
              z.discriminatedUnion("op", [
                z.strictObject({
                  op: z.literal("delete"),
                  blockId: ReportDocumentIdSchema,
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
