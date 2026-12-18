import {
  assertUnreachable,
  BaseError,
  parseReportLink,
} from "@langfuse/shared";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import PDFDocument from "pdfkit";
import SVGtoPDF from "svg-to-pdfkit";
import { type z } from "zod";
import {
  type applyMultiQueryFormulas,
  isFormulaSeriesId,
} from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { multiQueryFormatter } from "@/src/features/dashboard-blocks/multi-query/multiQueryPresentation";
import { groupedMetricTable } from "@/src/features/dashboard-blocks/multi-query/multiQueryTable";
import { toFullMetricString } from "@/src/features/widgets/chart-library/utils";
import { getReportProperties } from "../../fns/getReportProperties";
import { isLiveTableProps } from "../../fns/isLiveTableProps";
import {
  type InboxPropertyDisplaySchema,
  MAX_REPORT_NESTING,
  type ReportBlock,
  ReportRowEnvelopeSchema,
  type ReportTextNode,
  StoredReportBlockSchema,
} from "../../schema";
import { MAX_EXPORT_UNCOMPRESSED_BYTES } from "../exportLimits";
import { type ReportExportSnapshot } from "./buildReportMarkdownExport";
import { renderReportChartSvg } from "./renderReportChartSvg";
import { type ReportExportDocument } from "./serializeReportDocumentToMarkdown";

export type ReportPdfExportArtifact = {
  kind: "pdf";
  filename: string;
  bytes: Buffer;
};

type InboxPropertyDisplay = z.output<typeof InboxPropertyDisplaySchema>;
type MultiQueryChartResult = ReturnType<typeof applyMultiQueryFormulas>;
type ResolvedReportBlockData = ReportExportDocument["resolvedBlocks"][string];

type PdfLinkTarget =
  | { kind: "url"; href: string }
  | { kind: "destination"; name: string };

type InlineRun = {
  text: string;
  bold: boolean;
  italic: boolean;
  code: boolean;
  link?: PdfLinkTarget;
};

type TableCell = {
  text: string;
  link?: PdfLinkTarget;
};

type PdfRenderContext = {
  doc: PDFKit.PDFDocument;
  snapshot: ReportExportSnapshot;
  documentDestinations: ReadonlyMap<string, string>;
  resolvedBlocks: Record<string, ResolvedReportBlockData>;
};

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const PAGE_MARGINS = {
  top: 52,
  bottom: 56,
  left: 48,
  right: 48,
} as const;
const CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGINS.left - PAGE_MARGINS.right;
const CONTENT_BOTTOM_Y = PAGE_HEIGHT - PAGE_MARGINS.bottom;
const MAX_CONTENT_HEIGHT = CONTENT_BOTTOM_Y - PAGE_MARGINS.top;

const COLORS = {
  textPrimary: "#0f172a",
  textBody: "#1e293b",
  textMuted: "#64748b",
  link: "#2563eb",
  border: "#e2e8f0",
  borderStrong: "#cbd5e1",
  surface: "#f8fafc",
  zebra: "#fcfcfd",
  codeBg: "#f1f5f9",
} as const;

const PROPERTY_BADGE_STYLES = {
  danger: { bg: "#fee2e2", text: "#991b1b" },
  warning: { bg: "#fef3c7", text: "#92400e" },
  success: { bg: "#dcfce7", text: "#166534" },
  info: { bg: "#dbeafe", text: "#1e40af" },
  neutral: { bg: "#f1f5f9", text: "#334155" },
} as const;

const HEADING_STYLES = {
  1: { fontSize: 16, spaceBefore: 14, spaceAfter: 6 },
  2: { fontSize: 14, spaceBefore: 12, spaceAfter: 5 },
  3: { fontSize: 12, spaceBefore: 10, spaceAfter: 4 },
  4: { fontSize: 11, spaceBefore: 8, spaceAfter: 3 },
  5: { fontSize: 10, spaceBefore: 7, spaceAfter: 3 },
  6: { fontSize: 9.5, spaceBefore: 6, spaceAfter: 2 },
} as const;

function getHeadingStyle(level: number) {
  if (level <= 1) return HEADING_STYLES[1];
  if (level === 2) return HEADING_STYLES[2];
  if (level === 3) return HEADING_STYLES[3];
  if (level === 4) return HEADING_STYLES[4];
  if (level === 5) return HEADING_STYLES[5];
  return HEADING_STYLES[6];
}

// Windows-1252 (WinAnsi) codepoints above 0xFF that PDFKit's built-in Type1
// Helvetica and Courier fonts encode natively.
const WIN_ANSI_EXTENDED = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022,
  0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const UNICODE_ASCII_FALLBACKS: Record<string, string> = {
  "\u00a0": " ",
  "\u200b": "",
  "\u200c": "",
  "\u200d": "",
  "\ufeff": "",
  "\u2192": "->",
  "\u2190": "<-",
  "\u2194": "<->",
  "\u21d2": "=>",
  "\u2265": ">=",
  "\u2264": "<=",
  "\u2260": "!=",
  "\u2248": "~",
  "\u2713": "[x]",
  "\u2714": "[x]",
  "\u2717": "[ ]",
  "\u2718": "[ ]",
};

function escapeXmlFragment(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function sanitizePdfText(value: string): string {
  let out = "";
  for (const ch of value) {
    const mapped = UNICODE_ASCII_FALLBACKS[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (
      code === 0x09 ||
      code === 0x0a ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa1 && code <= 0xff) ||
      WIN_ANSI_EXTENDED.has(code)
    ) {
      out += ch;
    } else if (code !== 0x0d) {
      out += "?";
    }
  }
  return out;
}

// Preserves existing XML markup while XML-escaping any ASCII fallbacks (such
// as `<=`, `<-`, `->`) so already-escaped SVG text and attributes stay valid.
function sanitizeSvgMarkupForPdf(svg: string): string {
  let out = "";
  for (const ch of svg) {
    const mapped = UNICODE_ASCII_FALLBACKS[ch];
    if (mapped !== undefined) {
      out += escapeXmlFragment(mapped);
      continue;
    }
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (
      code === 0x09 ||
      code === 0x0a ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa1 && code <= 0xff) ||
      WIN_ANSI_EXTENDED.has(code)
    ) {
      out += ch;
    } else if (code !== 0x0d) {
      out += "?";
    }
  }
  return out;
}

function slugifyFilename(value: string, fallback: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || fallback;
}

