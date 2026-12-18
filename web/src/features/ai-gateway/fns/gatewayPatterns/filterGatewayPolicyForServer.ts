import { GATEWAY_MCP_VIRTUAL_TOOL_SEPARATOR } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";

type NormalizedPolicy = {
  includes: readonly string[];
  excludes: readonly string[];
};

/**
 * Narrows a pre-normalized (lowercased, split) policy to the patterns that can
 * match `serverName`. Returns `null` when an exclude covers the entire server
 * or no include pattern can match it, keeping `/mcp/resolve` payloads small
 * even for organizations with many MCP servers.
 *
 * When `sourceServerNames` is supplied for a virtual server, excludes targeting
 * any underlying source server (e.g. `linear:delete_*` or `linear:*`) are also
 * translated into `<virtual>:<source>__<tool>` excludes so source-level blocks
 * cannot be bypassed through a virtual endpoint.
 */
export function filterGatewayPolicyForServer(
  policy: NormalizedPolicy,
  serverName: string,
  sourceServerNames?: readonly string[],
): { includes: string[]; excludes: string[] } | null {
  const lowerServerName = serverName.toLowerCase();
  if (
    policy.excludes.some((term) =>
      excludePatternCoversEntireServer(term, lowerServerName),
    )
  ) {
    return null;
  }

  const includes = policy.includes.filter((pattern) =>
    patternCanMatchServer(pattern, lowerServerName),
  );
  if (includes.length === 0) return null;

  const excludes = policy.excludes.filter((term) =>
    patternCanMatchServer(term, lowerServerName),
  );

  if (sourceServerNames && sourceServerNames.length > 0) {
    const excludeSet = new Set(excludes);
    for (const rawSourceName of sourceServerNames) {
      const lowerSource = rawSourceName.toLowerCase();
      for (const term of policy.excludes) {
        const translated = translateSourceExcludeToVirtual(
          term,
          lowerServerName,
          lowerSource,
        );
        if (translated && !excludeSet.has(translated)) {
          excludeSet.add(translated);
          excludes.push(translated);
        }
      }
    }
  }

  return { includes, excludes };
}

function translateSourceExcludeToVirtual(
  lowerTerm: string,
  lowerVirtualName: string,
  lowerSourceName: string,
): string | null {
  if (lowerTerm.length === 0) return null;
  if (excludePatternCoversEntireServer(lowerTerm, lowerSourceName)) {
    return `${lowerVirtualName}:${lowerSourceName}${GATEWAY_MCP_VIRTUAL_TOOL_SEPARATOR}*`;
  }
  const colonIndex = lowerTerm.indexOf(":");
  if (colonIndex === -1) return null;
  const serverPart = lowerTerm.slice(0, colonIndex);
  const toolPart = lowerTerm.slice(colonIndex + 1);
  if (toolPart.length === 0) return null;
  if (!matchesGatewayGlob(serverPart, lowerSourceName)) return null;
  return `${lowerVirtualName}:${lowerSourceName}${GATEWAY_MCP_VIRTUAL_TOOL_SEPARATOR}${toolPart}`;
}

function isAllWildcards(value: string): boolean {
  return value.length > 0 && [...value].every((ch) => ch === "*");
}

function patternCanMatchServer(
  lowerPattern: string,
  lowerServerName: string,
): boolean {
  if (lowerPattern.length === 0) return false;
  const serverPrefix = `${lowerServerName}:`;
  const colonIndex = lowerPattern.indexOf(":");
  if (colonIndex !== -1) {
    const serverPart = lowerPattern.slice(0, colonIndex);
    const toolPart = lowerPattern.slice(colonIndex + 1);
    if (toolPart.length === 0) return false;
    if (matchesGatewayGlob(serverPart, lowerServerName)) return true;
    // A wildcard in `serverPart` can also match across the first `:` when a tool name contains `:`.
    const wildcardIndex = serverPart.indexOf("*");
    return (
      wildcardIndex !== -1 &&
      serverPrefix.startsWith(serverPart.slice(0, wildcardIndex))
    );
  }
  if (!lowerPattern.includes("*")) return false;
  const firstLiteral = lowerPattern.slice(0, lowerPattern.indexOf("*"));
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
