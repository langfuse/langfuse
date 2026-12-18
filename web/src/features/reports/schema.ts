import { z } from "zod";
import { eventsTableSingleFilterList, isoDateTime } from "@langfuse/shared";
import { multiQueryConfigSaveSchema } from "@langfuse/shared/dashboards";

export const MAIN_REPORT_DOCUMENT = "main";
export const MAX_REPORT_DOCUMENT_BYTES = 512_000;
export const MAX_REPORT_DOCUMENTS = 50;
export const MAX_REPORT_BLOCKS = 500;
export const MAX_REPORT_NESTING = 64;

export const ReportDocumentIdSchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);

export const ReportVersionSchema = z.number().int().min(1).max(2_147_483_647);

function hasSupportedReportUnicode(value: string) {
  return !/[\0\uD800-\uDFFF]/u.test(value);
}

export const ReportDocumentLabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine(hasSupportedReportUnicode, "Unsupported Unicode character.");

export const InboxPropertyDisplaySchema = z.strictObject({
  key: ReportDocumentLabelSchema,
  label: ReportDocumentLabelSchema,
  inboxAlign: z.enum(["start", "end"]).optional(),
  options: z
    .array(
      z.strictObject({
        value: ReportDocumentLabelSchema,
        tone: z.enum(["neutral", "info", "success", "warning", "danger"]),
      }),
    )
    .max(32)
    .refine(
      (options) =>
        new Set(options.map(({ value }) => value)).size === options.length,
      "Property options must be unique.",
    )
    .optional(),
});

const PropertyRuleSchema = z
  .strictObject({
    type: z.enum(["string", "boolean", "number", "enum"]),
    required: z.boolean().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    values: z
      .array(
        z
          .string()
          .max(120)
          .refine(hasSupportedReportUnicode, "Unsupported Unicode character."),
      )
      .min(1)
      .max(32)
      .refine(
        (values) => new Set(values).size === values.length,
        "Enum values must be unique.",
      )
      .optional(),
  })
  .refine(
    (rule) => (rule.type === "enum") === (rule.values !== undefined),
    "Enum rules must declare values; other rules cannot.",
  )
  .refine(
    (rule) =>
      rule.type === "number" ||
      (rule.min === undefined && rule.max === undefined),
    "Only number rules can declare min or max.",
  )
  .refine(
    (rule) =>
      rule.min === undefined || rule.max === undefined || rule.min <= rule.max,
    "A numeric property's min must be less than or equal to its max.",
  );

export const ReportPropertySchema = z
  .record(ReportDocumentLabelSchema, PropertyRuleSchema)
  .refine(
    (rules) => Object.keys(rules).length <= 32,
    "Too many property rules.",
  );

export const ReportLayoutSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("default"),
    propertySchema: ReportPropertySchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("inbox"),
    propertySchema: ReportPropertySchema.optional(),
    propertyDisplay: z
      .array(InboxPropertyDisplaySchema)
      .max(16)
      .refine(
        (fields) =>
          new Set(fields.map(({ key }) => key)).size === fields.length,
        "Property keys must be unique.",
      )
      .optional(),
    documents: z
      .array(ReportDocumentIdSchema)
      .max(MAX_REPORT_DOCUMENTS)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Document IDs must be unique.",
      ),
  }),
]);

export function hasValidDocumentPropertyDepth(value: unknown) {
  const pending = [{ value, depth: 0 }];
  while (pending.length > 0) {
    const entry = pending.pop();
    if (!entry) break;
    if (entry.depth > MAX_REPORT_NESTING) return false;
    if (typeof entry.value !== "object" || entry.value === null) continue;
    for (const child of Object.values(entry.value)) {
      pending.push({ value: child, depth: entry.depth + 1 });
    }
  }
  return true;
}

const DocumentPropertiesSchema = z
  .unknown()
  .refine(
    hasValidDocumentPropertyDepth,
    "Document properties are nested too deeply.",
  )
  .pipe(z.record(z.string(), z.json()));

