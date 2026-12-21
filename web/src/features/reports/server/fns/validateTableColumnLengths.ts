import { isLiveTableProps } from "../../fns/isLiveTableProps";
import { type ReportBlock } from "../../schema";

const MAX_TABLE_CELL_CHARS = 120;
const WIDE_TABLE_COLUMN_CHARS = 60;
const MIN_WIDE_COLUMNS_FOR_WARNING = 2;
const MIN_COLUMNS_FOR_ROW_WIDTH_WARNING = 4;
const MAX_TABLE_ROW_WIDTH_CHARS = 220;

const NEWLINE_PATTERN = /[\r\n]/;

function visitReportBlocks(
  blocks: readonly ReportBlock[],
  onBlock: (block: ReportBlock) => void,
) {
  for (const block of blocks) {
    onBlock(block);
    if (block.schema === "row@1") {
      visitReportBlocks(block.props.children, onBlock);
    }
  }
}

export function validateTableColumnLengths({
  documentId,
  blocks,
}: {
  documentId: string;
  blocks: readonly ReportBlock[];
}): string[] {
  const warnings: string[] = [];

  visitReportBlocks(blocks, (block) => {
    if (block.schema !== "table@1" || isLiveTableProps(block.props)) return;

    const { columns, rows } = block.props;
    if (rows.length === 0) return;

    const columnStats = columns.map((label, index) => {
      let maxLength = 0;
      let hasLongCell = false;
      let hasNewline = false;
      let hasWideCell = false;

      for (const row of rows) {
        const cell = row.cells[index];
        if (typeof cell === "string") {
          if (cell.length > maxLength) maxLength = cell.length;
          if (cell.length > MAX_TABLE_CELL_CHARS) hasLongCell = true;
          if (NEWLINE_PATTERN.test(cell)) hasNewline = true;
          if (cell.length > WIDE_TABLE_COLUMN_CHARS) hasWideCell = true;
        } else if (cell !== undefined) {
          const length = String(cell).length;
          if (length > maxLength) maxLength = length;
        }
      }

      return { label, maxLength, hasLongCell, hasNewline, hasWideCell };
    });

    const longOrMultilineColumns = columnStats.filter(
      (col) => col.hasLongCell || col.hasNewline,
    );
    const wideColumns = columnStats.filter((col) => col.hasWideCell);
    const totalRowWidth = columnStats.reduce(
      (sum, col) => sum + col.maxLength,
      0,
    );
    const hasWideColumns = wideColumns.length >= MIN_WIDE_COLUMNS_FOR_WARNING;
    const hasExcessiveRowWidth =
      columns.length >= MIN_COLUMNS_FOR_ROW_WIDTH_WARNING &&
      totalRowWidth > MAX_TABLE_ROW_WIDTH_CHARS;

    if (
      longOrMultilineColumns.length === 0 &&
      !hasWideColumns &&
      !hasExcessiveRowWidth
    ) {
      return;
    }

    const offendingColumns = (() => {
      if (longOrMultilineColumns.length > 0 || hasWideColumns) {
        return columnStats.filter(
          (col) =>
            col.hasLongCell ||
            col.hasNewline ||
            (hasWideColumns && col.hasWideCell),
        );
      }
      const contributing = columnStats.filter((col) => col.maxLength >= 40);
      return contributing.length > 0 ? contributing : columnStats;
    })();

    const formattedColumns = offendingColumns
      .map(
        (col) =>
          `'${col.label}' (max ${col.maxLength} chars${col.hasNewline ? ", contains newlines" : ""})`,
      )
      .join(", ");

    const rowWidthNote = hasExcessiveRowWidth
      ? ` (total max row width ${totalRowWidth} chars across ${columns.length} columns)`
      : "";

    warnings.push(
      `Document '${documentId}' table '${block.id}': text-heavy columns ${formattedColumns}${rowWidthNote}. Shorten cells to concise phrases, or keep a compact summary table and move detailed explanations into text@1 sections or bullet lists.`,
    );
  });

  return warnings;
}
