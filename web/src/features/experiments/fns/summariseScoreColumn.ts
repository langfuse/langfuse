/* eslint-disable @repo/export-rules */
import type { AggregatedScoreData } from "@langfuse/shared";

/** The score's declared type, which decides what an aggregate of it can mean. */
export type ScoreColumnDataType = "NUMERIC" | "BOOLEAN" | "CATEGORICAL";

/** One item's pair of aggregates for a single score column. */
export type ScoreColumnPair = {
  baseline: AggregatedScoreData | null;
  comparison: AggregatedScoreData | null;
};

export type ScoreColumnAggregate =
  /** Mean of the items' values. NUMERIC only. */
  | { kind: "average"; value: number; count: number }
  /** Share of `true` across the items. BOOLEAN only. */
  | { kind: "trueRate"; value: number; count: number }
  /** Categorical scores have no mean, so the modal value carries the column. */
  | {
      kind: "distribution";
      modalValue: string;
      distribution: Array<{ value: string; count: number }>;
      count: number;
    };

type ScoreColumnMovement = {
  /** Items the baseline — the experiment you opened — scored better on. */
  improved: number;
  /** Items the baseline scored worse on. */
  regressed: number;
  unchanged: number;
  /** A different value with no order to it — categorical only. */
  changed: number;
  /**
   * Missing scores or scores that cannot be compared, including categorical
   * scores with conflicting labels on the same item.
   */
  notComparable: number;
};

export type ScoreColumnSummary = {
  itemCount: number;
  baseline: ScoreColumnAggregate | null;
  comparison: ScoreColumnAggregate | null;
  /** Mean `baseline − comparison` over items with comparable ordered scores. */
  delta: number | null;
  /** Null when no comparison is selected. */
  movement: ScoreColumnMovement | null;
};

const BOOLEAN_TRUE_VALUES = new Set(["true", "True"]);

const countValues = (aggregate: AggregatedScoreData) =>
  aggregate.type === "NUMERIC"
    ? aggregate.values.length
    : aggregate.valueCounts.reduce((total, entry) => total + entry.count, 0);

/**
 * The score read as a number, so two items can be ordered. A boolean's ordered
 * reading is its true-rate (false < true); a categorical has none.
 */
export const readOrderedScoreValue = (
  aggregate: AggregatedScoreData | null,
  dataType: ScoreColumnDataType,
): number | null => {
  if (!aggregate) return null;
  if (dataType === "CATEGORICAL") return null;
  if (aggregate.type === "NUMERIC") return aggregate.average;
  if (dataType !== "BOOLEAN") return null;

  const total = countValues(aggregate);
  if (total === 0) return null;
  const trueCount = aggregate.valueCounts
    .filter((entry) => BOOLEAN_TRUE_VALUES.has(entry.value))
    .reduce((sum, entry) => sum + entry.count, 0);
  return trueCount / total;
};

/**
 * The single categorical value of an item, or null if it carries several.
 * Distinct values, not raw ones: several annotators who all picked the same
 * value still leave the item with one value to stand for it, while annotators
 * who disagree leave it with none.
 */
const singleCategoricalValue = (
  aggregate: AggregatedScoreData | null,
): string | null => {
  if (!aggregate || aggregate.type !== "CATEGORICAL") return null;
  const distinct = new Set(aggregate.values);
  return distinct.size === 1 ? (aggregate.values[0] ?? null) : null;
};

