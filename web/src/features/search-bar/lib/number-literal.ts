// When a search bar metadata equality value counts as a number. Metadata
// values are stored as text, so an unquoted `=` compares as a number only for
// a value that reads the same as text and as a double. Rejects anything that
// would match more than the user wrote (`007` matching "7") or less precisely
// (a 17-digit id rounded to a double). The sidebar facet's "equals (number)"
// is an explicit pick and takes any finite number instead.

import type { FilterNode } from "./ast";
import type { FieldRef } from "./fields";

const DECIMAL_LITERAL = /^-?(0|[1-9]\d*)(\.\d+)?$/;

// A double holds every decimal of up to 15 significant digits exactly
// (DBL_DIG), so such a literal survives text → number → comparison.
const MAX_SIGNIFICANT_DIGITS = 15;

/**
 * `text` as the number it spells, or null when equality on it must stay a
 * text match.
 *
 * Accepts a plain decimal with at most 15 significant digits: `2`, `-1.5`.
 *
 * Rejects:
 * - leading zeros (`007`) and a leading `+`
 * - exponents (`1e3`), hex (`0x10`), `inf`
 * - a bare or trailing point (`.5`, `2.`) and surrounding whitespace
 * - longer digit strings such as ids
 * - a decimal whose number prints with an exponent (`0.0000001` is `1e-7`),
 *   which the search bar could not write back
 */
export function metadataNumberLiteral(text: string): number | null {
  if (!DECIMAL_LITERAL.test(text)) return null;
  const significant = text.replace(/[-.]/g, "").replace(/^0+/, "");
  if (significant.length > MAX_SIGNIFICANT_DIGITS) return null;
  const number = Number(text);
  // A nonzero literal below the smallest double reads as 0 (it would match 0).
  if (number === 0 && significant !== "") return null;
  return DECIMAL_LITERAL.test(String(number)) ? number : null;
}

/**
 * Whether `value` reads as a number on `ref`: a metadata key on a view that
 * compares metadata numbers, and a literal `metadataNumberLiteral` accepts.
 */
export function isNumericMetadataLiteral(
  ref: FieldRef | null,
  value: string,
): boolean {
  return (
    ref?.type === "metadata" &&
    ref.numeric === true &&
    metadataNumberLiteral(value) !== null
  );
}

/**
 * The number a search bar filter compares metadata with, or null when it is
 * not a numeric equality: an unquoted literal under `:=` on a view that
 * compares metadata numbers.
 */
export function numericMetadataEquality(
  ref: FieldRef | null,
  filter: Pick<FilterNode, "op" | "quoted" | "values">,
): number | null {
  if (filter.op !== "exact" || filter.quoted === true) return null;
  const [value, ...rest] = filter.values;
  if (value === undefined || rest.length > 0) return null;
  return isNumericMetadataLiteral(ref, value) ? Number(value) : null;
}
