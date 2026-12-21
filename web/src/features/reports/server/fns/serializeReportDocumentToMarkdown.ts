import { type z } from "zod";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import {
  type applyMultiQueryFormulas,
  isFormulaSeriesId,
} from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { groupedMetricTable } from "@/src/features/dashboard-blocks/multi-query/multiQueryTable";
import { multiQueryFormatter } from "@/src/features/dashboard-blocks/multi-query/multiQueryPresentation";
import { toFullMetricString } from "@/src/features/widgets/chart-library/utils";
import { assertUnreachable, parseReportLink } from "@langfuse/shared";
import {
  MAX_REPORT_NESTING,
  type InboxPropertyDisplaySchema,
  type ReportBlock,
  ReportRowEnvelopeSchema,
  type ReportTextNode,
  StoredReportBlockSchema,
} from "../../schema";
import { getReportProperties } from "../../fns/getReportProperties";
import { isLiveTableProps } from "../../fns/isLiveTableProps";
import { renderReportChartSvg } from "./renderReportChartSvg";

type InboxPropertyDisplay = z.output<typeof InboxPropertyDisplaySchema>;

const NO_CHART_DATA_FALLBACK = "_No data for this chart._";
const NO_MATCHING_ROWS_FALLBACK = "_No matching rows._";
const UNSUPPORTED_BLOCK_FALLBACK = "_Unsupported block._";
type MultiQueryChartResult = ReturnType<typeof applyMultiQueryFormulas>;

type ResolvedReportBlockData =
  | {
      kind: "liveTable";
      status: "ready";
      columns: string[];
      rows: { id: string; cells: (string | number)[] }[];
    }
  | {
      kind: "liveTable";
      status: "unavailable";
      reason: string;
    }
  | {
      kind: "chart";
      status: "ready";
      config: MultiQueryTab;
      timeRange: { fromTimestamp: string; toTimestamp: string };
      result: MultiQueryChartResult;
    }
  | {
      kind: "chart";
      status: "unavailable";
      reason: string;
    };

export type ReportExportDocument = {
  documentId: string;
  title: string;
  properties: unknown;
  blocks: unknown[];
  resolvedBlocks: Record<string, ResolvedReportBlockData>;
};

type SerializedReportAsset = {
  path: string;
  content: string;
};

type ChartSerializationMode = "bundle" | "inline";

export type ReportExportLinkContext = {
  projectId: string;
  reportId: string;
  revision: number;
  appOrigin: string | undefined;
  basePath: string;
  documentFilenames?: ReadonlyMap<string, string>;
};

type BlockSerializationContext = {
  resolvedBlocks: Record<string, ResolvedReportBlockData>;
  chartMode: ChartSerializationMode;
  assetPrefix: string;
  usedAssetPaths: Set<string>;
  assets: SerializedReportAsset[];
  links: ReportExportLinkContext;
};