function formatUtcTimestamp(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function formatUtcRange(timeRange: {
  fromTimestamp: string;
  toTimestamp: string;
}): string {
  const formatPart = (iso: string) => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return formatUtcTimestamp(date);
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

function resolvePdfLink(
  href: string,
  snapshot: ReportExportSnapshot,
  documentDestinations: ReadonlyMap<string, string>,
): PdfLinkTarget | undefined {
  const parsed = parseReportLink(href, {
    projectId: snapshot.projectId,
    reportId: snapshot.reportId,
    origin: snapshot.appOrigin,
    basePath: snapshot.basePath || undefined,
  });

  if (parsed.kind === "unsafe") return undefined;

  if (parsed.kind === "document") {
    const destination = documentDestinations.get(parsed.documentId);
    if (destination) {
      return { kind: "destination", name: destination };
    }
    const hashSuffix = parsed.hash ? `#${encodeURIComponent(parsed.hash)}` : "";
    const reportPath = `/project/${encodeURIComponent(snapshot.projectId)}/reports/${encodeURIComponent(snapshot.reportId)}`;
    const documentPath = `${reportPath}/${encodeURIComponent(parsed.documentId)}?revision=${snapshot.revision}${hashSuffix}`;
    const url = toAbsoluteAppUrl(
      documentPath,
      snapshot.appOrigin,
      snapshot.basePath,
    );
    return url ? { kind: "url", href: url } : undefined;
  }

  if (
    parsed.kind === "trace" ||
    parsed.kind === "observation" ||
    parsed.kind === "session" ||
    parsed.kind === "prompt" ||
    parsed.kind === "skill"
  ) {
    const url = toAbsoluteAppUrl(
      parsed.href,
      snapshot.appOrigin,
      snapshot.basePath,
    );
    return url ? { kind: "url", href: url } : undefined;
  }

  if (parsed.kind === "external") {
    try {
      const url = new URL(parsed.href, "https://report.invalid");
      if (url.origin === "https://report.invalid") {
        const resolved = toAbsoluteAppUrl(
          `${url.pathname}${url.search}${url.hash}`,
          snapshot.appOrigin,
          snapshot.basePath,
        );
        return resolved ? { kind: "url", href: resolved } : undefined;
      }
      if (url.protocol === "https:" || url.protocol === "http:") {
        return { kind: "url", href: parsed.href };
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  return assertUnreachable(parsed);
}

function selectFont(run: {
  bold: boolean;
  italic: boolean;
  code: boolean;
}): string {
  if (run.code) {
    return run.bold ? "Courier-Bold" : "Courier";
  }
  if (run.bold && run.italic) return "Helvetica-BoldOblique";
  if (run.bold) return "Helvetica-Bold";
  if (run.italic) return "Helvetica-Oblique";
  return "Helvetica";
}

function ensureSpace(doc: PDFKit.PDFDocument, neededHeight: number): void {
  const clampedNeeded = Math.min(neededHeight, MAX_CONTENT_HEIGHT);
  if (doc.y + clampedNeeded > CONTENT_BOTTOM_Y) {
    doc.addPage();
    doc.x = PAGE_MARGINS.left;
  }
}

function collectInlineRuns(
  nodes: ReportTextNode[] | undefined,
  snapshot: ReportExportSnapshot,
  documentDestinations: ReadonlyMap<string, string>,
): InlineRun[] {
  const runs: InlineRun[] = [];
  for (const node of nodes ?? []) {
    if (node.type === "hard_break") {
      runs.push({ text: "\n", bold: false, italic: false, code: false });
      continue;
    }
    if (node.type === "image") {
      const fallback = node.attrs.alt
        ? `Image unsupported: ${node.attrs.alt}.`
        : "Image unsupported.";
      runs.push({
        text: sanitizePdfText(fallback),
        bold: false,
        italic: true,
        code: false,
      });
      continue;
    }
    if (node.type === "text") {
      let bold = false;
      let italic = false;
      let code = false;
      let link: PdfLinkTarget | undefined;
      for (const mark of node.marks ?? []) {
        if (mark.type === "bold" || mark.type === "strong") bold = true;
        else if (mark.type === "em") italic = true;
        else if (mark.type === "code") code = true;
        else if (mark.type === "link") {
          link = resolvePdfLink(
            mark.attrs.href,
            snapshot,
            documentDestinations,
          );
        } else {
          assertUnreachable(mark.type);
        }
      }
      runs.push({
        text: sanitizePdfText(node.text),
        bold,
        italic,
        code,
        link,
      });
    }
  }
  return runs;
}

function renderInlineRuns({
  doc,
  runs,
  x,
  width,
  fontSize,
  baseColor,
  forceBold,
  forceItalic,
  lineGap,
}: {
  doc: PDFKit.PDFDocument;
  runs: InlineRun[];
  x: number;
  width: number;
  fontSize: number;
  baseColor: string;
  forceBold: boolean;
  forceItalic: boolean;
  lineGap: number;
}): void {
  const nonEmptyRuns = runs.filter((run) => run.text.length > 0);
  if (nonEmptyRuns.length === 0) return;

  doc.x = x;
  for (let i = 0; i < nonEmptyRuns.length; i += 1) {
    const run = nonEmptyRuns[i]!;
    const isFirst = i === 0;
    const isLast = i === nonEmptyRuns.length - 1;
    const font = selectFont({
      bold: forceBold || run.bold,
      italic: forceItalic || run.italic,
      code: run.code,
    });
    doc
      .font(font)
      .fontSize(run.code ? Math.max(fontSize - 0.5, 8) : fontSize)
      .fillColor(run.link ? COLORS.link : baseColor);

    const options: PDFKit.Mixins.TextOptions = {
      width,
      lineGap,
      continued: !isLast,
      underline: Boolean(run.link),
      link: run.link?.kind === "url" ? run.link.href : undefined,
      goTo: run.link?.kind === "destination" ? run.link.name : undefined,
    };

    if (isFirst) {
      doc.text(run.text, x, doc.y, options);
    } else {
      doc.text(run.text, options);
    }
  }
  doc.x = PAGE_MARGINS.left;
}

function renderMutedNotice(
  doc: PDFKit.PDFDocument,
  text: string,
  x = PAGE_MARGINS.left,
  width = CONTENT_WIDTH,
): void {
  ensureSpace(doc, 22);
  doc
    .font("Helvetica-Oblique")
    .fontSize(9.5)
    .fillColor(COLORS.textMuted)
    .text(sanitizePdfText(text), x, doc.y, { width, lineGap: 2 });
  doc.y += 6;
}

function renderHorizontalRule(
  doc: PDFKit.PDFDocument,
  x: number = PAGE_MARGINS.left,
  width: number = CONTENT_WIDTH,
): void {
  ensureSpace(doc, 14);
  const y = doc.y + 4;
  doc
    .save()
    .moveTo(x, y)
    .lineTo(x + width, y)
    .lineWidth(0.75)
    .strokeColor(COLORS.border)
    .stroke()
    .restore();
  doc.y = y + 10;
}

function renderCodeBlock(
  doc: PDFKit.PDFDocument,
  code: string,
  x: number,
  width: number,
): void {
  const sanitized = sanitizePdfText(code);
  const lines = sanitized.split("\n");
  const padX = 10;
  const padY = 8;
  const innerWidth = Math.max(40, width - padX * 2);
  const fontSize = 8.5;
  const lineGap = 2;

  doc.font("Courier").fontSize(fontSize);

  // Paginate long code blocks by chunking lines that fit on the remaining page.
  let lineIndex = 0;
  while (lineIndex < lines.length) {
    const remainingHeight = CONTENT_BOTTOM_Y - doc.y - padY * 2;
    if (remainingHeight < 28) {
      doc.addPage();
      doc.x = PAGE_MARGINS.left;
    }

    const availableTextHeight = Math.max(
      24,
      CONTENT_BOTTOM_Y - doc.y - padY * 2,
    );
    const chunkLines: string[] = [];
    let chunkHeight = 0;

    while (lineIndex < lines.length) {
      const candidateLine = lines[lineIndex]!;
      const lineHeight = doc.heightOfString(candidateLine || " ", {
        width: innerWidth,
        lineGap,
      });
      if (
        chunkLines.length > 0 &&
        chunkHeight + lineHeight > availableTextHeight
      ) {
        break;
      }
      chunkLines.push(candidateLine);
      chunkHeight += lineHeight;
      lineIndex += 1;
    }

    const blockText = chunkLines.join("\n");
    const measuredHeight = doc.heightOfString(blockText || " ", {
      width: innerWidth,
      lineGap,
    });
    const boxHeight = measuredHeight + padY * 2;
    const boxY = doc.y;

    doc
      .save()
      .roundedRect(x, boxY, width, boxHeight, 4)
      .fillAndStroke(COLORS.codeBg, COLORS.border)
      .restore();

    doc
      .font("Courier")
      .fontSize(fontSize)
      .fillColor(COLORS.textPrimary)
      .text(blockText, x + padX, boxY + padY, {
        width: innerWidth,
        lineGap,
      });

    doc.x = PAGE_MARGINS.left;
    doc.y = boxY + boxHeight + 8;
  }
}

function renderTextBlockNode(
  node: ReportTextNode,
  ctx: PdfRenderContext,
  options: {
    x: number;
    width: number;
    baseColor: string;
    forceItalic: boolean;
  },
): void {
  const { doc, snapshot, documentDestinations } = ctx;
  const { x, width, baseColor, forceItalic } = options;

  if (node.type === "paragraph") {
    const runs = collectInlineRuns(
      node.content,
      snapshot,
      documentDestinations,
    );
    if (runs.length === 0) return;
    ensureSpace(doc, 18);
    renderInlineRuns({
      doc,
      runs,
      x,
      width,
      fontSize: 10,
      baseColor,
      forceBold: false,
      forceItalic,
      lineGap: 3,
    });
    doc.y += 6;
    return;
  }

  if (node.type === "heading") {
    const style = getHeadingStyle(node.attrs.level);
    const runs = collectInlineRuns(
      node.content,
      snapshot,
      documentDestinations,
    );
    if (runs.length === 0) return;
    doc.y += style.spaceBefore;
    // Reserve space for the heading plus at least two lines of following body
    // so headings are not stranded at the bottom of a page.
    ensureSpace(doc, style.fontSize * 1.4 + 32);
    renderInlineRuns({
      doc,
      runs,
      x,
      width,
      fontSize: style.fontSize,
      baseColor: COLORS.textPrimary,
      forceBold: true,
      forceItalic: false,
      lineGap: 2,
    });
    doc.y += style.spaceAfter;
    return;
  }

  if (node.type === "code_block") {
    const code = (node.content ?? []).map((child) => child.text).join("");
    renderCodeBlock(doc, code, x, width);
    return;
  }

  if (node.type === "horizontal_rule") {
    renderHorizontalRule(doc, x, width);
    return;
  }

  if (node.type === "blockquote") {
    ensureSpace(doc, 24);
    const barX = x + 2;
    const innerX = x + 14;
    const innerWidth = Math.max(80, width - 14);
    const startPage = doc.bufferedPageRange().count;
    const startY = doc.y;

    for (const child of node.content) {
      renderTextBlockNode(child, ctx, {
        x: innerX,
        width: innerWidth,
        baseColor: COLORS.textMuted,
        forceItalic: true,
      });
    }

    const endPage = doc.bufferedPageRange().count;
    const endY = Math.max(startY + 12, doc.y - 4);
    if (startPage === endPage) {
      doc
        .save()
        .rect(barX, startY, 2.5, endY - startY)
        .fill(COLORS.borderStrong)
        .restore();
    }
    doc.y += 4;
    return;
  }

  if (node.type === "bullet_list") {
    for (const item of node.content) {
      renderListItem(item, "•", ctx, { x, width, baseColor, forceItalic });
    }
    doc.y += 4;
    return;
  }

  if (node.type === "ordered_list") {
    const start = node.attrs?.order ?? 1;
    for (let index = 0; index < node.content.length; index += 1) {
      renderListItem(node.content[index]!, `${start + index}.`, ctx, {
        x,
        width,
        baseColor,
        forceItalic,
      });
    }
    doc.y += 4;
    return;
  }

  if (node.type === "list_item") {
    renderListItem(node, "•", ctx, { x, width, baseColor, forceItalic });
    return;
  }

  const fallbackRuns = collectInlineRuns(
    [node],
    snapshot,
    documentDestinations,
  );
  if (fallbackRuns.length > 0) {
    ensureSpace(doc, 18);
    renderInlineRuns({
      doc,
      runs: fallbackRuns,
      x,
      width,
      fontSize: 10,
      baseColor,
      forceBold: false,
      forceItalic,
      lineGap: 3,
    });
    doc.y += 4;
  }
}

function renderListItem(
  item: Extract<ReportTextNode, { type: "list_item" }>,
  marker: string,
  ctx: PdfRenderContext,
  options: {
    x: number;
    width: number;
    baseColor: string;
    forceItalic: boolean;
  },
): void {
  const { doc } = ctx;
  const markerWidth = Math.max(16, marker.length * 6.5 + 6);
  const childX = options.x + markerWidth;
  const childWidth = Math.max(80, options.width - markerWidth);

  ensureSpace(doc, 18);
  const markerY = doc.y;
  doc
    .font("Helvetica-Bold")
    .fontSize(9.5)
    .fillColor(COLORS.textMuted)
    .text(sanitizePdfText(marker), options.x, markerY, {
      width: markerWidth - 4,
      align: "right",
    });
  doc.y = markerY;

  for (const child of item.content) {
    renderTextBlockNode(child, ctx, {
      x: childX,
      width: childWidth,
      baseColor: options.baseColor,
      forceItalic: options.forceItalic,
    });
  }
}

function computeTableColumnWidths(
  columns: string[],
  rows: TableCell[][],
  totalWidth: number,
): number[] {
  if (columns.length === 0) return [];
  const weights = columns.map((header, colIndex) => {
    let maxLen = Math.min(header.length, 32);
    const sampleCount = Math.min(rows.length, 25);
    for (let r = 0; r < sampleCount; r += 1) {
      const cellLen = rows[r]?.[colIndex]?.text.length ?? 0;
      if (cellLen > maxLen) maxLen = Math.min(cellLen, 48);
    }
    return Math.max(6, maxLen);
  });

  const weightSum = weights.reduce((sum, w) => sum + w, 0);
  const minColWidth = Math.min(54, totalWidth / columns.length);
  const rawWidths = weights.map((w) =>
    Math.max(minColWidth, (w / weightSum) * totalWidth),
  );
  const rawSum = rawWidths.reduce((sum, w) => sum + w, 0);
  return rawWidths.map((w) => (w / rawSum) * totalWidth);
}

function measureTableRowHeight({
  doc,
  cells,
  colWidths,
  font,
  fontSize,
  padX,
  padY,
}: {
  doc: PDFKit.PDFDocument;
  cells: string[];
  colWidths: number[];
  font: string;
  fontSize: number;
  padX: number;
  padY: number;
}): number {
  doc.font(font).fontSize(fontSize);
  let maxTextHeight = fontSize + 2;
  for (let c = 0; c < colWidths.length; c += 1) {
    const text = cells[c] ?? "";
    const textWidth = Math.max(16, colWidths[c]! - padX * 2);
    const h = doc.heightOfString(text || " ", {
      width: textWidth,
      lineGap: 1.5,
    });
    if (h > maxTextHeight) maxTextHeight = h;
  }
  return Math.min(maxTextHeight + padY * 2, MAX_CONTENT_HEIGHT - 40);
}

function renderPdfTable({
  doc,
  columns,
  rows,
  emptyNotice,
}: {
  doc: PDFKit.PDFDocument;
  columns: string[];
  rows: TableCell[][];
  emptyNotice?: string;
}): void {
  if (columns.length === 0) return;

  const fontSize = columns.length >= 6 ? 8 : 8.5;
  const padX = columns.length >= 6 ? 4 : 6;
  const padY = 5;
  const colWidths = computeTableColumnWidths(columns, rows, CONTENT_WIDTH);
  const safeHeaders = columns.map((col) => sanitizePdfText(col));

  const headerHeight = measureTableRowHeight({
    doc,
    cells: safeHeaders,
    colWidths,
    font: "Helvetica-Bold",
    fontSize,
    padX,
    padY,
  });

  const drawHeaderRow = (y: number): number => {
    doc
      .save()
      .rect(PAGE_MARGINS.left, y, CONTENT_WIDTH, headerHeight)
      .fill(COLORS.surface)
      .restore();

    let cellX = PAGE_MARGINS.left;
    for (let c = 0; c < colWidths.length; c += 1) {
      const colW = colWidths[c]!;
      doc
        .font("Helvetica-Bold")
        .fontSize(fontSize)
        .fillColor(COLORS.textPrimary)
        .text(safeHeaders[c] ?? "", cellX + padX, y + padY, {
          width: Math.max(16, colW - padX * 2),
          lineGap: 1.5,
        });
      cellX += colW;
    }

    doc
      .save()
      .moveTo(PAGE_MARGINS.left, y)
      .lineTo(PAGE_MARGINS.left + CONTENT_WIDTH, y)
      .moveTo(PAGE_MARGINS.left, y + headerHeight)
      .lineTo(PAGE_MARGINS.left + CONTENT_WIDTH, y + headerHeight)
      .lineWidth(0.75)
      .strokeColor(COLORS.borderStrong)
      .stroke()
      .restore();

    return y + headerHeight;
  };

  ensureSpace(doc, headerHeight + 28);
  let cursorY = drawHeaderRow(doc.y);

  if (rows.length === 0) {
    doc.y = cursorY + 6;
    if (emptyNotice) {
      renderMutedNotice(doc, emptyNotice);
    }
    return;
  }

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex]!;
    const cellTexts = columns.map((_, c) =>
      sanitizePdfText(row[c]?.text ?? ""),
    );
    const rowHeight = measureTableRowHeight({
      doc,
      cells: cellTexts,
      colWidths,
      font: "Helvetica",
      fontSize,
      padX,
      padY,
    });

    if (cursorY + rowHeight > CONTENT_BOTTOM_Y) {
      doc.addPage();
      doc.x = PAGE_MARGINS.left;
      cursorY = drawHeaderRow(doc.y);
    }

    if (rowIndex % 2 === 1) {
      doc
        .save()
        .rect(PAGE_MARGINS.left, cursorY, CONTENT_WIDTH, rowHeight)
        .fill(COLORS.zebra)
        .restore();
    }

    let cellX = PAGE_MARGINS.left;
    for (let c = 0; c < colWidths.length; c += 1) {
      const colW = colWidths[c]!;
      const cellLink = row[c]?.link;
      doc
        .font("Helvetica")
        .fontSize(fontSize)
        .fillColor(cellLink ? COLORS.link : COLORS.textBody)
        .text(cellTexts[c] ?? "", cellX + padX, cursorY + padY, {
          width: Math.max(16, colW - padX * 2),
          height: rowHeight - padY * 2 + 2,
          ellipsis: true,
          lineGap: 1.5,
          underline: Boolean(cellLink),
          link: cellLink?.kind === "url" ? cellLink.href : undefined,
          goTo: cellLink?.kind === "destination" ? cellLink.name : undefined,
        });
      cellX += colW;
    }

    cursorY += rowHeight;
    doc
      .save()
      .moveTo(PAGE_MARGINS.left, cursorY)
      .lineTo(PAGE_MARGINS.left + CONTENT_WIDTH, cursorY)
      .lineWidth(0.5)
      .strokeColor(COLORS.border)
      .stroke()
      .restore();
  }

  doc.x = PAGE_MARGINS.left;
  doc.y = cursorY + 10;
}

function hslToHex(h: number, sPercent: number, lPercent: number): string {
  const s = Math.max(0, Math.min(100, sPercent)) / 100;
  const l = Math.max(0, Math.min(100, lPercent)) / 100;
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (channel: number) =>
    Math.round((channel + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

// svg-to-pdfkit does not parse CSS Color 4 space-separated `hsl(H S% L%)`.
function normalizeSvgColorsForPdf(svg: string): string {
  return svg.replace(
    /hsl\(\s*([0-9.]+)(?:\s*,\s*|\s+)([0-9.]+)%(?:\s*,\s*|\s+)([0-9.]+)%\s*\)/gi,
    (_match, h, s, l) => hslToHex(Number(h), Number(s), Number(l)),
  );
}

function parseSvgDimensions(svg: string): { width: number; height: number } {
  const widthMatch = /\bwidth="(\d+(?:\.\d+)?)"/.exec(svg);
  const heightMatch = /\bheight="(\d+(?:\.\d+)?)"/.exec(svg);
  const width = widthMatch ? Number(widthMatch[1]) : 720;
  const height = heightMatch ? Number(heightMatch[1]) : 340;
  return {
    width: Number.isFinite(width) && width > 0 ? width : 720,
    height: Number.isFinite(height) && height > 0 ? height : 340,
  };
}

function renderChartFallbackData(
  doc: PDFKit.PDFDocument,
  config: MultiQueryTab,
  result: MultiQueryChartResult,
): void {
  if (result.values.length === 0 || result.series.length === 0) {
    renderMutedNotice(doc, "No data for this chart.");
    return;
  }

  const chartType = config.display.chartType;

  if (chartType === "PIVOT_TABLE") {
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
      if (grouped.rows.length === 0) {
        renderMutedNotice(doc, "No matching rows.");
        return;
      }
      renderPdfTable({
        doc,
        columns: grouped.columns.map((column) => column.label),
        rows: grouped.rows.map((row) =>
          row.cells.map((cell) => ({ text: String(cell.value ?? "") })),
        ),
      });
      return;
    }

    const filtered = config.display.hideUnattributedRows
      ? result.values.filter(
          (row) => !Object.values(row.dimensions).includes(null),
        )
      : result.values;
    if (filtered.length === 0) {
      renderMutedNotice(doc, "No matching rows.");
      return;
    }
    renderPdfTable({
      doc,
      columns: ["Time (UTC)", "Query", "Metric", "Breakdown", "Value"],
      rows: filtered.map((row) => [
        { text: row.time ? row.time.slice(0, 16).replace("T", " ") : "—" },
        { text: row.queryLabel },
        { text: row.metricLabel },
        {
          text:
            row.bin ??
            (Object.values(row.dimensions)
              .map((value) => value ?? "Unknown")
              .join(" · ") ||
              "—"),
        },
        {
          text: formatChartValue(
            row.value,
            row.unit,
            isFormulaSeriesId(row.seriesId),
          ),
        },
      ]),
    });
    return;
  }

  if (chartType === "NUMBER") {
    const first = result.values[0];
    if (!first || first.value === null) {
      renderMutedNotice(doc, "No measured value.");
      return;
    }
    ensureSpace(doc, 32);
    doc
      .font("Helvetica-Bold")
      .fontSize(22)
      .fillColor(COLORS.textPrimary)
      .text(
        sanitizePdfText(
          formatChartValue(
            first.value,
            first.unit,
            isFormulaSeriesId(first.seriesId),
          ),
        ),
        PAGE_MARGINS.left,
        doc.y,
        { width: CONTENT_WIDTH },
      );
    doc.y += 8;
    return;
  }

  if (chartType === "HISTOGRAM") {
    const rows = result.values
      .filter((row) => row.value !== null)
      .map((row) => [
        { text: row.bin ?? "Unknown bin" },
        { text: formatChartValue(row.value, "integer", false) },
      ]);
    renderPdfTable({
      doc,
      columns: ["Bin", "Count"],
      rows,
      emptyNotice: "No data for this chart.",
    });
    return;
  }

  if (
    chartType === "LINE_TIME_SERIES" ||
    chartType === "AREA_TIME_SERIES" ||
    chartType === "BAR_TIME_SERIES"
  ) {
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
    if (times.length === 0) {
      renderMutedNotice(doc, "No data for this chart.");
      return;
    }
    const bySeries = new Map<string, Map<string, number | null>>();
    for (const series of result.series) bySeries.set(series.id, new Map());
    for (const row of result.values) {
      if (!row.time) continue;
      bySeries.get(row.seriesId)?.set(row.time, row.value);
    }
    renderPdfTable({
      doc,
      columns: ["Time (UTC)", ...result.series.map((series) => series.label)],
      rows: times.map((time) => [
        { text: time.slice(0, 16).replace("T", " ") },
        ...result.series.map((series) => ({
          text: formatChartValue(
            bySeries.get(series.id)?.get(time) ?? null,
            series.unit,
            isFormulaSeriesId(series.id),
          ),
        })),
      ]),
    });
    return;
  }

  if (chartType === "PIE") {
    const byId = new Map(result.series.map((series) => [series.id, series]));
    const positive = result.values.filter(
      (row) => row.value !== null && row.value > 0,
    );
    const total = positive.reduce((sum, row) => sum + (row.value ?? 0), 0);
    if (positive.length === 0 || total <= 0) {
      renderMutedNotice(doc, "No data for this chart.");
      return;
    }
    renderPdfTable({
      doc,
      columns: ["Category", "Value", "Share"],
      rows: positive.map((row) => [
        { text: byId.get(row.seriesId)?.label ?? row.queryLabel },
        {
          text: formatChartValue(
            row.value,
            row.unit,
            isFormulaSeriesId(row.seriesId),
          ),
        },
        { text: `${(((row.value ?? 0) / total) * 100).toFixed(1)}%` },
      ]),
    });
    return;
  }

  if (chartType === "VERTICAL_BAR" || chartType === "HORIZONTAL_BAR") {
    const byId = new Map(result.series.map((series) => [series.id, series]));
    const rows = result.values
      .filter((row) => row.value !== null)
      .map((row) => [
        { text: byId.get(row.seriesId)?.label ?? row.queryLabel },
        {
          text: formatChartValue(
            row.value,
            row.unit,
            isFormulaSeriesId(row.seriesId),
          ),
        },
      ]);
    renderPdfTable({
      doc,
      columns: ["Category", "Value"],
      rows,
      emptyNotice: "No data for this chart.",
    });
    return;
  }

  assertUnreachable(chartType);
}

function renderChartHeader(
  doc: PDFKit.PDFDocument,
  title: string,
  timeRange: { fromTimestamp: string; toTimestamp: string },
): void {
  ensureSpace(doc, 40);
  doc
    .font("Helvetica-Bold")
    .fontSize(11)
    .fillColor(COLORS.textPrimary)
    .text(sanitizePdfText(title), PAGE_MARGINS.left, doc.y, {
      width: CONTENT_WIDTH,
    });
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor(COLORS.textMuted)
    .text(
      sanitizePdfText(formatUtcRange(timeRange)),
      PAGE_MARGINS.left,
      doc.y,
      {
        width: CONTENT_WIDTH,
      },
    );
  doc.y += 4;
}

function renderChartBlock(
  block: Extract<ReportBlock, { schema: "chart@1" }>,
  ctx: PdfRenderContext,
): void {
  const { doc, resolvedBlocks } = ctx;
  const title = block.props.config.title?.trim() || "Chart";
  const resolved = resolvedBlocks[block.id];

  if (!resolved || resolved.kind !== "chart") {
    renderChartHeader(doc, title, block.props.timeRange);
    renderMutedNotice(doc, "Chart unavailable.");
    return;
  }
  if (resolved.status === "unavailable") {
    renderChartHeader(doc, title, block.props.timeRange);
    renderMutedNotice(doc, resolved.reason);
    return;
  }
  if (resolved.status !== "ready") {
    assertUnreachable(resolved);
  }

  if (resolved.config.display.chartType !== "PIVOT_TABLE") {
    const svg = renderReportChartSvg({
      title,
      config: resolved.config,
      timeRange: resolved.timeRange,
      result: resolved.result,
    });
    if (svg) {
      const { width: svgWidth, height: svgHeight } = parseSvgDimensions(svg);
      const scaleByWidth = CONTENT_WIDTH / svgWidth;
      const maxDrawHeight = MAX_CONTENT_HEIGHT - 16;
      const scale = Math.min(scaleByWidth, maxDrawHeight / svgHeight);
      const drawHeight = svgHeight * scale;

      ensureSpace(doc, drawHeight + 8);
      const startY = doc.y;
      const normalizedSvg = normalizeSvgColorsForPdf(
        sanitizeSvgMarkupForPdf(svg),
      );

      let svgRendered = false;
      doc.save();
      try {
        doc.translate(PAGE_MARGINS.left, startY);
        doc.scale(scale);
        SVGtoPDF(doc, normalizedSvg, 0, 0, {
          width: svgWidth,
          height: svgHeight,
          assumePt: true,
          fontCallback: (_family, bold, italic) => {
            if (bold && italic) return "Helvetica-BoldOblique";
            if (bold) return "Helvetica-Bold";
            if (italic) return "Helvetica-Oblique";
            return "Helvetica";
          },
        });
        svgRendered = true;
      } catch {
        // Fall through to structured table/KPI fallback below so a single
        // unrenderable chart never aborts exporting the rest of the report.
      } finally {
        doc.restore();
        doc.x = PAGE_MARGINS.left;
      }

      if (svgRendered) {
        doc.y = startY + drawHeight + 12;
        return;
      }
      doc.y = startY;
    }
  }

  renderChartHeader(doc, title, resolved.timeRange);
  renderChartFallbackData(doc, resolved.config, resolved.result);
}

function renderTableBlock(
  block: Extract<ReportBlock, { schema: "table@1" }>,
  ctx: PdfRenderContext,
): void {
  const { doc, resolvedBlocks } = ctx;
  if (!isLiveTableProps(block.props)) {
    renderPdfTable({
      doc,
      columns: block.props.columns,
      rows: block.props.rows.map((row) =>
        row.cells.map((cell) => ({ text: String(cell ?? "") })),
      ),
      emptyNotice: "No rows.",
    });
    return;
  }

  const resolved = resolvedBlocks[block.id];
  if (!resolved || resolved.kind !== "liveTable") {
    renderMutedNotice(doc, "Observations unavailable.");
    return;
  }
  if (resolved.status === "unavailable") {
    renderMutedNotice(doc, resolved.reason);
    return;
  }
  if (resolved.status === "ready") {
    renderPdfTable({
      doc,
      columns: resolved.columns,
      rows: resolved.rows.map((row) =>
        row.cells.map((cell) => ({ text: String(cell ?? "") })),
      ),
      emptyNotice: "No observations found.",
    });
    return;
  }
  assertUnreachable(resolved);
}

function renderCtaBlock(
  block: Extract<ReportBlock, { schema: "cta@1" }>,
  doc: PDFKit.PDFDocument,
): void {
  const eyebrow =
    block.props.action.kind === "halo"
      ? "Continue in Halo"
      : "Continue in coding agent";
  const title = sanitizePdfText(block.props.title);
  const description = block.props.description
    ? sanitizePdfText(block.props.description)
    : undefined;

  const padX = 12;
  const padY = 10;
  const innerWidth = CONTENT_WIDTH - padX * 2;

  doc.font("Helvetica-Bold").fontSize(8.5);
  const eyebrowHeight = doc.heightOfString(eyebrow, { width: innerWidth });
  doc.font("Helvetica-Bold").fontSize(10.5);
  const titleHeight = doc.heightOfString(title, { width: innerWidth });
  doc.font("Helvetica").fontSize(9.5);
  const descHeight = description
    ? doc.heightOfString(description, { width: innerWidth, lineGap: 2 }) + 4
    : 0;
  const boxHeight = padY * 2 + eyebrowHeight + 3 + titleHeight + descHeight;

  ensureSpace(doc, boxHeight + 8);
  const boxY = doc.y;

  doc
    .save()
    .roundedRect(PAGE_MARGINS.left, boxY, CONTENT_WIDTH, boxHeight, 5)
    .fillAndStroke(COLORS.surface, COLORS.borderStrong)
    .restore();

  let y = boxY + padY;
  doc
    .font("Helvetica-Bold")
    .fontSize(8.5)
    .fillColor(COLORS.textMuted)
    .text(eyebrow, PAGE_MARGINS.left + padX, y, { width: innerWidth });
  y += eyebrowHeight + 3;

  doc
    .font("Helvetica-Bold")
    .fontSize(10.5)
    .fillColor(COLORS.textPrimary)
    .text(title, PAGE_MARGINS.left + padX, y, { width: innerWidth });
  y += titleHeight + 4;

  if (description) {
    doc
      .font("Helvetica")
      .fontSize(9.5)
      .fillColor(COLORS.textBody)
      .text(description, PAGE_MARGINS.left + padX, y, {
        width: innerWidth,
        lineGap: 2,
      });
  }

  doc.x = PAGE_MARGINS.left;
  doc.y = boxY + boxHeight + 10;
}

function renderParsedBlock(
  block: Extract<
    ReportBlock,
    { schema: "text@1" | "table@1" | "chart@1" | "cta@1" }
  >,
  ctx: PdfRenderContext,
): void {
  if (block.schema === "text@1") {
    for (const node of block.content) {
      renderTextBlockNode(node, ctx, {
        x: PAGE_MARGINS.left,
        width: CONTENT_WIDTH,
        baseColor: COLORS.textBody,
        forceItalic: false,
      });
    }
    return;
  }
  if (block.schema === "table@1") {
    renderTableBlock(block, ctx);
    return;
  }
  if (block.schema === "chart@1") {
    renderChartBlock(block, ctx);
    return;
  }
  if (block.schema === "cta@1") {
    renderCtaBlock(block, ctx.doc);
    return;
  }
  assertUnreachable(block);
}

function renderUnknownBlock(
  value: unknown,
  depth: number,
  ctx: PdfRenderContext,
): void {
  if (depth > MAX_REPORT_NESTING) {
    renderMutedNotice(ctx.doc, "Unsupported block.");
    return;
  }

  const row = ReportRowEnvelopeSchema.safeParse(value);
  if (row.success) {
    for (const child of row.data.props.children) {
      renderUnknownBlock(child, depth + 1, ctx);
    }
    return;
  }

  const parsed = StoredReportBlockSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.schema === "row@1" ||
    (depth > 0 && parsed.data.schema === "cta@1")
  ) {
    renderMutedNotice(ctx.doc, "Unsupported block.");
    return;
  }

  renderParsedBlock(parsed.data, ctx);
}

function renderDocumentProperties(
  doc: PDFKit.PDFDocument,
  properties: unknown,
  propertyDisplay: InboxPropertyDisplay[] | undefined,
): void {
  const entries = getReportProperties(properties, propertyDisplay);
  if (entries.length === 0) return;

  ensureSpace(doc, 26);
  const pillHeight = 18;
  const rowGap = 6;
  const pillGap = 8;
  let cursorX = PAGE_MARGINS.left;
  let cursorY = doc.y;

  for (const entry of entries) {
    const labelText = sanitizePdfText(`${entry.label}: `);
    const valueText = sanitizePdfText(entry.text ?? "");
    const toneStyle =
      PROPERTY_BADGE_STYLES[entry.tone ?? "neutral"] ??
      PROPERTY_BADGE_STYLES.neutral;

    doc.font("Helvetica").fontSize(8.5);
    const labelWidth = doc.widthOfString(labelText);
    doc.font("Helvetica-Bold").fontSize(8.5);
    const valueWidth = doc.widthOfString(valueText);
    const pillWidth = Math.min(CONTENT_WIDTH, labelWidth + valueWidth + 14);

    if (
      cursorX > PAGE_MARGINS.left &&
      cursorX + pillWidth > PAGE_MARGINS.left + CONTENT_WIDTH
    ) {
      cursorX = PAGE_MARGINS.left;
      cursorY += pillHeight + rowGap;
      if (cursorY + pillHeight > CONTENT_BOTTOM_Y) {
        doc.addPage();
        cursorY = doc.y;
      }
    }

    doc
      .save()
      .roundedRect(cursorX, cursorY, pillWidth, pillHeight, 4)
      .fill(toneStyle.bg)
      .restore();

    doc
      .font("Helvetica")
      .fontSize(8.5)
      .fillColor(COLORS.textMuted)
      .text(labelText, cursorX + 7, cursorY + 4.5, {
        lineBreak: false,
      });

    doc
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor(toneStyle.text)
      .text(valueText, cursorX + 7 + labelWidth, cursorY + 4.5, {
        width: Math.max(12, pillWidth - labelWidth - 14),
        lineBreak: false,
        ellipsis: true,
      });

    cursorX += pillWidth + pillGap;
  }

  doc.x = PAGE_MARGINS.left;
  doc.y = cursorY + pillHeight + 10;
}

function resolveInboxPropertyColumns(
  documents: ReportExportDocument[],
  propertyDisplay: InboxPropertyDisplay[] | undefined,
): { key: string; label: string }[] {
  if (propertyDisplay) {
    return propertyDisplay.map(({ key, label }) => ({ key, label }));
  }

  const discoveredKeys = new Set(
    documents.flatMap((document) =>
      getReportProperties(document.properties, undefined).map(({ key }) => key),
    ),
  );
  return Array.from(discoveredKeys, (key) => ({ key, label: key }));
}

function buildMetadataLine(snapshot: ReportExportSnapshot): string {
  const parts = [`Revision v${snapshot.revision}`];
  if (snapshot.layout.kind === "inbox") {
    const count = snapshot.documents.length;
    parts.unshift(`${count} ${count === 1 ? "document" : "documents"}`);
  }
  if (snapshot.editedAt) {
    parts.push(`Updated ${formatUtcTimestamp(snapshot.editedAt)}`);
  }
  return parts.join(" · ");
}

function renderInboxSummaryPage({
  doc,
  snapshot,
  documentDestinations,
}: {
  doc: PDFKit.PDFDocument;
  snapshot: ReportExportSnapshot;
  documentDestinations: ReadonlyMap<string, string>;
}): void {
  const propertyDisplay =
    snapshot.layout.kind === "inbox"
      ? snapshot.layout.propertyDisplay
      : undefined;
  const propertyColumns = resolveInboxPropertyColumns(
    snapshot.documents,
    propertyDisplay,
  );

  doc
    .font("Helvetica-Bold")
    .fontSize(20)
    .fillColor(COLORS.textPrimary)
    .text(sanitizePdfText(snapshot.title), PAGE_MARGINS.left, doc.y, {
      width: CONTENT_WIDTH,
    });
  doc.y += 4;

  doc
    .font("Helvetica")
    .fontSize(9.5)
    .fillColor(COLORS.textMuted)
    .text(
      sanitizePdfText(buildMetadataLine(snapshot)),
      PAGE_MARGINS.left,
      doc.y,
      { width: CONTENT_WIDTH },
    );
  doc.y += 8;
  renderHorizontalRule(doc);

  doc
    .font("Helvetica-Bold")
    .fontSize(12)
    .fillColor(COLORS.textPrimary)
    .text("Contents", PAGE_MARGINS.left, doc.y, { width: CONTENT_WIDTH });
  doc.y += 6;

  const columns = [
    "#",
    "Document",
    ...propertyColumns.map(({ label }) => label),
  ];
  const rows: TableCell[][] = snapshot.documents.map((document, index) => {
    const propertyValues = new Map(
      getReportProperties(document.properties, propertyDisplay).map((entry) => [
        entry.key,
        entry.text ?? "",
      ]),
    );
    const destination = documentDestinations.get(document.documentId);
    return [
      { text: String(index + 1) },
      {
        text: document.title,
        link: destination
          ? { kind: "destination", name: destination }
          : undefined,
      },
      ...propertyColumns.map(({ key }) => ({
        text: propertyValues.get(key) ?? "",
      })),
    ];
  });

  renderPdfTable({ doc, columns, rows });
}

function renderDefaultReport({
  doc,
  snapshot,
  documentDestinations,
}: {
  doc: PDFKit.PDFDocument;
  snapshot: ReportExportSnapshot;
  documentDestinations: ReadonlyMap<string, string>;
}): void {
  const [document] = snapshot.documents;
  const destination = documentDestinations.get(document.documentId);
  if (destination) {
    doc.addNamedDestination(destination);
  }

  doc
    .font("Helvetica-Bold")
    .fontSize(20)
    .fillColor(COLORS.textPrimary)
    .text(sanitizePdfText(snapshot.title), PAGE_MARGINS.left, doc.y, {
      width: CONTENT_WIDTH,
    });
  doc.y += 4;

  doc
    .font("Helvetica")
    .fontSize(9.5)
    .fillColor(COLORS.textMuted)
    .text(
      sanitizePdfText(buildMetadataLine(snapshot)),
      PAGE_MARGINS.left,
      doc.y,
      { width: CONTENT_WIDTH },
    );
  doc.y += 8;
  renderHorizontalRule(doc);

  if (document.title && document.title !== snapshot.title) {
    doc
      .font("Helvetica-Bold")
      .fontSize(15)
      .fillColor(COLORS.textPrimary)
      .text(sanitizePdfText(document.title), PAGE_MARGINS.left, doc.y, {
        width: CONTENT_WIDTH,
      });
    doc.y += 8;
  }

  const ctx: PdfRenderContext = {
    doc,
    snapshot,
    documentDestinations,
    resolvedBlocks: document.resolvedBlocks,
  };
  for (const block of document.blocks) {
    renderUnknownBlock(block, 0, ctx);
  }
}

function renderInboxReport({
  doc,
  snapshot,
  documentDestinations,
}: {
  doc: PDFKit.PDFDocument;
  snapshot: ReportExportSnapshot;
  documentDestinations: ReadonlyMap<string, string>;
}): void {
  const propertyDisplay =
    snapshot.layout.kind === "inbox"
      ? snapshot.layout.propertyDisplay
      : undefined;

  renderInboxSummaryPage({ doc, snapshot, documentDestinations });

  const totalDocs = snapshot.documents.length;
  for (let index = 0; index < totalDocs; index += 1) {
    const document = snapshot.documents[index]!;
    doc.addPage();
    doc.x = PAGE_MARGINS.left;

    const destination = documentDestinations.get(document.documentId);
    if (destination) {
      doc.addNamedDestination(destination);
    }

    doc
      .font("Helvetica")
      .fontSize(8.5)
      .fillColor(COLORS.textMuted)
      .text(
        sanitizePdfText(`${index + 1} of ${totalDocs} · ${snapshot.title}`),
        PAGE_MARGINS.left,
        doc.y,
        { width: CONTENT_WIDTH },
      );
    doc.y += 3;

    doc
      .font("Helvetica-Bold")
      .fontSize(17)
      .fillColor(COLORS.textPrimary)
      .text(sanitizePdfText(document.title), PAGE_MARGINS.left, doc.y, {
        width: CONTENT_WIDTH,
      });
    doc.y += 6;

    renderDocumentProperties(doc, document.properties, propertyDisplay);
    renderHorizontalRule(doc);

    const ctx: PdfRenderContext = {
      doc,
      snapshot,
      documentDestinations,
      resolvedBlocks: document.resolvedBlocks,
    };
    for (const block of document.blocks) {
      renderUnknownBlock(block, 0, ctx);
    }
  }
}

function stampPageFooters(doc: PDFKit.PDFDocument, reportTitle: string): void {
  const range = doc.bufferedPageRange();
  const safeTitle = sanitizePdfText(reportTitle);
  const footerLineY = PAGE_HEIGHT - 38;
  const footerTextY = PAGE_HEIGHT - 31;

  for (
    let pageIndex = range.start;
    pageIndex < range.start + range.count;
    pageIndex += 1
  ) {
    doc.switchToPage(pageIndex);
    const savedBottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    doc
      .save()
      .moveTo(PAGE_MARGINS.left, footerLineY)
      .lineTo(PAGE_MARGINS.left + CONTENT_WIDTH, footerLineY)
      .lineWidth(0.5)
      .strokeColor(COLORS.border)
      .stroke()
      .restore();

    const pageLabel = `Page ${pageIndex - range.start + 1} of ${range.count}`;
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor(COLORS.textMuted)
      .text(safeTitle, PAGE_MARGINS.left, footerTextY, {
        width: CONTENT_WIDTH - 90,
        lineBreak: false,
        ellipsis: true,
      })
      .text(pageLabel, PAGE_MARGINS.left + CONTENT_WIDTH - 85, footerTextY, {
        width: 85,
        align: "right",
        lineBreak: false,
      });

    doc.page.margins.bottom = savedBottomMargin;
  }
}

export async function buildReportPdfExport({
  snapshot,
}: {
  snapshot: ReportExportSnapshot;
}): Promise<ReportPdfExportArtifact> {
  const reportSlug = slugifyFilename(snapshot.title, "report");
  const documentDestinations = new Map<string, string>(
    snapshot.documents.map((document, index) => [
      document.documentId,
      `doc_${index + 1}`,
    ]),
  );

  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margins: { ...PAGE_MARGINS },
      bufferPages: true,
      compress: true,
      info: {
        Title: sanitizePdfText(snapshot.title),
        Creator: "Langfuse",
      },
    });

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    doc.on("data", (chunk: Buffer | Uint8Array) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_EXPORT_UNCOMPRESSED_BYTES) {
        fail(
          new BaseError(
            "PayloadTooLargeError",
            413,
            "Report export exceeds maximum size limit.",
            true,
          ),
        );
        doc.destroy();
        return;
      }
      chunks.push(buf);
    });

    doc.on("error", fail);
    doc.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, totalBytes));
    });

    try {
      if (snapshot.layout.kind === "default") {
        renderDefaultReport({ doc, snapshot, documentDestinations });
      } else if (snapshot.layout.kind === "inbox") {
        renderInboxReport({ doc, snapshot, documentDestinations });
      } else {
        assertUnreachable(snapshot.layout);
      }

      stampPageFooters(doc, snapshot.title);
      doc.end();
    } catch (error) {
      fail(error);
    }
  });

  return {
    kind: "pdf",
    filename: `${reportSlug}.pdf`,
    bytes,
  };
}
