import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";
import { isGatewayExcludePattern } from "./isGatewayExcludePattern";

/**
 * Compiles raw include/exclude patterns into a lowercased-slug predicate.
 * Returns `null` when there are no include patterns (fails closed).
 */
export function compileGatewayPatternMatcher(
  patterns: readonly string[],
): ((lowerSlug: string) => boolean) | null {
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

  return (lowerSlug: string) => {
    const isIncluded =
      exactIncludes.has(lowerSlug) ||
      globIncludes.some((pattern) => matchesGatewayGlob(pattern, lowerSlug));
    if (!isIncluded) return false;
    return (
      !exactExcludes.has(lowerSlug) &&
      !globExcludes.some((pattern) => matchesGatewayGlob(pattern, lowerSlug))
    );
  };
}
