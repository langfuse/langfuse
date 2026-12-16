import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";
import type { CompiledGatewayPatternLists } from "./compileGatewayPatternLists";

/** Evaluates a pre-compiled pattern list against a lowercased slug. */
export function compiledGatewayPatternListsMatchSlug(
  compiled: CompiledGatewayPatternLists,
  lowerSlug: string,
): boolean {
  const isIncluded =
    compiled.exactIncludes.has(lowerSlug) ||
    compiled.globIncludes.some((pattern) =>
      matchesGatewayGlob(pattern, lowerSlug),
    );
  if (!isIncluded) return false;
  return (
    !compiled.exactExcludes.has(lowerSlug) &&
    !compiled.globExcludes.some((pattern) =>
      matchesGatewayGlob(pattern, lowerSlug),
    )
  );
}
