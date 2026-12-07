import { z } from "zod";
import { eventsTableSingleFilterList } from "@langfuse/shared";
import { MetricsQueryObjectV2 } from "@/src/features/public-api/types/metrics";

export const MAIN_NOTEBOOK_DOCUMENT = "main";
export const MAX_NOTEBOOK_DOCUMENT_BYTES = 512_000;
export const MAX_NOTEBOOK_DOCUMENTS = 50;
export const MAX_NOTEBOOK_BLOCKS = 500;
export const MAX_NOTEBOOK_NESTING = 64;
export const notebookDocumentId = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);
export const notebookVersion = z.number().int().min(1).max(2_147_483_647);

export const notebookDocumentLabel = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((value) => !value.includes("\0"), "NUL characters are not allowed.");

export const inboxPropertyDisplay = z.strictObject({
  key: notebookDocumentLabel,
  label: notebookDocumentLabel,
  inboxAlign: z.enum(["start", "end"]).optional(),
  options: z
    .array(
      z.strictObject({
        value: notebookDocumentLabel,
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

const propertyRule = z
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
          .refine((value) => !value.includes("\0")),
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

export const notebookPropertySchema = z
  .record(notebookDocumentLabel, propertyRule)
  .refine(
    (rules) => Object.keys(rules).length <= 32,
    "Too many property rules.",
  );

export const notebookLayoutSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("default"),
    propertySchema: notebookPropertySchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("inbox"),
    propertySchema: notebookPropertySchema.optional(),
    propertyDisplay: z
      .array(inboxPropertyDisplay)
      .max(16)
      .refine(
        (fields) =>
          new Set(fields.map(({ key }) => key)).size === fields.length,
        "Property keys must be unique.",
      )
      .optional(),
    documents: z
      .array(notebookDocumentId)
      .max(MAX_NOTEBOOK_DOCUMENTS)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Document IDs must be unique.",
      ),
  }),
]);

const documentProperties = z
  .unknown()
  .refine((value) => {
    const pending = [{ value, depth: 0 }];
    while (pending.length > 0) {
      const entry = pending.pop();
      if (!entry) break;
      if (entry.depth > MAX_NOTEBOOK_NESTING) return false;
      if (typeof entry.value !== "object" || entry.value === null) continue;
      for (const child of Object.values(entry.value)) {
        pending.push({ value: child, depth: entry.depth + 1 });
      }
    }
    return true;
  }, "Document properties are nested too deeply.")
  .pipe(z.record(z.string(), z.json()));

export const notebookDocumentSchema = z.strictObject({
  documentId: notebookDocumentId,
  title: notebookDocumentLabel,
  properties: documentProperties.default({}),
  jsonl: z.string().max(MAX_NOTEBOOK_DOCUMENT_BYTES),
});

export const notebookDraftSchema = z.strictObject({
  layout: notebookLayoutSchema,
  documents: z
    .array(notebookDocumentSchema)
    .min(1)
    .max(MAX_NOTEBOOK_DOCUMENTS)
    .refine(
      (documents) =>
        new Set(documents.map(({ documentId }) => documentId)).size ===
        documents.length,
      "Document IDs must be unique.",
    ),
});

const linkAttrs = z.strictObject({
  href: z.string(),
  title: z.string().nullable().optional(),
});
const imageAttrs = z.strictObject({
  src: z.string(),
  alt: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
});

const markSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.enum(["bold", "strong", "em", "code"]) }),
  z.strictObject({ type: z.literal("link"), attrs: linkAttrs }),
]);
export type NotebookTextMark = z.infer<typeof markSchema>;

const inlineNodeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("text"),
    text: z.string().min(1),
    marks: z.array(markSchema).optional(),
  }),
  z.strictObject({
    type: z.literal("hard_break"),
    marks: z.array(markSchema).optional(),
  }),
  z.strictObject({
    type: z.literal("image"),
    attrs: imageAttrs,
    marks: z.array(markSchema).optional(),
  }),
]);

const paragraphSchema = z.strictObject({
  type: z.literal("paragraph"),
  content: z.array(inlineNodeSchema).optional(),
});
const headingSchema = z.strictObject({
  type: z.literal("heading"),
  attrs: z.strictObject({ level: z.number().int().min(1).max(6) }),
  content: z.array(inlineNodeSchema).optional(),
});
const codeBlockSchema = z.strictObject({
  type: z.literal("code_block"),
  content: z
    .array(z.strictObject({ type: z.literal("text"), text: z.string().min(1) }))
    .optional(),
});
const ruleSchema = z.strictObject({ type: z.literal("horizontal_rule") });

type ListItem = {
  type: "list_item";
  content: [z.infer<typeof paragraphSchema>, ...NotebookTextBlockNode[]];
};
export type NotebookTextBlockNode =
  | z.infer<
      | typeof paragraphSchema
      | typeof headingSchema
      | typeof codeBlockSchema
      | typeof ruleSchema
    >
  | { type: "blockquote"; content: NotebookTextBlockNode[] }
  | { type: "bullet_list"; content: ListItem[] }
  | { type: "ordered_list"; attrs?: { order: number }; content: ListItem[] };
