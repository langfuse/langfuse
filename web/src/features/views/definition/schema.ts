import { RESOURCE_IDS, RESOURCE_CATALOG } from "../data/resources";
import { z } from "zod";
import { SAMPLE_DATASET_IDS } from "@/src/features/views/gallery/datasets";
import { singleFilter, singleFilterList } from "@langfuse/shared";
import { type DashboardWidgetChartType } from "@langfuse/shared/src/db";

const dashboardWidgetChartTypeValues = [
  "LINE_TIME_SERIES",
  "AREA_TIME_SERIES",
  "BAR_TIME_SERIES",
  "HORIZONTAL_BAR",
  "VERTICAL_BAR",
  "PIE",
  "NUMBER",
  "HISTOGRAM",
  "PIVOT_TABLE",
] as const satisfies readonly DashboardWidgetChartType[];

export const VIEW_LIMITS = {
  maxPages: 12,
  maxTabs: 6,
  maxBlocksPerTab: 24,
  maxRequestsPerPage: 12,
  maxTransformsPerPage: 12,
  maxFilters: 8,
  maxRows: 200,
  maxObservationRows: 50,
  maxTemplateLength: 300,
  maxMarkdownLength: 8000,
  maxFormulaLength: 200,
  maxDefinitionBytes: 256 * 1024,
} as const;

const id = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Use a lowercase id");
const label = z.string().trim().min(1).max(80);
const template = z.string().max(VIEW_LIMITS.maxTemplateLength);
const columnName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/);

/**
 * Equality shorthands remain valid alongside native filters. String values
 * may reference a page parameter, for example `{{agent}}`.
 */
const FILTER_COLUMNS = [
  "type",
  "name",
  "level",
  "environment",
  "traceName",
  "userId",
  "sessionId",
  "providedModelName",
] as const;

const filterTemplate = z.union([
  z.object({ column: z.enum(FILTER_COLUMNS), value: template }).strict(),
  z
    .object({
      column: z.literal("metadata"),
      key: z.string().min(1).max(120),
      value: template,
    })
    .strict(),
  singleFilter,
]);
export type FilterTemplate = z.infer<typeof filterTemplate>;

export const METRIC_VIEWS = ["observations", "traces"] as const;
export const AGGREGATIONS = [
  "count",
  "sum",
  "avg",
  "min",
  "max",
  "p50",
  "p95",
  "uniq",
] as const;

const metricsRequest = z
  .object({
    id,
    kind: z.literal("metrics"),
    label,
    view: z.enum(METRIC_VIEWS),
    metrics: z
      .array(
        z
          .object({
            measure: columnName,
            aggregation: z.enum(AGGREGATIONS),
            as: columnName,
          })
          .strict(),
      )
      .min(1)
      .max(4),
    dimensions: z.array(columnName).max(2),
    timeSeries: z.boolean(),
    filters: z.array(filterTemplate).max(VIEW_LIMITS.maxFilters),
    filterSource: id.optional(),
  })
  .strict();

const observationsRequest = z
  .object({
    id,
    kind: z.literal("observations"),
    label,
    filters: z.array(filterTemplate).max(VIEW_LIMITS.maxFilters),
    limit: z.number().int().min(1).max(VIEW_LIMITS.maxObservationRows),
    filterSource: id.optional(),
  })
  .strict();

const traceRequest = z
  .object({
    id,
    kind: z.literal("trace"),
    label,
    traceId: template,
  })
  .strict();

const sampleRequest = z
  .object({
    id,
    kind: z.literal("sample"),
    label,
    dataset: z.enum(SAMPLE_DATASET_IDS),
    filters: z
      .array(z.object({ column: columnName, value: template }).strict())
      .max(VIEW_LIMITS.maxFilters),
    filterSource: id.optional(),
  })
  .strict();

const resourceRequest = z
  .object({
    id,
    kind: z.literal("resource"),
    label,
    resource: z.enum(RESOURCE_IDS),
    resourceId: template.optional(),
    filters: z.array(filterTemplate).max(VIEW_LIMITS.maxFilters).optional(),
    limit: z.number().int().min(1).max(VIEW_LIMITS.maxRows),
    filterSource: id.optional(),
  })
  .strict();

const requestSchema = z.discriminatedUnion("kind", [
  metricsRequest,
  observationsRequest,
  traceRequest,
  sampleRequest,
  resourceRequest,
]);
export type ViewRequest = z.infer<typeof requestSchema>;

const joinTransform = z
  .object({
    id,
    kind: z.literal("join"),
    label,
    left: id,
    right: id,
    on: columnName,
  })
  .strict();

const computeTransform = z
  .object({
    id,
    kind: z.literal("compute"),
    label,
    input: id,
    columns: z
      .array(
        z
          .object({
            name: columnName,
            formula: z.string().min(1).max(VIEW_LIMITS.maxFormulaLength),
          })
          .strict(),
      )
      .max(6),
    sortBy: columnName.optional(),
    sortDirection: z.enum(["asc", "desc"]).optional(),
    limit: z.number().int().min(1).max(VIEW_LIMITS.maxRows).optional(),
  })
  .strict();

