import { isGatewayExcludePattern } from "./isGatewayExcludePattern";

export type CompiledGatewayPatternLists = {
  exactIncludes: Set<string>;
  globIncludes: string[];
  exactExcludes: Set<string>;
  globExcludes: string[];
};

/** Splits raw include/exclude patterns into exact Sets and glob arrays; returns null when there are no includes. */
export function compileGatewayPatternLists(
  patterns: readonly string[],
): CompiledGatewayPatternLists | null {
  const exactIncludes = new Set<string>();
  const globIncludes: string[] = [];
  const exactExcludes = new Set<string>();
  const globExcludes: string[] = [];

  for (const pattern of patterns) {
    const lower = pattern.toLowerCase();
    if (isGatewayExcludePattern(lower)) {
      const term = lower.slice(1);
      if (term.length === 0) continue;
      if (term.includes("*")) {
        globExcludes.push(term);
      } else {
        exactExcludes.add(term);
      }
    } else if (lower.length > 0) {
      if (lower.includes("*")) {
        globIncludes.push(lower);
      } else {
        exactIncludes.add(lower);
      }
    }
  }

  if (exactIncludes.size === 0 && globIncludes.length === 0) {
    return null;
  }
  return { exactIncludes, globIncludes, exactExcludes, globExcludes };
}