function normalizeBasePath(basePath: string): string {
  const trimmed = basePath.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function toAbsoluteAppUrl(
  pathWithQueryAndHash: string,
  appOrigin: string | undefined,
  basePath: string,
): string | undefined {
  if (!appOrigin) return undefined;
  const normalizedBase = normalizeBasePath(basePath);
  const normalizedPath = pathWithQueryAndHash.startsWith("/")
    ? pathWithQueryAndHash
    : `/${pathWithQueryAndHash}`;
  const fullPath =
    normalizedBase &&
    (normalizedPath === normalizedBase ||
      normalizedPath.startsWith(`${normalizedBase}/`))
      ? normalizedPath
      : `${normalizedBase}${normalizedPath}`;
  return `${appOrigin.replace(/\/+$/, "")}${fullPath}`;
}

function resolveMarkdownLink(
  href: string,
  links: ReportExportLinkContext,
): string | undefined {
  const parsed = parseReportLink(href, {
    projectId: links.projectId,
    reportId: links.reportId,
    origin: links.appOrigin,
    basePath: links.basePath || undefined,
  });

  if (parsed.kind === "unsafe") return undefined;

  if (parsed.kind === "document") {
    const hashSuffix = parsed.hash ? `#${encodeURIComponent(parsed.hash)}` : "";
    const bundledFilename = links.documentFilenames?.get(parsed.documentId);
    if (bundledFilename) {
      return `./${bundledFilename}${hashSuffix}`;
    }
    const reportPath = `/project/${encodeURIComponent(links.projectId)}/reports/${encodeURIComponent(links.reportId)}`;
    const documentPath = `${reportPath}/${encodeURIComponent(parsed.documentId)}?revision=${links.revision}${hashSuffix}`;
    return toAbsoluteAppUrl(documentPath, links.appOrigin, links.basePath);
  }

  if (
    parsed.kind === "trace" ||
    parsed.kind === "observation" ||
    parsed.kind === "session" ||
    parsed.kind === "prompt" ||
    parsed.kind === "skill"
  ) {
    return toAbsoluteAppUrl(parsed.href, links.appOrigin, links.basePath);
  }

  if (parsed.kind === "external") {
    try {
      const url = new URL(parsed.href, "https://report.invalid");
      if (url.origin === "https://report.invalid") {
        return toAbsoluteAppUrl(
          `${url.pathname}${url.search}${url.hash}`,
          links.appOrigin,
          links.basePath,
        );
      }
      if (url.protocol === "https:" || url.protocol === "http:") {
        return parsed.href;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  return assertUnreachable(parsed);
}

function escapeMarkdownText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[[\]`*_~]/g, "\\$&");
}

function escapeMarkdownSingleLine(value: string): string {
  return escapeMarkdownText(
    value.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim(),
  );
}

function escapeMarkdownTableCell(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[|[\]`]/g, "\\$&");
}

function escapeMarkdownAlt(value: string): string {
  return value
    .replace(/\r?\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[[\]]/g, "\\$&");
}

function escapeMarkdownLinkDestination(href: string): string {
  return href.replace(/\\/g, "\\\\").replace(/[()]/g, "\\$&");
}

function longestBacktickRun(text: string, minimum: number): number {
  let maxRun = minimum;
  let currentRun = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "`") {
      currentRun += 1;
      if (currentRun > maxRun) maxRun = currentRun;
    } else {
      currentRun = 0;
    }
  }
  return maxRun;
}

function formatCodeSpan(text: string): string {
  const longestRun = longestBacktickRun(text, 0);
  const fence = "`".repeat(longestRun + 1);
  const needsPadding =
    text.startsWith("`") ||
    text.endsWith("`") ||
    (text.startsWith(" ") && text.endsWith(" ") && text.trim().length > 0);
  return needsPadding ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function formatCodeBlock(text: string): string {
  const longestRun = longestBacktickRun(text, 2);
  const fence = "`".repeat(longestRun + 1);
  return `${fence}\n${text}\n${fence}`;
}

function formatMarkdownTable(
  columns: string[],
  rows: (string | number)[][],
): string {
  if (columns.length === 0) return "";
  const header = columns.map((col) => escapeMarkdownTableCell(col));
  const separator = columns.map(() => "---");
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
    ...rows.map(
      (row) =>
        `| ${columns
          .map((_, index) => escapeMarkdownTableCell(String(row[index] ?? "")))
          .join(" | ")} |`,
    ),
  ];
  return lines.join("\n");
}

type TextMark = NonNullable<
  Extract<ReportTextNode, { type: "text" }>["marks"]
>[number];

const MARK_ORDER = {
  code: 0,
  em: 1,
  bold: 2,
  strong: 2,
  link: 3,
} satisfies Record<TextMark["type"], number>;

function wrapEmphasis(text: string, delimiter: "**" | "*"): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!match || match[2]!.length === 0) return text;
  return `${match[1]}${delimiter}${match[2]}${delimiter}${match[3]}`;
}

