import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";

type CompiledPolicy = {
  includes: string[];
  excludes: string[];
};

/**
 * Compiles an organization caller's matched model access policies into a fast
 * slug predicate. Null means the organization has not customized Default
 * (implicit `*`, allowing every connection-enabled model).
 *
 * Unlike per-key narrowing patterns, an empty policy (`[]`) or an exclude-only
 * policy grants no models — every policy must explicitly include what it grants.
 */
export function compileGatewayModelAccessPolicies(
  policies: readonly (readonly string[])[] | null | undefined,
): (modelSlug: string) => boolean {
  if (policies == null) return () => true;

  const compiled: CompiledPolicy[] = [];
  for (const patterns of policies) {
    const includes: string[] = [];
    const excludes: string[] = [];
    for (const pattern of patterns) {
      const lower = pattern.toLowerCase();
      if (isGatewayModelExcludePattern(lower)) {
        const term = lower.slice(1);
        if (term.length > 0) excludes.push(term);
      } else if (lower.length > 0) {
        includes.push(lower);
      }
    }
    if (includes.length > 0) {
      compiled.push({ includes, excludes });
    }
  }

  if (compiled.length === 0) return () => false;

  return (modelSlug: string) => {
    const slug = modelSlug.toLowerCase();
    return compiled.some(
      (policy) =>
        policy.includes.some((pattern) => matchesGlob(pattern, slug)) &&
        !policy.excludes.some((pattern) => matchesGlob(pattern, slug)),
    );
  };
}

function matchesGlob(pattern: string, value: string) {
  const parts = pattern.split("*");
  if (parts.length === 1) return pattern === value;
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  if (
    value.length < first.length + last.length ||
    !value.startsWith(first) ||
    !value.endsWith(last)
  ) {
    return false;
  }
  let position = first.length;
  const end = value.length - last.length;
  for (const part of parts.slice(1, -1)) {
    const index = value.indexOf(part, position);
    if (index === -1 || index + part.length > end) return false;
    position = index + part.length;
  }
  return true;
}
