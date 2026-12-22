const MIN_COLUMN_WIDTH = 80;
const TARGET_TABLE_WIDTH = 720;

export function computeEvidenceTableColumnSizes(
  columns: readonly string[],
  rows: readonly { cells: readonly (string | number)[] }[],
): { size: number; minSize: number }[] {
  const remainingBudget =
    TARGET_TABLE_WIDTH - columns.length * MIN_COLUMN_WIDTH;
  if (remainingBudget <= 0) {
    return columns.map(() => ({
      size: MIN_COLUMN_WIDTH,
      minSize: MIN_COLUMN_WIDTH,
    }));
  }

  const weights = columns.map((label, index) => {
    let maxLength = label.trim().length;
    for (const row of rows) {
      const cellLength = String(row.cells[index] ?? "").trim().length;
      if (cellLength > maxLength) maxLength = cellLength;
    }
    return maxLength;
  });

  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

  return weights.map((weight) => {
    const share =
      totalWeight > 0 ? weight / totalWeight : 1 / Math.max(1, columns.length);
    return {
      size: MIN_COLUMN_WIDTH + Math.floor(share * remainingBudget),
      minSize: MIN_COLUMN_WIDTH,
    };
  });
}