const aggregateAcrossItems = (
  aggregates: AggregatedScoreData[],
  dataType: ScoreColumnDataType,
): ScoreColumnAggregate | null => {
  if (aggregates.length === 0) return null;

  if (dataType === "CATEGORICAL") {
    const counts = new Map<string, number>();
    let counted = 0;
    for (const aggregate of aggregates) {
      // One vote per item, so the modal count and the total it is printed over
      // are both counts of items. Pooling each item's raw values instead let a
      // value scored by several annotators on one item out-count the items
      // themselves, and the header read "A 7/5".
      const value = singleCategoricalValue(aggregate);
      if (value === null) continue;
      counts.set(value, (counts.get(value) ?? 0) + 1);
      counted += 1;
    }
    if (counts.size === 0) return null;
    // Most frequent first, ties by value so the header is stable across fetches.
    const distribution = [...counts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
    return {
      kind: "distribution",
      modalValue: distribution[0].value,
      distribution,
      count: counted,
    };
  }

  const values = aggregates
    .map((aggregate) => readOrderedScoreValue(aggregate, dataType))
    .filter((value): value is number => value !== null);
  if (values.length === 0) return null;

  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return dataType === "BOOLEAN"
    ? { kind: "trueRate", value: mean, count: values.length }
    : { kind: "average", value: mean, count: values.length };
};

const emptyMovement = (): ScoreColumnMovement => ({
  improved: 0,
  regressed: 0,
  unchanged: 0,
  changed: 0,
  notComparable: 0,
});

/**
 * Summarises scores for the items on the current page. Each run's aggregate
 * uses the items it scored. Ordered comparisons use items scored by both runs.
 *
 * A delta chip describes the thing it is attached to, and this summary is the
 * header of the experiment you opened — so the delta reads
 * `baseline − comparison` and an item counts as improved when the baseline
 * scored better. (A stacked cell line belongs to its comparison instead, and
 * keeps the opposite frame.)
 *
 * An item with no score on either side is **not comparable**, never a
 * regression: it is counted separately and stays visible in the header's hover.
 * Categorical scores have no order, so they only ever report changed/unchanged.
 */
export const summariseScoreColumn = ({
  pairs,
  dataType,
  hasComparison,
}: {
  pairs: ScoreColumnPair[];
  dataType: ScoreColumnDataType;
  hasComparison: boolean;
}): ScoreColumnSummary => {
  const baseline = aggregateAcrossItems(
    pairs
      .map((pair) => pair.baseline)
      .filter((aggregate): aggregate is AggregatedScoreData => !!aggregate),
    dataType,
  );

  if (!hasComparison) {
    return {
      itemCount: pairs.length,
      baseline,
      comparison: null,
      delta: null,
      movement: null,
    };
  }

  const comparison = aggregateAcrossItems(
    pairs
      .map((pair) => pair.comparison)
      .filter((aggregate): aggregate is AggregatedScoreData => !!aggregate),
    dataType,
  );

  const movement = emptyMovement();
  let differenceSum = 0;
  for (const pair of pairs) {
    if (!pair.baseline || !pair.comparison) {
      movement.notComparable += 1;
      continue;
    }

    if (dataType === "CATEGORICAL") {
      const baselineValue = singleCategoricalValue(pair.baseline);
      const comparisonValue = singleCategoricalValue(pair.comparison);
      if (baselineValue === null || comparisonValue === null) {
        movement.notComparable += 1;
      } else if (baselineValue === comparisonValue) {
        movement.unchanged += 1;
      } else {
        movement.changed += 1;
      }
      continue;
    }

    const baselineValue = readOrderedScoreValue(pair.baseline, dataType);
    const comparisonValue = readOrderedScoreValue(pair.comparison, dataType);
    if (baselineValue === null || comparisonValue === null) {
      movement.notComparable += 1;
      continue;
    }

    differenceSum += baselineValue - comparisonValue;
    if (baselineValue > comparisonValue) {
      movement.improved += 1;
    } else if (baselineValue < comparisonValue) {
      movement.regressed += 1;
    } else {
      movement.unchanged += 1;
    }
  }

  const comparableCount = pairs.length - movement.notComparable;

  return {
    itemCount: pairs.length,
    baseline,
    comparison,
    delta:
      dataType !== "CATEGORICAL" && comparableCount > 0
        ? differenceSum / comparableCount
        : null,
    movement,
  };
};
