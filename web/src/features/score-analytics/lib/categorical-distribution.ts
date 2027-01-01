// Missing categories use a dedicated sentinel in score comparison results.
const UNMATCHED = "__unmatched__";

/**
 * Calculate score2 items that have no matching score1 items
 * by comparing total score2Individual counts vs matched counts in stackedDistribution
 */
export function calculateUnmatchedScore2Distribution(
  score2Individual: Array<{ binIndex: number; count: number }>,
  stackedDistribution: Array<{
    score1Category: string;
    score2Stack: string;
    count: number;
  }>,
  score2Categories: string[],
): Array<{
  score1Category: string;
  score2Stack: string;
  count: number;
}> {
  // Build total counts map from score2Individual
  const totalCountsMap = new Map<string, number>();
  score2Individual.forEach((item) => {
    // Bounds check
    if (item.binIndex >= 0 && item.binIndex < score2Categories.length) {
      const category = score2Categories[item.binIndex];
      if (category !== undefined) {
        totalCountsMap.set(category, item.count);
      }
    }
  });

  // Build matched counts map, excluding already-unmatched items
  const matchedCountsMap = new Map<string, number>();
  stackedDistribution.forEach((item) => {
    // Skip existing unmatched markers
    if (item.score2Stack !== UNMATCHED && item.score1Category !== UNMATCHED) {
      const currentCount = matchedCountsMap.get(item.score2Stack) || 0;
      matchedCountsMap.set(item.score2Stack, currentCount + item.count);
    }
  });

  // Calculate unmatched counts with edge case handling
  const unmatchedDistribution: Array<{
    score1Category: string;
    score2Stack: string;
    count: number;
  }> = [];

  score2Categories.forEach((category) => {
    const totalCount = totalCountsMap.get(category) || 0;
    const matchedCount = matchedCountsMap.get(category) || 0;

    // Prevent negative counts (edge case: race conditions)
    const unmatchedCount = Math.max(0, totalCount - matchedCount);

    // Only add if there are unmatched items
    if (unmatchedCount > 0) {
      unmatchedDistribution.push({
        score1Category: UNMATCHED,
        score2Stack: category,
        count: unmatchedCount,
      });
    }
  });

  return unmatchedDistribution;
}

export function buildCategoricalDistributionChartData({
  stackedDistribution,
  score2Categories,
  score2Name,
  score2Source,
  colors,
}: {
  stackedDistribution?: Array<{
    score1Category: string;
    score2Stack: string;
    count: number;
  }>;
  score2Categories?: string[];
  score2Name?: string;
  score2Source?: string;
  colors: Record<string, string>;
}) {
  const stacks = new Set(
    (score2Categories ?? []).filter((key) => key !== UNMATCHED),
  );
  const grouped = new Map<string, Record<string, number>>();
  for (const item of stackedDistribution ?? []) {
    const key = item.score2Stack;
    stacks.add(key);
    const values = grouped.get(item.score1Category) ?? {};
    values[key] = (values[key] ?? 0) + item.count;
    grouped.set(item.score1Category, values);
  }
  const keys = [...stacks].filter((key) => key !== UNMATCHED).sort();
  if (stacks.has(UNMATCHED)) keys.push(UNMATCHED);
  return {
    data: [...grouped]
      .sort(([a], [b]) => {
        if (a === UNMATCHED) return 1;
        if (b === UNMATCHED) return -1;
        return a.localeCompare(b);
      })
      .map(([key, values]) => ({
        key: key === UNMATCHED ? "no match" : key,
        values: Object.fromEntries(
          keys.map((stack) => [stack, values[stack] ?? 0]),
        ),
      })),
    series: keys.map((key) => ({
      id: key,
      label: key === UNMATCHED ? "no match" : key,
      color:
        key === UNMATCHED
          ? "hsl(var(--muted))"
          : (colors[`${score2Name} (${score2Source}): ${key}`] ??
            colors[key] ??
            Object.values(colors)[0] ??
            "hsl(var(--chart-1))"),
    })),
  };
}
