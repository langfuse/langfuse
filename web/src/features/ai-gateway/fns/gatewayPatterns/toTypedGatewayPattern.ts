const EXCLUDE_PREFIX = "-";

/**
 * Converts typed text into a gateway glob pattern, keeping a leading `-`:
 * - Terms with `:` or leading `*` are kept as-is (`github:delete_*`, `*delete*`).
 * - Colonless wildcard terms without a leading `*` match across any namespace
 *   (`delete_*` -> `*:delete_*`, `-delete_*` -> `-*:delete_*`).
 * - Plain terms without `:` or `*` are wrapped in `*...*`.
 * Returns null for blank text.
 */
export function toTypedGatewayPattern(text: string): string | null {
  const trimmed = text.trim();
  const prefix = trimmed.startsWith(EXCLUDE_PREFIX) ? EXCLUDE_PREFIX : "";
  const term = trimmed.slice(prefix.length).trim();
  if (!term) return null;
  if (term.includes(":") || term.startsWith("*")) {
    return `${prefix}${term}`;
  }
  if (term.includes("*")) {
    return `${prefix}*:${term}`;
  }
  return `${prefix}*${term}*`;
}
