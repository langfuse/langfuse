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
 * When `virtualSources` is supplied for a virtual server, every policy exclude
 * is evaluated directly against each picked `<source>:<tool>` slug so no
 * source-level block (with or without `:`) can be bypassed through a virtual
 * endpoint.
 */
export function filterGatewayPolicyForServer(
  policy: NormalizedPolicy,
  serverName: string,
  virtualSources?: ReadonlyArray<{
    serverName: string;
    tools: readonly string[];
  }>,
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

  if (
    virtualSources &&
    virtualSources.length > 0 &&
    policy.excludes.length > 0
  ) {
    const excludeSet = new Set(excludes);
    for (const source of virtualSources) {
      const lowerSource = source.serverName.toLowerCase();
      for (const tool of source.tools) {
        const lowerTool = tool.toLowerCase();
        const sourceSlug = `${lowerSource}:${lowerTool}`;
        if (
          policy.excludes.some((term) => matchesGatewayGlob(term, sourceSlug))
        ) {
          const virtualExclude = `${lowerServerName}:${lowerSource}${GATEWAY_MCP_VIRTUAL_TOOL_SEPARATOR}${lowerTool}`;
          if (!excludeSet.has(virtualExclude)) {
            excludeSet.add(virtualExclude);
            excludes.push(virtualExclude);
          }
        }
      }
    }
  }

  return { includes, excludes };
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