export type NotebookTextNode =
  | NotebookTextBlockNode
  | ListItem
  | z.infer<typeof inlineNodeSchema>;

const notebookTextBlockNodeSchema: z.ZodType<NotebookTextBlockNode> = z.lazy(
  () => {
    const listItemSchema = z.strictObject({
      type: z.literal("list_item"),
      content: z.tuple([paragraphSchema], notebookTextBlockNodeSchema),
    });
    return z.discriminatedUnion("type", [
      paragraphSchema,
      headingSchema,
      codeBlockSchema,
      ruleSchema,
      z.strictObject({
        type: z.literal("blockquote"),
        content: z.array(notebookTextBlockNodeSchema).min(1),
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
  },
);

const emptyProps = z.strictObject({});
const textContent = z.array(notebookTextBlockNodeSchema);
const storedTextBlock = z.strictObject({
  id: notebookDocumentId,
  schema: z.literal("text@1"),
  props: emptyProps,
  content: textContent,
});

const storedChartBlock = z.strictObject({
  id: notebookDocumentId,
  schema: z.literal("chart@1"),
  props: z
    .strictObject({
      title: z.string().max(250).optional(),
      query: MetricsQueryObjectV2.safeExtend({
        schema: z.literal("metrics@2"),
      }).strict(),
      display: z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.enum(["line", "bar"]) }),
        z.strictObject({
          kind: z.literal("big-number"),
          format: z.discriminatedUnion("style", [
            z.strictObject({ style: z.enum(["decimal", "percent"]) }),
            z.strictObject({
              style: z.literal("currency"),
              currency: z.string().regex(/^[A-Z]{3}$/),
            }),
          ]),
          caption: z.string().max(250).optional(),
        }),
      ]),
    })
    .refine(
      ({ display, query }) =>
        display.kind !== "line" || query.timeDimension !== null,
      {
        message: "Line charts require a query time dimension.",
        path: ["query"],
      },
    )
    .refine(
      ({ display, query }) =>
        display.kind !== "big-number" ||
        (query.metrics.length === 1 &&
          query.dimensions.length === 0 &&
          query.timeDimension === null),
      {
        message:
          "Big numbers require one metric and no dimensions or time buckets.",
        path: ["query"],
      },
    ),
});

const staticTableProps = z
  .strictObject({
    columns: z.array(notebookDocumentLabel).min(1).max(20),
    rows: z
      .array(
        z.strictObject({
          id: notebookDocumentId,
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

const observationTableField = z.enum([
  "id",
  "traceId",
  "name",
  "type",
  "level",
  "startTime",
]);
const liveTableProps = z.strictObject({
  source: z.strictObject({
    kind: z.literal("query"),
    query: z.strictObject({
      schema: z.literal("observations@1"),
      // Accepted for existing table@1 blocks; columns control the output.
      select: z.array(observationTableField).min(1).max(6).optional(),
      lookbackHours: z.number().int().min(1).max(336),
      limit: z.number().int().min(1).max(100),
      name: z.string().min(1).max(256).optional(),
      filters: eventsTableSingleFilterList.optional(),
    }),
  }),
  columns: z
    .array(
      z.strictObject({
        field: observationTableField,
        label: notebookDocumentLabel,
      }),
    )
    .min(1)
    .max(6),
});

const storedTableBlock = z.strictObject({
  id: notebookDocumentId,
  schema: z.literal("table@1"),
  props: z.union([staticTableProps, liveTableProps]),
});

const storedEmbedBlock = z.strictObject({
  id: notebookDocumentId,
  schema: z.literal("embed@1"),
  props: z.strictObject({
    target: z.discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("trace"),
        id: z.string().min(1).max(2048),
      }),
      z.strictObject({
        kind: z.literal("session"),
        id: z.string().min(1).max(2048),
      }),
    ]),
  }),
});

const storedButtonBlock = z.strictObject({
  id: notebookDocumentId,
  schema: z.literal("button@1"),
  props: z.strictObject({
    label: z.string().trim().min(1).max(100),
  }),
});

const rowBlock = z.strictObject({
  id: notebookDocumentId,
  schema: z.literal("row@1"),
});

export type NotebookBlock =
  | z.infer<
      | typeof storedTextBlock
      | typeof storedChartBlock
      | typeof storedTableBlock
      | typeof storedEmbedBlock
      | typeof storedButtonBlock
    >
  | (z.infer<typeof rowBlock> & {
      props: {
        children: NotebookBlock[];
      };
    });

export const storedNotebookBlockSchema: z.ZodType<NotebookBlock> =
  z.discriminatedUnion("schema", [
    storedTextBlock,
    storedChartBlock,
    storedTableBlock,
    storedEmbedBlock,
    storedButtonBlock,
    rowBlock.extend({
      props: z.strictObject({
        get children(): z.ZodType<NotebookBlock[]> {
          return z.array(storedNotebookBlockSchema).max(MAX_NOTEBOOK_BLOCKS);
        },
      }),
    }),
  ]);
