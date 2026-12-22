const EXCLUDE_PREFIX = "-";

/**
 * Converts typed text into a gateway glob pattern: wrapped in `*` unless it
 * already names a namespace (`:`) or uses a wildcard (`*`), keeping a leading
 * `-` and stripping whitespace after `-`. Returns null for blank text.
 *
 * With `plainIncludesMatchItemOnly`, a plain include word only matches item
 * names (`*:*word*`). Plain excludes stay broad so they never allow more.
 */
export function toTypedGatewayPattern(
  text: string,
  options?: { plainIncludesMatchItemOnly?: boolean },
): string | null {
  const trimmed = text.trim();
  const prefix = trimmed.startsWith(EXCLUDE_PREFIX) ? EXCLUDE_PREFIX : "";
  const term = trimmed.slice(prefix.length).trim();
  if (!term) return null;
  if (term.includes("*") || term.includes(":")) return `${prefix}${term}`;
  if (options?.plainIncludesMatchItemOnly && !prefix) return `*:*${term}*`;
  return `${prefix}*${term}*`;
}
