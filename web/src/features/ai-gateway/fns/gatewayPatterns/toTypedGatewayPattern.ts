const EXCLUDE_PREFIX = "-";

/**
 * Converts typed text into a gateway glob pattern: wrapped in `*` unless it
 * already names a namespace (`:`) or uses a wildcard (`*`), keeping a leading
 * `-` and stripping whitespace after `-`. Returns null for blank text.
 */
export function toTypedGatewayPattern(text: string): string | null {
  const trimmed = text.trim();
  const prefix = trimmed.startsWith(EXCLUDE_PREFIX) ? EXCLUDE_PREFIX : "";
  const term = trimmed.slice(prefix.length).trim();
  if (!term) return null;
  return term.includes("*") || term.includes(":")
    ? `${prefix}${term}`
    : `${prefix}*${term}*`;
}