export const ReportDocumentSchema = z.strictObject({
  documentId: ReportDocumentIdSchema,
  title: ReportDocumentLabelSchema,
  properties: DocumentPropertiesSchema.default({}),
  jsonl: z.string().max(MAX_REPORT_DOCUMENT_BYTES),
});

export const ReportDraftSchema = z.strictObject({
  layout: ReportLayoutSchema,
  documents: z
    .array(ReportDocumentSchema)
    .min(1)
    .max(MAX_REPORT_DOCUMENTS)
    .refine(
      (documents) =>
        new Set(documents.map(({ documentId }) => documentId)).size ===
        documents.length,
      "Document IDs must be unique.",
    ),
});

const LinkAttrsSchema = z.strictObject({
  href: z.string(),
  title: z.string().nullable().optional(),
});
const ImageAttrsSchema = z.strictObject({
  src: z.string(),
  alt: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
});

const MarkSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.enum(["bold", "strong", "em", "code"]) }),
  z.strictObject({ type: z.literal("link"), attrs: LinkAttrsSchema }),
]);

const InlineNodeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("text"),
    text: z.string().min(1),
    marks: z.array(MarkSchema).optional(),
  }),
  z.strictObject({
    type: z.literal("hard_break"),
    marks: z.array(MarkSchema).optional(),
  }),
  z.strictObject({
    type: z.literal("image"),
    attrs: ImageAttrsSchema,
    marks: z.array(MarkSchema).optional(),
  }),
]);

const ParagraphSchema = z.strictObject({
  type: z.literal("paragraph"),
  content: z.array(InlineNodeSchema).optional(),
});
const HeadingSchema = z.strictObject({
  type: z.literal("heading"),
  attrs: z.strictObject({ level: z.number().int().min(1).max(6) }),
  content: z.array(InlineNodeSchema).optional(),
});
const CodeBlockSchema = z.strictObject({
  type: z.literal("code_block"),
  content: z
    .array(z.strictObject({ type: z.literal("text"), text: z.string().min(1) }))
    .optional(),
});
const RuleSchema = z.strictObject({ type: z.literal("horizontal_rule") });

type ListItem = {
  type: "list_item";
  content: [z.infer<typeof ParagraphSchema>, ...ReportTextBlockNode[]];
};
type ReportTextBlockNode =
  | z.infer<
      | typeof ParagraphSchema
      | typeof HeadingSchema
      | typeof CodeBlockSchema
      | typeof RuleSchema
    >
  | { type: "blockquote"; content: ReportTextBlockNode[] }
  | { type: "bullet_list"; content: ListItem[] }
  | { type: "ordered_list"; attrs?: { order: number }; content: ListItem[] };
export type ReportTextNode =
  | ReportTextBlockNode
  | ListItem
  | z.infer<typeof InlineNodeSchema>;

const ReportTextBlockNodeSchema: z.ZodType<ReportTextBlockNode> = z.lazy(() => {
  const listItemSchema = z.strictObject({
    type: z.literal("list_item"),
    content: z.tuple([ParagraphSchema], ReportTextBlockNodeSchema),
  });
  return z.discriminatedUnion("type", [
    ParagraphSchema,
    HeadingSchema,
    CodeBlockSchema,
    RuleSchema,
    z.strictObject({
      type: z.literal("blockquote"),
      content: z.array(ReportTextBlockNodeSchema).min(1),
    }),
    z.strictObject({
      type: z.literal("bullet_list"),
      content: z.array(listItemSchema).min(1),
    }),
    z.strictObject({
      type: z.literal("ordered_list"),
      attrs: z
        .strictObject({ order: z.number().int().nonnegative() })
        .optional(),
      content: z.array(listItemSchema).min(1),
    }),
  ]);
});

const EmptyPropsSchema = z.strictObject({});
const TextContentSchema = z.array(ReportTextBlockNodeSchema);
const StoredTextBlockSchema = z.strictObject({
  id: ReportDocumentIdSchema,
  schema: z.literal("text@1"),
  props: EmptyPropsSchema,
  content: TextContentSchema,
});

