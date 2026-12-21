const MIN_EVIDENCE_COLUMN_WIDTH = 80;
const MAX_EVIDENCE_COLUMN_WIDTH = 360;
const TARGET_TABLE_WIDTH = 720;
const CHARS_TO_PX = 7;
const HEADER_CHROME_PX = 44;
const COLUMN_LENGTH_PERCENTILE = 0.9;

function percentileCellLength(
  rows: readonly { cells: readonly (string | number)[] }[],
  columnIndex: number,
) {
  if (rows.length === 0) return 0;
  const lengths = rows
    .map((row) => String(row.cells[columnIndex] ?? "").trim().length)
    .sort((left, right) => left - right);
  const index = Math.min(
    lengths.length - 1,
    Math.ceil((lengths.length - 1) * COLUMN_LENGTH_PERCENTILE),
  );
  return lengths[index] ?? 0;
}

export function computeEvidenceTableColumnSizes(
  columns: readonly string[],
  rows: readonly { cells: readonly (string | number)[] }[],
): { size: number; minSize: number }[] {
  const rawSizes = columns.map((label, index) => {
    const effectiveChars = Math.max(
      label.trim().length,
      percentileCellLength(rows, index),
    );
    const estimatedWidth = Math.round(
      effectiveChars * CHARS_TO_PX + HEADER_CHROME_PX,
    );
    return Math.min(
      MAX_EVIDENCE_COLUMN_WIDTH,
      Math.max(MIN_EVIDENCE_COLUMN_WIDTH, estimatedWidth),
    );
  });

  // Scale only the surplus above each column's minimum width so compact columns
  // already at the minimum cannot push the summed width past TARGET_TABLE_WIDTH.
  const totalRawWidth = rawSizes.reduce((sum, width) => sum + width, 0);
  if (totalRawWidth <= TARGET_TABLE_WIDTH) {
    return rawSizes.map((size) => ({
      size,
      minSize: MIN_EVIDENCE_COLUMN_WIDTH,
    }));
  }

  const remainingBudget =
    TARGET_TABLE_WIDTH - columns.length * MIN_EVIDENCE_COLUMN_WIDTH;
  if (remainingBudget <= 0) {
    return rawSizes.map(() => ({
      size: MIN_EVIDENCE_COLUMN_WIDTH,
      minSize: MIN_EVIDENCE_COLUMN_WIDTH,
    }));
  }

  const totalSurplus = rawSizes.reduce(
    (sum, width) => sum + (width - MIN_EVIDENCE_COLUMN_WIDTH),
    0,
  );
  return rawSizes.map((rawWidth) => {
    const surplus = rawWidth - MIN_EVIDENCE_COLUMN_WIDTH;
    const allocatedSurplus =
      totalSurplus > 0
        ? Math.floor((surplus / totalSurplus) * remainingBudget)
        : 0;
    return {
      size: MIN_EVIDENCE_COLUMN_WIDTH + allocatedSurplus,
      minSize: MIN_EVIDENCE_COLUMN_WIDTH,
    };
  });
}
