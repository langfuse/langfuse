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

  // Keep total initial width within the reading column so `w-full table-fixed`
  // distributes available width proportionally without horizontal clipping.
  const totalRawWidth = rawSizes.reduce((sum, width) => sum + width, 0);
  const scale =
    totalRawWidth > TARGET_TABLE_WIDTH ? TARGET_TABLE_WIDTH / totalRawWidth : 1;

  return rawSizes.map((rawWidth) => ({
    size: Math.max(MIN_EVIDENCE_COLUMN_WIDTH, Math.round(rawWidth * scale)),
    minSize: MIN_EVIDENCE_COLUMN_WIDTH,
  }));
}