const StoredChartBlockSchema = z.strictObject({
  id: ReportDocumentIdSchema,
  schema: z.literal("chart@1"),
  props: z.strictObject({
    config: multiQueryConfigSaveSchema,
    timeRange: z
      .strictObject({
        fromTimestamp: isoDateTime({ offset: true }),
        toTimestamp: isoDateTime({ offset: true }),
      })
      .refine(
        ({ fromTimestamp, toTimestamp }) =>
          new Date(fromTimestamp) < new Date(toTimestamp),
        "Chart start time must be before its end time.",
      ),
  }),
});

const StaticTablePropsSchema = z
  .strictObject({
    columns: z.array(ReportDocumentLabelSchema).min(1).max(20),
    rows: z
      .array(
        z.strictObject({
          id: ReportDocumentIdSchema,
          cells: z.array(z.union([z.string().max(2048), z.number()])).max(20),
        }),
      )
      .max(500),
  })
  .refine(
    ({ columns, rows }) =>
      new Set(rows.map(({ id }) => id)).size === rows.length &&
      rows.every(({ cells }) => cells.length === columns.length),
    "Table rows must have unique IDs and match the column count.",
  );

const ObservationTableFieldSchema = z.enum([
  "id",
  "traceId",
  "name",
  "type",
  "level",
  "startTime",
]);
const LiveTablePropsSchema = z.strictObject({
  source: z.strictObject({
    kind: z.literal("query"),
    query: z.strictObject({
      schema: z.literal("observations@1"),
      // Accepted for existing table@1 blocks; columns control the output.
      select: z.array(ObservationTableFieldSchema).min(1).max(6).optional(),
      lookbackHours: z.number().int().min(1).max(336),
      limit: z.number().int().min(1).max(100),
      name: z.string().min(1).max(256).optional(),
      filters: eventsTableSingleFilterList.optional(),
    }),
  }),
  columns: z
    .array(
      z.strictObject({
        field: ObservationTableFieldSchema,
        label: ReportDocumentLabelSchema,
      }),
    )
    .min(1)
    .max(6),
});

const StoredTableBlockSchema = z.strictObject({
  id: ReportDocumentIdSchema,
  schema: z.literal("table@1"),
  props: z.union([StaticTablePropsSchema, LiveTablePropsSchema]),
});

const CtaDescriptionSchema = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .refine(hasSupportedReportUnicode, "Unsupported Unicode character.");

const CtaActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("halo"),
    label: ReportDocumentLabelSchema.optional(),
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(4_000)
      .refine(hasSupportedReportUnicode, "Unsupported Unicode character."),
  }),
  z.strictObject({
    kind: z.literal("coding_agent"),
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(8_000)
      .refine(hasSupportedReportUnicode, "Unsupported Unicode character."),
  }),
]);

const StoredCtaBlockSchema = z.strictObject({
  id: ReportDocumentIdSchema,
  schema: z.literal("cta@1"),
  props: z.strictObject({
    title: ReportDocumentLabelSchema,
    description: CtaDescriptionSchema.optional(),
    action: CtaActionSchema,
  }),
});

const RowBlockSchema = z.strictObject({
  id: ReportDocumentIdSchema,
  schema: z.literal("row@1"),
});

export const ReportRowEnvelopeSchema = z.object({
  schema: z.literal("row@1"),
  props: z.object({
    children: z.array(z.unknown()),
  }),
});

export type ReportBlock =
  | z.infer<
      | typeof StoredTextBlockSchema
      | typeof StoredChartBlockSchema
      | typeof StoredTableBlockSchema
      | typeof StoredCtaBlockSchema
    >
  | (z.infer<typeof RowBlockSchema> & {
      props: {
        children: ReportBlock[];
      };
    });

export const StoredReportBlockSchema: z.ZodType<ReportBlock> =
  z.discriminatedUnion("schema", [
    StoredTextBlockSchema,
    StoredChartBlockSchema,
    StoredTableBlockSchema,
    StoredCtaBlockSchema,
    RowBlockSchema.extend({
      props: z.strictObject({
        get children(): z.ZodType<ReportBlock[]> {
          return z.array(StoredReportBlockSchema).max(MAX_REPORT_BLOCKS);
        },
      }),
    }),
  ]);