function serializeInlineNode(
  node: ReportTextNode,
  links: ReportExportLinkContext,
): string {
  if (node.type === "hard_break") return "  \n";
  if (node.type === "image") {
    return node.attrs.alt
      ? `_Image unsupported: ${escapeMarkdownSingleLine(node.attrs.alt)}._`
      : "_Image unsupported._";
  }
  if (node.type === "text") {
    const hasCodeMark =
      node.marks?.some((mark) => mark.type === "code") ?? false;
    const initialText = hasCodeMark ? node.text : escapeMarkdownText(node.text);
    const orderedMarks = node.marks
      ? [...node.marks].sort((a, b) => MARK_ORDER[a.type] - MARK_ORDER[b.type])
      : undefined;
    return (
      orderedMarks?.reduce<string>((current, mark) => {
        if (mark.type === "code") return formatCodeSpan(current);
        if (mark.type === "bold" || mark.type === "strong") {
          return wrapEmphasis(current, "**");
        }
        if (mark.type === "em") return wrapEmphasis(current, "*");
        if (mark.type === "link") {
          const href = resolveMarkdownLink(mark.attrs.href, links);
          if (!href) return current;
          const titlePart = mark.attrs.title
            ? ` "${mark.attrs.title.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
            : "";
          return `[${current}](${escapeMarkdownLinkDestination(href)}${titlePart})`;
        }
        return assertUnreachable(mark.type);
      }, initialText) ?? initialText
    );
  }
  return "";
}

function serializeInlineChildren(
  content: ReportTextNode[] | undefined,
  links: ReportExportLinkContext,
): string {
  return (content ?? [])
    .map((child) => serializeInlineNode(child, links))
    .join("");
}

function prefixLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `${prefix}${line}` : prefix.trimEnd()))
    .join("\n");
}

function serializeListItem(
  item: Extract<ReportTextNode, { type: "list_item" }>,
  marker: string,
  links: ReportExportLinkContext,
): string {
  const indent = " ".repeat(marker.length);
  const blocks = item.content.map((child) =>
    serializeTextBlockNode(child, links),
  );
  const [first = "", ...rest] = blocks;
  const firstLines = first.split("\n");
  const headed = [
    `${marker}${firstLines[0] ?? ""}`,
    ...firstLines.slice(1).map((line) => `${indent}${line}`),
  ].join("\n");
  if (rest.length === 0) return headed;
  const indentedRest = rest
    .map((block) => prefixLines(block, indent))
    .join("\n\n");
  return `${headed}\n\n${indentedRest}`;
}

function serializeTextBlockNode(
  node: ReportTextNode,
  links: ReportExportLinkContext,
): string {
  if (node.type === "paragraph") {
    return serializeInlineChildren(node.content, links);
  }
  if (node.type === "heading") {
    return `${"#".repeat(node.attrs.level)} ${serializeInlineChildren(node.content, links)}`;
  }
  if (node.type === "code_block") {
    const code = (node.content ?? []).map((child) => child.text).join("");
    return formatCodeBlock(code);
  }
  if (node.type === "horizontal_rule") {
    return "---";
  }
  if (node.type === "blockquote") {
    const inner = node.content
      .map((child) => serializeTextBlockNode(child, links))
      .join("\n\n");
    return prefixLines(inner, "> ");
  }
  if (node.type === "bullet_list") {
    return node.content
      .map((item) => serializeListItem(item, "- ", links))
      .join("\n");
  }
  if (node.type === "ordered_list") {
    const start = node.attrs?.order ?? 1;
    return node.content
      .map((item, index) =>
        serializeListItem(item, `${start + index}. `, links),
      )
      .join("\n");
  }
  if (node.type === "list_item") {
    return serializeListItem(node, "- ", links);
  }
  return serializeInlineNode(node, links);
}

function formatUtcRange(timeRange: {
  fromTimestamp: string;
  toTimestamp: string;
}): string {
  const formatPart = (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  };
  return `${formatPart(timeRange.fromTimestamp)} – ${formatPart(timeRange.toTimestamp)}`;
}

function formatChartValue(
  value: number | null,
  unit: string | undefined,
  formula: boolean,
): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return toFullMetricString(
    multiQueryFormatter(unit, formula)(value, { style: "full" }),
  );
}

function serializePivotTableMarkdown(
  config: MultiQueryTab,
  result: MultiQueryChartResult,
): string {
  const grouped = groupedMetricTable(
    result.values,
    config.display.hideUnattributedRows,
    result.status === "complete"
      ? {
          queries: config.queries,
          rowLimit: config.display.rowLimit ?? 100,
        }
      : undefined,
  );
  if (grouped) {
    if (grouped.rows.length === 0) return NO_MATCHING_ROWS_FALLBACK;
    return formatMarkdownTable(
      grouped.columns.map((column) => column.label),
      grouped.rows.map((row) =>
        row.cells.map((cell) => String(cell.value ?? "")),
      ),
    );
  }
  const filtered = config.display.hideUnattributedRows
    ? result.values.filter(
        (row) => !Object.values(row.dimensions).includes(null),
      )
    : result.values;
  if (filtered.length === 0) return NO_MATCHING_ROWS_FALLBACK;
  return formatMarkdownTable(
    ["Time (UTC)", "Query", "Metric", "Breakdown", "Value"],
    filtered.map((row) => [
      row.time ? row.time.slice(0, 16).replace("T", " ") : "—",
      row.queryLabel,
      row.metricLabel,
      row.bin ??
        (Object.values(row.dimensions)
          .map((value) => value ?? "Unknown")
          .join(" · ") ||
          "—"),
      formatChartValue(row.value, row.unit, isFormulaSeriesId(row.seriesId)),
    ]),
  );
}

function serializeNumberChartMarkdown(result: MultiQueryChartResult): string {
  const first = result.values[0];
  if (!first || first.value === null) return "_No measured value._";
  return `**${escapeMarkdownSingleLine(formatChartValue(first.value, first.unit, isFormulaSeriesId(first.seriesId)))}**`;
}

function serializeHistogramChartMarkdown(
  result: MultiQueryChartResult,
): string {
  const rows = result.values
    .filter((row) => row.value !== null)
    .map((row) => [
      row.bin ?? "Unknown bin",
      formatChartValue(row.value, "integer", false),
    ]);
  if (rows.length === 0) return NO_CHART_DATA_FALLBACK;
  return formatMarkdownTable(["Bin", "Count"], rows);
}

function serializeTimeSeriesChartMarkdown(
  result: MultiQueryChartResult,
): string {
  const times =
    result.bucketTimes.length > 0
      ? result.bucketTimes
      : [
          ...new Set(
            result.values
              .map((row) => row.time)
              .filter((time): time is string => Boolean(time)),
          ),
        ].sort();
  if (times.length === 0) return NO_CHART_DATA_FALLBACK;

  const bySeries = new Map<string, Map<string, number | null>>();
  for (const series of result.series) bySeries.set(series.id, new Map());
  for (const row of result.values) {
    if (!row.time) continue;
    bySeries.get(row.seriesId)?.set(row.time, row.value);
  }

  return formatMarkdownTable(
    ["Time (UTC)", ...result.series.map((series) => series.label)],
    times.map((time) => [
      time.slice(0, 16).replace("T", " "),
      ...result.series.map((series) =>
        formatChartValue(
          bySeries.get(series.id)?.get(time) ?? null,
          series.unit,
          isFormulaSeriesId(series.id),
        ),
      ),
    ]),
  );
}

function serializePieChartMarkdown(result: MultiQueryChartResult): string {
  const byId = new Map(result.series.map((series) => [series.id, series]));
  const positive = result.values.filter(
    (row) => row.value !== null && row.value > 0,
  );
  const total = positive.reduce((sum, row) => sum + (row.value ?? 0), 0);
  if (positive.length === 0 || total <= 0) return NO_CHART_DATA_FALLBACK;

  return formatMarkdownTable(
    ["Category", "Value", "Share"],
    positive.map((row) => [
      byId.get(row.seriesId)?.label ?? row.queryLabel,
      formatChartValue(row.value, row.unit, isFormulaSeriesId(row.seriesId)),
      `${(((row.value ?? 0) / total) * 100).toFixed(1)}%`,
    ]),
  );
}

function serializeCategoryChartMarkdown(result: MultiQueryChartResult): string {
  const byId = new Map(result.series.map((series) => [series.id, series]));
  const rows = result.values
    .filter((row) => row.value !== null)
    .map((row) => [
      byId.get(row.seriesId)?.label ?? row.queryLabel,
      formatChartValue(row.value, row.unit, isFormulaSeriesId(row.seriesId)),
    ]);
  if (rows.length === 0) return NO_CHART_DATA_FALLBACK;
  return formatMarkdownTable(["Category", "Value"], rows);
}

const INLINE_CHART_SERIALIZERS = {
  PIVOT_TABLE: serializePivotTableMarkdown,
  NUMBER: (_config, result) => serializeNumberChartMarkdown(result),
  HISTOGRAM: (_config, result) => serializeHistogramChartMarkdown(result),
  LINE_TIME_SERIES: (_config, result) =>
    serializeTimeSeriesChartMarkdown(result),
  AREA_TIME_SERIES: (_config, result) =>
    serializeTimeSeriesChartMarkdown(result),
  BAR_TIME_SERIES: (_config, result) =>
    serializeTimeSeriesChartMarkdown(result),
  PIE: (_config, result) => serializePieChartMarkdown(result),
  VERTICAL_BAR: (_config, result) => serializeCategoryChartMarkdown(result),
  HORIZONTAL_BAR: (_config, result) => serializeCategoryChartMarkdown(result),
} satisfies Record<
  MultiQueryTab["display"]["chartType"],
  (config: MultiQueryTab, result: MultiQueryChartResult) => string
>;

function serializeChartInlineMarkdown(
  config: MultiQueryTab,
  result: MultiQueryChartResult,
): string {
  if (result.values.length === 0 || result.series.length === 0) {
    return NO_CHART_DATA_FALLBACK;
  }
  return INLINE_CHART_SERIALIZERS[config.display.chartType](config, result);
}

function sanitizeAssetSegment(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || "chart";
}

function allocateAssetPath(
  prefix: string,
  blockId: string,
  usedPaths: Set<string>,
): string {
  const baseName = prefix
    ? `${sanitizeAssetSegment(prefix)}-${sanitizeAssetSegment(blockId)}`
    : sanitizeAssetSegment(blockId);
  let candidate = `assets/${baseName}.svg`;
  let suffix = 2;
  while (usedPaths.has(candidate)) {
    candidate = `assets/${baseName}-${suffix}.svg`;
    suffix += 1;
  }
  usedPaths.add(candidate);
  return candidate;
}

function serializeTextBlock(
  block: Extract<ReportBlock, { schema: "text@1" }>,
  links: ReportExportLinkContext,
): string {
  return block.content
    .map((node) => serializeTextBlockNode(node, links))
    .filter((part) => part.length > 0)
    .join("\n\n");
}

function serializeTableBlock(
  block: Extract<ReportBlock, { schema: "table@1" }>,
  resolvedBlocks: Record<string, ResolvedReportBlockData>,
): string {
  if (!isLiveTableProps(block.props)) {
    const table = formatMarkdownTable(
      block.props.columns,
      block.props.rows.map((row) => row.cells),
    );
    return block.props.rows.length > 0 ? table : `${table}\n\n_No rows._`;
  }

  const resolved = resolvedBlocks[block.id];
  if (!resolved || resolved.kind !== "liveTable") {
    return "_Observations unavailable._";
  }
  if (resolved.status === "unavailable") {
    return `_${resolved.reason}_`;
  }
  if (resolved.status === "ready") {
    const table = formatMarkdownTable(
      resolved.columns,
      resolved.rows.map((row) => row.cells),
    );
    return resolved.rows.length > 0
      ? table
      : `${table}\n\n_No observations found._`;
  }
  return assertUnreachable(resolved);
}

function serializeChartBlock(
  block: Extract<ReportBlock, { schema: "chart@1" }>,
  context: BlockSerializationContext,
): string {
  const title = block.props.config.title?.trim() || "Chart";
  const heading = `### ${escapeMarkdownSingleLine(title)}`;
  const rangeLine = `_${formatUtcRange(block.props.timeRange)}_`;
  const resolved = context.resolvedBlocks[block.id];

  if (!resolved || resolved.kind !== "chart") {
    return [heading, rangeLine, "_Chart unavailable._"].join("\n\n");
  }
  if (resolved.status === "unavailable") {
    return [heading, rangeLine, `_${resolved.reason}_`].join("\n\n");
  }
  if (resolved.status !== "ready") {
    return assertUnreachable(resolved);
  }
  if (resolved.config.display.chartType === "PIVOT_TABLE") {
    return [
      heading,
      rangeLine,
      serializePivotTableMarkdown(resolved.config, resolved.result),
    ].join("\n\n");
  }

  if (context.chartMode === "bundle") {
    const svg = renderReportChartSvg({
      title,
      config: resolved.config,
      timeRange: resolved.timeRange,
      result: resolved.result,
    });
    if (svg) {
      const assetPath = allocateAssetPath(
        context.assetPrefix,
        block.id,
        context.usedAssetPaths,
      );
      context.assets.push({ path: assetPath, content: svg });
      return `![${escapeMarkdownAlt(title)}](${assetPath})`;
    }
  }

  return [
    heading,
    rangeLine,
    serializeChartInlineMarkdown(resolved.config, resolved.result),
  ].join("\n\n");
}

function serializeCtaBlock(
  block: Extract<ReportBlock, { schema: "cta@1" }>,
): string {
  const eyebrow =
    block.props.action.kind === "halo"
      ? "Continue in Halo"
      : "Continue in coding agent";
  const lines = [
    `> **${escapeMarkdownSingleLine(eyebrow)}: ${escapeMarkdownSingleLine(block.props.title)}**`,
  ];
  if (block.props.description) {
    lines.push(`> ${escapeMarkdownSingleLine(block.props.description)}`);
  }
  return lines.join("\n");
}

function serializeParsedBlock(
  block: Extract<
    ReportBlock,
    { schema: "text@1" | "table@1" | "chart@1" | "cta@1" }
  >,
  context: BlockSerializationContext,
): string {
  if (block.schema === "text@1")
    return serializeTextBlock(block, context.links);
  if (block.schema === "table@1") {
    return serializeTableBlock(block, context.resolvedBlocks);
  }
  if (block.schema === "chart@1") return serializeChartBlock(block, context);
  if (block.schema === "cta@1") return serializeCtaBlock(block);
  return assertUnreachable(block);
}

function serializeUnknownBlock(
  value: unknown,
  depth: number,
  context: BlockSerializationContext,
): string[] {
  if (depth > MAX_REPORT_NESTING) return [UNSUPPORTED_BLOCK_FALLBACK];

  const row = ReportRowEnvelopeSchema.safeParse(value);
  if (row.success) {
    return row.data.props.children.flatMap((child) =>
      serializeUnknownBlock(child, depth + 1, context),
    );
  }

  const parsed = StoredReportBlockSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.schema === "row@1" ||
    (depth > 0 && parsed.data.schema === "cta@1")
  ) {
    return [UNSUPPORTED_BLOCK_FALLBACK];
  }

  const rendered = serializeParsedBlock(parsed.data, context);
  return rendered ? [rendered] : [];
}

function buildDocumentHeadings({
  reportTitle,
  includeReportTitleHeading,
  documentTitle,
}: {
  reportTitle: string;
  includeReportTitleHeading: boolean;
  documentTitle: string;
}): string[] {
  const safeReportTitle = escapeMarkdownSingleLine(reportTitle);
  const safeDocumentTitle = escapeMarkdownSingleLine(documentTitle);
  if (!includeReportTitleHeading) return [`# ${safeDocumentTitle}`];
  const headings = [`# ${safeReportTitle}`];
  if (documentTitle && documentTitle !== reportTitle) {
    headings.push(`## ${safeDocumentTitle}`);
  }
  return headings;
}

function buildDocumentPropertiesSection(
  properties: unknown,
  propertyDisplay: InboxPropertyDisplay[] | undefined,
): string | null {
  const entries = getReportProperties(properties, propertyDisplay);
  if (entries.length === 0) return null;
  return entries
    .map(
      ({ label, text }) =>
        `- **${escapeMarkdownSingleLine(label)}:** ${escapeMarkdownSingleLine(text ?? "")}`,
    )
    .join("\n");
}

export function serializeReportDocumentToMarkdown({
  reportTitle,
  includeReportTitleHeading,
  document,
  propertyDisplay,
  chartMode,
  assetPrefix,
  usedAssetPaths,
  links,
}: {
  reportTitle: string;
  includeReportTitleHeading: boolean;
  document: ReportExportDocument;
  propertyDisplay: InboxPropertyDisplay[] | undefined;
  chartMode: ChartSerializationMode;
  assetPrefix: string;
  usedAssetPaths: Set<string>;
  links: ReportExportLinkContext;
}): {
  markdown: string;
  assets: SerializedReportAsset[];
} {
  const sections = buildDocumentHeadings({
    reportTitle,
    includeReportTitleHeading,
    documentTitle: document.title,
  });

  const propertiesSection = buildDocumentPropertiesSection(
    document.properties,
    propertyDisplay,
  );
  if (propertiesSection) {
    sections.push(propertiesSection);
  }

  const assets: SerializedReportAsset[] = [];
  const context: BlockSerializationContext = {
    resolvedBlocks: document.resolvedBlocks,
    chartMode,
    assetPrefix,
    usedAssetPaths,
    assets,
    links,
  };
  for (const block of document.blocks) {
    sections.push(...serializeUnknownBlock(block, 0, context));
  }

  return {
    markdown: `${sections.filter((section) => section.length > 0).join("\n\n")}\n`,
    assets,
  };
}
