import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";

/**
 * Whether a pre-normalized (lowercased, split) policy can allow at least one
 * tool on `serverName` (has a matching include and no exclude covering the entire server).
 */
export function canGatewayPatternsMatchServer(
  policy: { includes: readonly string[]; excludes: readonly string[] },
  serverName: string,
): boolean {
  const lowerServerName = serverName.toLowerCase();
  if (
    policy.excludes.some((term) =>
      excludePatternCoversEntireServer(term, lowerServerName),
    )
  ) {
    return false;
  }
  return policy.includes.some((pattern) =>
    includePatternCanMatchServer(pattern, lowerServerName),
  );
}

function isAllWildcards(value: string): boolean {
  return value.length > 0 && [...value].every((ch) => ch === "*");
}

function includePatternCanMatchServer(
  lowerPattern: string,
  lowerServerName: string,
): boolean {
  if (lowerPattern.length === 0) return false;
  const colonIndex = lowerPattern.indexOf(":");
  if (colonIndex !== -1) {
    const serverPart = lowerPattern.slice(0, colonIndex);
    const toolPart = lowerPattern.slice(colonIndex + 1);
    return (
      toolPart.length > 0 && matchesGatewayGlob(serverPart, lowerServerName)
    );
  }
  if (!lowerPattern.includes("*")) return false;
  const firstLiteral = lowerPattern.slice(0, lowerPattern.indexOf("*"));
  const serverPrefix = `${lowerServerName}:`;
  return (
    serverPrefix.startsWith(firstLiteral) ||
    firstLiteral.startsWith(serverPrefix)
  );
}

function excludePatternCoversEntireServer(
  lowerTerm: string,
  lowerServerName: string,
): boolean {
  if (lowerTerm.length === 0) return false;
  if (isAllWildcards(lowerTerm)) return true;
  const colonIndex = lowerTerm.indexOf(":");
  if (colonIndex !== -1) {
    const serverPart = lowerTerm.slice(0, colonIndex);
    const toolPart = lowerTerm.slice(colonIndex + 1);
    return (
      isAllWildcards(toolPart) &&
      matchesGatewayGlob(serverPart, lowerServerName)
    );
  }
  return (
    lowerTerm.endsWith("*") &&
    matchesGatewayGlob(lowerTerm, `${lowerServerName}:`)
  );
}