const transformSchema = z.discriminatedUnion("kind", [
  joinTransform,
  computeTransform,
]);
export type ViewTransform = z.infer<typeof transformSchema>;

export const UNITS = ["none", "ms", "s", "usd", "percent", "datetime"] as const;
export type ViewUnit = (typeof UNITS)[number];

const link = z
  .object({
    page: id,
    /** Column whose value becomes the target page parameter. */
    param: columnName.optional(),
    open: z.enum(["navigate", "popup"]),
  })
  .strict();
export type ViewLink = z.infer<typeof link>;

const layout = z
  .object({
    x: z.number().int().min(0).max(11),
    y: z.number().int().min(0).max(500),
    w: z.number().int().min(2).max(12),
    h: z.number().int().min(1).max(40),
  })
  .strict();

const blockBase = { id, layout };

const chartBlock = z
  .object({
    ...blockBase,
    kind: z.literal("chart"),
    title: label,
    description: z.string().max(200).optional(),
    input: id,
    chartType: z.enum(dashboardWidgetChartTypeValues),
    /** Time or category column. Empty for a single number. */
    x: columnName.optional(),
    /** Optional breakdown column for multi-series charts. */
    series: columnName.optional(),
    y: columnName,
    unit: z.enum(UNITS),
  })
  .strict();

const markdownBlock = z
  .object({
    ...blockBase,
    kind: z.literal("markdown"),
    title: z.string().max(80),
    content: z.string().max(VIEW_LIMITS.maxMarkdownLength),
    input: id.optional(),
    renderRows: z.enum(["first", "each"]).optional(),
  })
  .strict();

const cardsBlock = z
  .object({
    ...blockBase,
    kind: z.literal("cards"),
    title: label,
    input: id,
    titleColumn: columnName,
    scoreLevelColumn: columnName.optional(),
    stats: z
      .array(
        z.object({ column: columnName, label, unit: z.enum(UNITS) }).strict(),
      )
      .max(4),
    link: link.optional(),
  })
  .strict();

const tableBlock = z
  .object({
    ...blockBase,
    kind: z.literal("table"),
    title: label,
    input: id,
    columns: z
      .array(
        z
          .object({
            column: columnName,
            label,
            unit: z.enum(UNITS),
            display: z.literal("scoreLevel").optional(),
          })
          .strict(),
      )
      .min(1)
      .max(8),
    link: link.optional(),
  })
  .strict();

const eventsTableBlock = z
  .object({
    ...blockBase,
    kind: z.literal("eventsTable"),
    title: label,
    filters: z.array(filterTemplate).max(VIEW_LIMITS.maxFilters),
    filterSource: id.optional(),
  })
  .strict();

const filterBlock = z
  .object({
    ...blockBase,
    kind: z.literal("filter"),
    title: label,
    defaultFilters: singleFilterList
      .refine(
        (value) => value.length <= VIEW_LIMITS.maxFilters,
        "Too many default filters",
      )
      .optional(),
  })
  .strict();

const traceBlock = z
  .object({
    ...blockBase,
    kind: z.literal("trace"),
    title: label,
    /** Usually the page parameter, for example `{{traceId}}`. */
    traceId: template,
  })
  .strict();

const blockSchema = z.discriminatedUnion("kind", [
  chartBlock,
  markdownBlock,
  cardsBlock,
  tableBlock,
  eventsTableBlock,
  traceBlock,
  filterBlock,
]);
export type ViewBlock = z.infer<typeof blockSchema>;
export type BlockKind = ViewBlock["kind"];

/** Widgets that accept the rows produced by a request or transform. */
export function acceptsDataInput(
  block: ViewBlock,
): block is Extract<
  ViewBlock,
  { kind: "chart" | "cards" | "table" | "markdown" }
> {
  return block.kind === "markdown" || "input" in block;
}

const tabSchema = z
  .object({
    id,
    title: label,
    blocks: z.array(blockSchema).max(VIEW_LIMITS.maxBlocksPerTab),
  })
  .strict();
export type ViewTab = z.infer<typeof tabSchema>;

const pageSchema = z
  .object({
    id,
    title: label,
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    param: z.object({ name: columnName, label }).strict().optional(),
    requests: z.array(requestSchema).max(VIEW_LIMITS.maxRequestsPerPage),
    transforms: z.array(transformSchema).max(VIEW_LIMITS.maxTransformsPerPage),
    tabs: z.array(tabSchema).min(1).max(VIEW_LIMITS.maxTabs),
    patchLayout: z
      .record(
        z.string().regex(/^(?:block:)?[a-z][a-z0-9_]{0,39}$/),
        z
          .object({
            x: z.number().min(0).max(20000),
            y: z.number().min(0).max(20000),
          })
          .strict(),
      )
      .refine(
        (value) =>
          Object.keys(value).length <=
          VIEW_LIMITS.maxRequestsPerPage +
            VIEW_LIMITS.maxTransformsPerPage +
            VIEW_LIMITS.maxBlocksPerTab * VIEW_LIMITS.maxTabs,
        "Too many module positions",
      )
      .optional(),
  })
  .strict();
