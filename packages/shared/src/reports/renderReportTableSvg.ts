import {
  REPORT_SVG_BORDER_COLOR,
  REPORT_SVG_FONT_FAMILY,
  REPORT_SVG_TEXT_MUTED,
  REPORT_SVG_TEXT_PRIMARY,
  REPORT_SVG_WIDTH,
  escapeSvgXml,
  truncateSvgText,
  wrapReportSvgFrame,
} from "./renderReportChartSvg";

const TABLE_HEADER_BG = "#f8fafc";
const TABLE_ROW_ALT_BG = "#fcfcfd";
const MAX_SVG_TABLE_ROWS = 15;
const MAX_SVG_TABLE_COLUMNS = 6;
const CELL_PAD_X = 12;
const HEADER_HEIGHT = 32;
const ROW_HEIGHT = 30;
const TABLE_MARGIN_X = 20;
const TABLE_TOP_WITH_SUBTITLE = 64;
const TABLE_TOP_NO_SUBTITLE = 48;

export function renderReportTableSvg({
  title,
  subtitle,
  columns,
  rows,
}: {
  title: string;
  subtitle?: string;
  columns: string[];
  rows: (string | number)[][];
}): string | null {
  if (columns.length === 0) return null;

  const visibleColumns = columns.slice(0, MAX_SVG_TABLE_COLUMNS);
  const hiddenColumnCount = Math.max(0, columns.length - visibleColumns.length);
  const visibleRows = rows.slice(0, MAX_SVG_TABLE_ROWS);
  const hiddenRowCount = Math.max(0, rows.length - visibleRows.length);

  const tableWidth = REPORT_SVG_WIDTH - TABLE_MARGIN_X * 2;
  const colWidth = tableWidth / visibleColumns.length;
  const maxCharsPerCell = Math.max(
    8,
    Math.floor((colWidth - CELL_PAD_X * 2) / 6.8),
  );
  const tableTop = subtitle ? TABLE_TOP_WITH_SUBTITLE : TABLE_TOP_NO_SUBTITLE;

  const parts: string[] = [];

  // Header row background
  parts.push(
    `<rect x="${TABLE_MARGIN_X}" y="${tableTop}" width="${tableWidth}" height="${HEADER_HEIGHT}" rx="4" fill="${TABLE_HEADER_BG}" stroke="${REPORT_SVG_BORDER_COLOR}"/>`,
  );

  for (const [colIndex, colLabel] of visibleColumns.entries()) {
    const x = TABLE_MARGIN_X + colIndex * colWidth + CELL_PAD_X;
    const text = truncateSvgText(colLabel, maxCharsPerCell);
    parts.push(
      `<text x="${x.toFixed(1)}" y="${tableTop + 20}" font-family="${REPORT_SVG_FONT_FAMILY}" font-size="11" font-weight="600" fill="${REPORT_SVG_TEXT_PRIMARY}">${escapeSvgXml(text)}</text>`,
    );
  }

  let currentY = tableTop + HEADER_HEIGHT;

  if (visibleRows.length === 0) {
    parts.push(
      `<text x="${TABLE_MARGIN_X + CELL_PAD_X}" y="${currentY + 20}" font-family="${REPORT_SVG_FONT_FAMILY}" font-size="11" fill="${REPORT_SVG_TEXT_MUTED}">No rows</text>`,
    );
    currentY += ROW_HEIGHT;
  } else {
    for (const [rowIndex, row] of visibleRows.entries()) {
      if (rowIndex % 2 === 1) {
        parts.push(
          `<rect x="${TABLE_MARGIN_X}" y="${currentY}" width="${tableWidth}" height="${ROW_HEIGHT}" fill="${TABLE_ROW_ALT_BG}"/>`,
        );
      }
      parts.push(
        `<line x1="${TABLE_MARGIN_X}" y1="${currentY + ROW_HEIGHT}" x2="${TABLE_MARGIN_X + tableWidth}" y2="${currentY + ROW_HEIGHT}" stroke="${REPORT_SVG_BORDER_COLOR}"/>`,
      );
      for (const [colIndex] of visibleColumns.entries()) {
        const raw = row[colIndex];
        const cellText = raw === undefined || raw === null ? "" : String(raw);
        const x = TABLE_MARGIN_X + colIndex * colWidth + CELL_PAD_X;
        const truncated = truncateSvgText(cellText, maxCharsPerCell);
        parts.push(
          `<text x="${x.toFixed(1)}" y="${currentY + 19}" font-family="${REPORT_SVG_FONT_FAMILY}" font-size="11" fill="${REPORT_SVG_TEXT_PRIMARY}">${escapeSvgXml(truncated)}</text>`,
        );
      }
      currentY += ROW_HEIGHT;
    }
  }

  const notes: string[] = [];
  if (hiddenRowCount > 0) {
    notes.push(`+${hiddenRowCount} more row${hiddenRowCount === 1 ? "" : "s"}`);
  }
  if (hiddenColumnCount > 0) {
    notes.push(
      `+${hiddenColumnCount} more column${hiddenColumnCount === 1 ? "" : "s"}`,
    );
  }
  if (notes.length > 0) {
    parts.push(
      `<text x="${TABLE_MARGIN_X}" y="${currentY + 18}" font-family="${REPORT_SVG_FONT_FAMILY}" font-size="10" fill="${REPORT_SVG_TEXT_MUTED}">${escapeSvgXml(notes.join(" · "))}</text>`,
    );
    currentY += 24;
  }

  return wrapReportSvgFrame({
    width: REPORT_SVG_WIDTH,
    height: currentY + 16,
    title: title || "Table",
    subtitle,
    body: parts.join("\n"),
  });
}
