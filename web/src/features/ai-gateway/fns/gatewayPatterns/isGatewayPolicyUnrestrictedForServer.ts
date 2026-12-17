import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";

/**
 * Whether a pre-normalized (lowercased, split) policy allows every tool on
 * `serverName` without exclusions (matches Rust `McpToolPolicy::is_unrestricted_for`).
 */
export function isGatewayPolicyUnrestrictedForServer(
  policy: { includes: readonly string[]; excludes: readonly string[] },
  serverName: string,
): boolean {
  if (policy.excludes.length > 0) return false;
  const lowerServerName = serverName.toLowerCase();
  return policy.includes.some((pattern) => {
    if (isAllWildcards(pattern)) return true;
    const colonIndex = pattern.indexOf(":");
    if (colonIndex === -1) return false;
    const serverPart = pattern.slice(0, colonIndex);
    const toolPart = pattern.slice(colonIndex + 1);
    return (
      isAllWildcards(toolPart) &&
      matchesGatewayGlob(serverPart, lowerServerName)
    );
  });
}

function isAllWildcards(value: string): boolean {
  return value.length > 0 && [...value].every((ch) => ch === "*");
}
