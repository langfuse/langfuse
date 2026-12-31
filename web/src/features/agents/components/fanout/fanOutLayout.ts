export type FanOutNode = {
  id: string;
  /** Agent name; the label on the entry node and on folded agents. */
  name: string;
  kind: "entry" | "agent" | "other";
  /** 0 is the entry node, then one column per call depth. */
  column: number;
  value: number;
  /** Size to draw the bar at when it differs from its value; its bands taper to match. */
  drawnValue?: number;
  sampleCount?: number;
  columnCount?: number;
};
export type FanOutLink = { source: string; target: string; value: number };

export type FanOutPlacedNode = FanOutNode & {
  x: number;
  y: number;
  height: number;
};
export type FanOutBand = {
  key: string;
  source: FanOutPlacedNode;
  target: FanOutPlacedNode;
  value: number;
  /** Top and bottom of the band where it leaves the source bar and where it meets the target bar. */
  sourceY: [number, number];
  targetY: [number, number];
  d: string;
};
type FanOutColumn = {
  column: number;
  /** Left edge of the column's bars. */
  x: number;
  /** Where the column's header and label text starts. */
  textX: number;
  total: number;
};
export type FanOutLayout = {
  width: number;
  height: number;
  columns: FanOutColumn[];
  nodes: FanOutPlacedNode[];
  bands: FanOutBand[];
};

/** The width the column positions are drawn for; other widths scale them. */
const FAN_OUT_WIDTH = 1240;
const FAN_OUT_COLUMN_X = [0, 270, 550, 820, 1060];
const LAST_COLUMN_X = FAN_OUT_COLUMN_X[FAN_OUT_COLUMN_X.length - 1];
export const FAN_OUT_BAR = 6;
const FAN_OUT_GAP = 30;
/** From the right edge of a bar to its label text. */
export const FAN_OUT_LABEL_OFFSET = 8;
const ENTRY_HEIGHT = 400;
/** The chart's height: bars shrink until the tallest column fits it. */
const HEIGHT = 560;
const PAD = 20;
/** Rows a column shows before its smallest agents fold into one. */
export const FAN_OUT_MAX_ROWS = 10;
/** Height of a two-line label, and the least room between two of them. */
const LABEL = 32;
const LABEL_CLEARANCE = 6;
/** Kept free between the widest text of a column and the next column's bars. */
const TEXT_CLEARANCE = 12;

const round = (value: number) => Math.round(value * 100) / 100;

const drawnOf = (node: FanOutNode) => node.drawnValue ?? node.value;

/**
 * Bars in fixed columns, centred vertically, in the order given. A band leaves its source stacked by
 * where its target sits and meets its target stacked by where its source sits, so bands cross as little
 * as the node order allows.
 */
