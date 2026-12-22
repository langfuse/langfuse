const CONTAINS_WORD_RE = /^-?\s*(\*:)?\*([^*:]+)\*$/;

export type GatewayPatternNouns = {
  itemSingular: string;
  itemPlural: string;
  sourceSingular: string;
  supportVirtualModels?: boolean;
};

/**
 * Says which names a `*word*` or `*:*word*` pattern checks (e.g. `server or tool name contains "search"`),
 * ignoring a leading `-`. Returns null for any other pattern.
 */
export function describeGatewayWordMatch(
  pattern: string,
  { itemSingular, sourceSingular }: GatewayPatternNouns,
): string | null {
  const match = CONTAINS_WORD_RE.exec(pattern);
  if (!match) return null;
  const scope = match[1]
    ? itemSingular
    : `${sourceSingular} or ${itemSingular}`;
  return `${scope} name contains "${match[2]}"`;
}
