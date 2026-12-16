import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";
import { isGatewayExcludePattern } from "./isGatewayExcludePattern";

/** Zero-allocation single-slug check requiring at least one matching include and no matching exclude. */
export function rawGatewayPatternsMatchSlug(
  patterns: readonly string[],
  lowerSlug: string,
): boolean {
  let included = false;
  for (const pattern of patterns) {
    if (pattern.length === 0) continue;
    const lower = pattern.toLowerCase();
    if (isGatewayExcludePattern(lower)) {
      const term = lower.slice(1);
      if (term.length > 0 && matchesGatewayGlob(term, lowerSlug)) {
        return false;
      }
    } else if (!included && matchesGatewayGlob(lower, lowerSlug)) {
      included = true;
    }
  }
  return included;
}
