const EXCLUDE_PREFIX = "-";

/**
 * Converts typed text into a gateway glob pattern: wrapped in `*` unless it
 * already names a namespace (`:`) or uses a wildcard (`*`), keeping a leading
 * `-` and stripping whitespace after `-`. Returns null for blank text.
 *
 * With `matchItemNameOnly`, text without a namespace only matches item names
 * (`*:*word*`), so covering a whole source means naming it (`source:*`).
 *
 * `editedPattern` is the saved pattern being edited: unchanged text keeps it
 * as is, so opening a chip never changes what it matches.
 */
export function toTypedGatewayPattern(
  text: string,
  options?: { matchItemNameOnly?: boolean; editedPattern?: string | null },
): string | null {
  const trimmed = text.trim();
  if (trimmed && trimmed === options?.editedPattern) return trimmed;
  const prefix = trimmed.startsWith(EXCLUDE_PREFIX) ? EXCLUDE_PREFIX : "";
  const term = trimmed.slice(prefix.length).trim();
  if (!term) return null;
  if (term.includes(":") || /^\*+$/.test(term)) return `${prefix}${term}`;
  const glob = term.includes("*") ? term : `*${term}*`;
  return `${prefix}${options?.matchItemNameOnly ? "*:" : ""}${glob}`;
}