export type ViewPage = z.infer<typeof pageSchema>;

const definitionSchema = z
  .object({
    version: z.literal(3),
    pages: z.array(pageSchema).min(1).max(VIEW_LIMITS.maxPages),
  })
  .strict();
export type ViewDefinition = z.infer<typeof definitionSchema>;

function referenceErrors(definition: ViewDefinition): string[] {
  const errors: string[] = [];
  const pageIds = new Set<string>();
  const slugs = new Set<string>();
  for (const page of definition.pages) {
    if (pageIds.has(page.id)) errors.push(`Duplicate page id ${page.id}`);
    if (slugs.has(page.slug)) errors.push(`Duplicate page path ${page.slug}`);
    pageIds.add(page.id);
    slugs.add(page.slug);
  }
  for (const page of definition.pages) {
    const nodes = new Set<string>();
    for (const node of [...page.requests, ...page.transforms]) {
      if (nodes.has(node.id))
        errors.push(`${page.title}: duplicate data id ${node.id}`);
      nodes.add(node.id);
    }
    // Transforms may only read earlier nodes, so the data graph has no cycles.
    const available = new Set(page.requests.map((request) => request.id));
    for (const transform of page.transforms) {
      const inputs =
        transform.kind === "join"
          ? [transform.left, transform.right]
          : [transform.input];
      for (const input of inputs) {
        if (!available.has(input))
          errors.push(
            `${transform.label} reads unknown or later data ${input}`,
          );
      }
      available.add(transform.id);
    }
    const filterIds = new Set(
      page.tabs.flatMap((tab) =>
        tab.blocks
          .filter((block) => block.kind === "filter")
          .map((block) => block.id),
      ),
    );
    for (const request of page.requests) {
      if (request.kind === "resource") {
        const resource = RESOURCE_CATALOG[request.resource];
        if (resource.resourceIdRequired && !request.resourceId?.trim())
          errors.push(
            `${request.label} needs ${resource.resourceIdLabel?.toLowerCase() ?? "a resource id"}`,
          );
        if (request.filterSource && !resource.supportsFilters)
          errors.push(`${request.label} does not accept connected filters`);
        if ((request.filters?.length ?? 0) > 0 && !resource.supportsFilters)
          errors.push(`${request.label} does not accept request filters`);
      }
      if (
        "filterSource" in request &&
        request.filterSource &&
        !filterIds.has(request.filterSource)
      )
        errors.push(`${request.label} reads an unknown filter widget`);
    }
    const blockIds = new Set<string>();
    for (const tab of page.tabs) {
      for (const block of tab.blocks) {
        if (blockIds.has(block.id))
          errors.push(`${page.title}: duplicate block id ${block.id}`);
        blockIds.add(block.id);
        if (
          "input" in block &&
          block.input !== undefined &&
          !nodes.has(block.input)
        )
          errors.push(`${block.title || block.id} reads unknown data`);
        if (
          "filterSource" in block &&
          block.filterSource &&
          !filterIds.has(block.filterSource)
        )
          errors.push(`${block.title} reads an unknown filter widget`);
        if ("link" in block && block.link && !pageIds.has(block.link.page))
          errors.push(`${block.title} links to an unknown page`);
      }
    }
  }
  return errors;
}

export function parseViewDefinition(
  value: unknown,
): { ok: true; definition: ViewDefinition } | { ok: false; error: string } {
  if (JSON.stringify(value ?? null).length > VIEW_LIMITS.maxDefinitionBytes)
    return { ok: false, error: "View definition is too large" };
  const parsed = definitionSchema.safeParse(upgradeDefinition(value));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: issue
        ? `${issue.path.join(".")}: ${issue.message}`
        : "Invalid view definition",
    };
  }
  const errors = referenceErrors(parsed.data);
  if (errors.length > 0) return { ok: false, error: errors[0]! };
  return { ok: true, definition: parsed.data };
}

/** Legacy page-wide filters have no implicit counterpart in the typed graph. */
function upgradeDefinition(value: unknown): unknown {
  if (
    !value ||
    typeof value !== "object" ||
    !("version" in value) ||
    value.version !== 2 ||
    !("pages" in value) ||
    !Array.isArray(value.pages)
  )
    return value;
  return {
    ...value,
    version: 3,
    pages: value.pages.map((page: unknown) => {
      if (!page || typeof page !== "object") return page;
      const upgraded = { ...page } as Record<string, unknown>;
      delete upgraded.filterBar;
      if (Array.isArray(upgraded.requests))
        upgraded.requests = upgraded.requests.map((request: unknown) => {
          if (!request || typeof request !== "object") return request;
          const next = { ...request } as Record<string, unknown>;
          delete next.applyPageFilters;
          return next;
        });
      return upgraded;
    }),
  };
}
