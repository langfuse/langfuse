import { isLiveTableProps } from "../../fns/isLiveTableProps";
import { type ReportBlock } from "../../schema";

const MAX_TABLE_CELL_CHARS = 120;
const WIDE_TABLE_COLUMN_CHARS = 60;
const MIN_WIDE_COLUMNS_FOR_WARNING = 2;
const MIN_COLUMNS_FOR_ROW_WIDTH_WARNING = 4;
const MAX_TABLE_ROW_WIDTH_CHARS = 220;

// ReportReader uses `max-w-4xl px-4 sm:px-6` (~840px inner width); a 2-up
// `row@1` splits that width roughly in half (~415px per slot).
const READING_COLUMN_WIDTH_PX = 840;
const ROW_SLOT_WIDTH_PX = 415;
const MAX_RECOMMENDED_TABLE_COLUMNS = 5;
const MAX_RECOMMENDED_ROW_TABLE_COLUMNS = 3;
const MIN_ESTIMATED_COLUMN_WIDTH_PX = 80;
const MAX_ESTIMATED_COLUMN_WIDTH_PX = 360;
const ESTIMATED_CHARS_TO_PX = 7;
const ESTIMATED_COLUMN_CHROME_PX = 44;

const NEWLINE_PATTERN = /[\r\n]/;

function visitReportBlocks(
  blocks: readonly ReportBlock[],
  insideRow: boolean,
  onBlock: (block: ReportBlock, insideRow: boolean) => void,
) {
  for (const block of blocks) {
    onBlock(block, insideRow);
    if (block.schema === "row@1") {
      visitReportBlocks(block.props.children, true, onBlock);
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

  visitReportBlocks(blocks, false, (block, insideRow) => {
    if (block.schema !== "table@1" || isLiveTableProps(block.props)) return;

    const { columns, rows } = block.props;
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

      const effectiveChars = Math.max(label.trim().length, maxLength);
      const estimatedWidthPx = Math.min(
        MAX_ESTIMATED_COLUMN_WIDTH_PX,
        Math.max(
          MIN_ESTIMATED_COLUMN_WIDTH_PX,
          Math.round(
            effectiveChars * ESTIMATED_CHARS_TO_PX + ESTIMATED_COLUMN_CHROME_PX,
          ),
        ),
      );

      return {
        label,
        maxLength,
        hasLongCell,
        hasNewline,
        hasWideCell,
        estimatedWidthPx,
      };
    });

    const longOrMultilineColumns = columnStats.filter(
      (col) => col.hasLongCell || col.hasNewline,
    );
    const wideColumns = columnStats.filter((col) => col.hasWideCell);
    const totalRowWidth = columnStats.reduce(
      (sum, col) => sum + col.maxLength,
      0,
    );
    const estimatedTableWidthPx = columnStats.reduce(
      (sum, col) => sum + col.estimatedWidthPx,
      0,
    );
    const availableWidthPx = insideRow
      ? ROW_SLOT_WIDTH_PX
      : READING_COLUMN_WIDTH_PX;
    const maxRecommendedColumns = insideRow
      ? MAX_RECOMMENDED_ROW_TABLE_COLUMNS
      : MAX_RECOMMENDED_TABLE_COLUMNS;

    const hasWideColumns = wideColumns.length >= MIN_WIDE_COLUMNS_FOR_WARNING;
    const hasExcessiveRowWidth =
      columns.length >= MIN_COLUMNS_FOR_ROW_WIDTH_WARNING &&
      totalRowWidth > MAX_TABLE_ROW_WIDTH_CHARS;
    const hasTextHeavyIssue =
      longOrMultilineColumns.length > 0 ||
      hasWideColumns ||
      hasExcessiveRowWidth;

    const hasTooManyColumns = columns.length > maxRecommendedColumns;
    const exceedsWidthBudget = estimatedTableWidthPx > availableWidthPx;
    const hasWidthBudgetIssue = hasTooManyColumns || exceedsWidthBudget;

    if (!hasTextHeavyIssue && !hasWidthBudgetIssue) {
      return;
    }

    const parts: string[] = [];

    if (hasTextHeavyIssue) {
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

      parts.push(`text-heavy columns ${formattedColumns}${rowWidthNote}`);
    }

    if (hasWidthBudgetIssue) {
      const slotLabel = insideRow
        ? `~${availableWidthPx}px row@1 side-by-side slot`
        : `~${availableWidthPx}px report reading column`;
      const columnLimitNote = hasTooManyColumns
        ? ` (aim for <= ${maxRecommendedColumns} columns)`
        : "";
      parts.push(
        `${columns.length} columns (estimated ~${estimatedTableWidthPx}px) crowd the ${slotLabel}${columnLimitNote}`,
      );
    }

    const guidance = (() => {
      if (hasTextHeavyIssue && hasWidthBudgetIssue) {
        return "Drop less relevant or redundant columns, shorten cells to concise phrases, or move detailed explanations into text@1 sections or bullet lists.";
      }
      if (hasWidthBudgetIssue) {
        return "Drop less relevant or redundant columns (or shorten headers/values) so the remaining columns fit comfortably without crowding.";
      }
      return "Shorten cells to concise phrases, or keep a compact summary table and move detailed explanations into text@1 sections or bullet lists.";
    })();

    warnings.push(
      `Document '${documentId}' table '${block.id}': ${parts.join("; ")}. ${guidance}`,
    );
  });

  return warnings;
}
