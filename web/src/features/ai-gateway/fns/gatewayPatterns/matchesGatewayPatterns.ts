import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";

/**
 * Whether `patterns` allow `slug` (`*` wildcard, leading `-` excludes, case-insensitive).
 * Without include patterns, every slug not excluded is allowed. Null allows everything.
 */
export function matchesGatewayPatterns(
  patterns: readonly string[] | null,
  slug: string,
): boolean {
  if (patterns === null) return true;
  const lowerSlug = slug.toLowerCase();
  const lowerCasePatterns = patterns.map((pattern) => pattern.toLowerCase());
  const includes = lowerCasePatterns.filter(
    (pattern) => !pattern.startsWith("-"),
  );
  const excludes = lowerCasePatterns
    .filter((pattern) => pattern.startsWith("-"))
    .map((pattern) => pattern.slice(1).trim())
    .filter((term) => term.length > 0);
  const isIncluded =
    includes.length === 0 ||
    includes.some((pattern) => matchesGatewayGlob(pattern, lowerSlug));
  return (
    isIncluded &&
    !excludes.some((pattern) => matchesGatewayGlob(pattern, lowerSlug))
  );
}