export function layoutFanOut({
  nodes,
  links,
  width,
  textWidths = [],
  spread = false,
  height: target = HEIGHT,
  minBar = 1,
}: {
  nodes: FanOutNode[];
  links: FanOutLink[];
  width: number;
  /** Space the columns evenly across the width, however many there are. */
  spread?: boolean;
  /** The height to draw for; bars and the room between them scale with it. */
  height?: number;
  /**
   * Shortest bar, in px. Applied after the fit, so a short bar grows and its
   * bands fill it, and taller bars keep the scale the fit chose.
   */
  minBar?: number;
  /** Widest header or label per column. Columns move right and the chart grows so no text is covered. */
  textWidths?: number[];
}): FanOutLayout {
  const lastColumn = Math.min(
    FAN_OUT_COLUMN_X.length - 1,
    Math.max(0, ...nodes.map((node) => node.column)),
  );
  const byColumn = Array.from({ length: lastColumn + 1 }, (_, column) =>
    nodes.filter((node) => node.column === column),
  );
  const sums = byColumn.map((column) =>
    column.reduce((sum, node) => sum + node.value, 0),
  );
  const drawnSums = byColumn.map((column) =>
    column.reduce((sum, node) => sum + drawnOf(node), 0),
  );
  let unit = (ENTRY_HEIGHT * target) / HEIGHT / Math.max(1, ...drawnSums);
  // Fit on the proportional heights. A floor inside the fit would shrink taller bars to make room.
  const proportional = (node: FanOutNode) => Math.max(1, drawnOf(node) * unit);
  const heightOf = (node: FanOutNode) => Math.max(minBar, proportional(node));
  // A link takes its share of the bar it meets, including a bar the floor made taller.
  const thickness = (node: FanOutNode, value: number) =>
    node.value > 0 ? (value / node.value) * heightOf(node) : value * unit;
  // Thin bars sit further apart, so their labels keep clear of each other.
  const gapAfter = (
    at: (node: FanOutNode) => number,
    column: FanOutNode[],
    index: number,
  ) =>
    Math.max(
      FAN_OUT_GAP,
      LABEL + LABEL_CLEARANCE - (at(column[index]) + at(column[index + 1])) / 2,
    );
  const stackOf = (at: (node: FanOutNode) => number, column: FanOutNode[]) =>
    column.reduce(
      (sum, node, index) =>
        sum +
        at(node) +
        (index < column.length - 1 ? gapAfter(at, column, index) : 0),
      0,
    );
  const tallest = (at: (node: FanOutNode) => number) =>
    Math.max(0, ...byColumn.map((column) => stackOf(at, column)));
  const room = target - 2 * PAD;
  if (tallest(proportional) > room) {
    let low = 0;
    let high = unit;
    for (let pass = 0; pass < 30; pass++) {
      unit = (low + high) / 2;
      if (tallest(proportional) > room) {
        high = unit;
      } else {
        low = unit;
      }
    }
    unit = low;
  }
  const height = Math.max(target, Math.ceil(tallest(heightOf)) + 2 * PAD);

  const scale = width / FAN_OUT_WIDTH;
  const textOffset = FAN_OUT_BAR + FAN_OUT_LABEL_OFFSET;
  const lastText = textWidths[lastColumn] ?? 0;
  // Spread columns end where the last column's text still fits.
  const spreadEnd = Math.max(
    0,
    Math.min(LAST_COLUMN_X * scale, width - textOffset - lastText),
  );
  const xs: number[] = [];
  for (let column = 0; column <= lastColumn; column++) {
    const scaled = Math.round(
      spread && lastColumn > 0
        ? (spreadEnd * column) / lastColumn
        : FAN_OUT_COLUMN_X[column] * scale,
    );
    const afterText =
      column === 0
        ? 0
        : xs[column - 1] +
          textOffset +
          (textWidths[column - 1] ?? 0) +
          TEXT_CLEARANCE;
    xs.push(Math.max(scaled, Math.ceil(afterText)));
  }
  const columns = xs.map((x, column) => ({
    column,
    x,
    textX: x + textOffset,
    total: byColumn[column][0]?.columnCount ?? sums[column],
  }));

  const placed = new Map<string, FanOutPlacedNode>();
  byColumn.forEach((column, index) => {
    let y = (height - stackOf(heightOf, column)) / 2;
    for (const [at, node] of column.entries()) {
      const nodeHeight = heightOf(node);
      placed.set(node.id, {
        ...node,
        x: xs[index],
        y: round(y),
        height: round(nodeHeight),
      });
      y +=
        nodeHeight +
        (at < column.length - 1 ? gapAfter(heightOf, column, at) : 0);
    }
  });

  const drawn = links.flatMap((link) => {
    const source = placed.get(link.source);
    const target = placed.get(link.target);
    return source && target && source.column < target.column
      ? [{ source, target, value: link.value }]
      : [];
  });
  const stack = (
    side: "source" | "target",
    other: "source" | "target",
  ): Map<string, number> => {
    const offsets = new Map<string, number>();
    const used = new Map<string, number>();
    const ordered = drawn.toSorted(
      (a, b) => a[other].y - b[other].y || a[other].column - b[other].column,
    );
    for (const link of ordered) {
      const at = used.get(link[side].id) ?? 0;
      offsets.set(link.source.id + ">" + link.target.id, at);
      used.set(link[side].id, at + thickness(link[side], link.value));
    }
    return offsets;
  };
  const leaves = stack("source", "target");
  const arrives = stack("target", "source");

  const bands = drawn.map(({ source, target, value }) => {
    const key = source.id + ">" + target.id;
    const x0 = source.x + FAN_OUT_BAR;
    const x1 = target.x;
    const middle = round((x0 + x1) / 2);
    const s0 = round(source.y + (leaves.get(key) ?? 0));
    const s1 = round(s0 + thickness(source, value));
    const t0 = round(target.y + (arrives.get(key) ?? 0));
    const t1 = round(t0 + thickness(target, value));
    return {
      key,
      source,
      target,
      value,
      sourceY: [s0, s1] as [number, number],
      targetY: [t0, t1] as [number, number],
      d:
        `M${x0} ${s0}C${middle} ${s0} ${middle} ${t0} ${x1} ${t0}` +
        `L${x1} ${t1}C${middle} ${t1} ${middle} ${s1} ${x0} ${s1}Z`,
    };
  });

  return {
    width: Math.max(width, Math.ceil(xs[lastColumn] + textOffset + lastText)),
    height,
    columns,
    nodes: [...placed.values()],
    bands,
  };
}
