import { type GraphNodeData } from "../types";

/**
 * Deterministic node sizing. ELK needs each node's width/height up front (it
 * lays out abstract boxes and never sees our HTML), so we estimate the box from
 * the (truncated) label rather than measuring the DOM. Estimating keeps layout
 * pure and synchronous to feed; the small inaccuracy vs. real text metrics is
 * absorbed by node padding.
 * @internal
 */
export const NODE_HEIGHT = 34;
/** @internal */
export const MAX_LABEL_LENGTH = 28;

/** @internal */
export const APPROX_CHAR_WIDTH = 6.6; // px per char at the ~13px label font
const ICON_SLOT = 22; // type icon + gap
const PADDING_X = 22; // left + right padding
/** @internal */
export const MIN_WIDTH = 96;
/** @internal */
export const MAX_WIDTH = 240;

const labelSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

/** Truncate a label to keep nodes compact; full name is shown on hover. */
export function truncateLabel(label: string): string {
  if (label.length <= MAX_LABEL_LENGTH) return label;

  // Keep the width estimate's code-unit budget without cutting a grapheme.
  const limit = MAX_LABEL_LENGTH - 1;
  const end = labelSegmenter.segment(label).containing(limit)?.index ?? limit;
  return `${label.slice(0, end).trimEnd()}…`;
}

export function measureNode(
  node: Pick<GraphNodeData, "label">,
  // Extra characters to reserve for the observation counter (e.g. " (2/3)"), so
  // it isn't ellipsized at render time.
  counterChars = 0,
): {
  width: number;
  height: number;
} {
  const label = truncateLabel(node.label);
  const width = Math.min(
    MAX_WIDTH + counterChars * APPROX_CHAR_WIDTH,
    Math.max(
      MIN_WIDTH,
      (label.length + counterChars) * APPROX_CHAR_WIDTH + ICON_SLOT + PADDING_X,
    ),
  );
  return { width: Math.round(width), height: NODE_HEIGHT };
}
