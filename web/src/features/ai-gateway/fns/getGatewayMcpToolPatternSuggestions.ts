import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";
import type { GatewayMcpAccessCatalog } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";

const EXCLUDE_PREFIX = "-";
const MAX_TOOL_SUGGESTIONS = 50;
const MAX_EMPTY_TOOL_EXAMPLES = 3;

export type GatewayMcpToolPatternSuggestion =
  | { kind: "all-tools"; pattern: null }
  | { kind: "server"; pattern: string }
  | { kind: "tool"; pattern: string; serverName: string }
  | { kind: "typed-pattern"; pattern: string };

/**
 * Builds autocomplete suggestions for the MCP access policy tools picker:
 * "All tools" (`*`), `<server>:*` for every server (even when a server's tools
 * could not be listed), matching `<server>:<tool>` items, and the typed pattern.
 */
export function getGatewayMcpToolPatternSuggestions(
  query: string,
  catalog: GatewayMcpAccessCatalog,
  patterns: readonly string[],
): GatewayMcpToolPatternSuggestion[] {
  const excludes = patterns.filter(isGatewayExcludePattern);
  const serverNames = catalog.servers
    .filter((server) => matchesGatewayPatterns(excludes, `${server.name}:*`))
    .map((server) => server.name);

  const suggestableTools = catalog.servers.flatMap((server) =>
    server.tools
      .map((tool) => ({
        slug: `${server.name}:${tool.name}`,
        serverName: server.name,
        toolName: tool.name,
      }))
      .filter((entry) => matchesGatewayPatterns(excludes, entry.slug)),
  );

  const trimmed = query.trim();
  if (!trimmed) {
    return buildEmptySuggestions(serverNames, suggestableTools, patterns);
  }

  const prefix = trimmed.startsWith(EXCLUDE_PREFIX) ? EXCLUDE_PREFIX : "";
  const term = trimmed.slice(prefix.length);
  if (!term) {
    return serverNames.map((name) => ({
      kind: "server" as const,
      pattern: `${prefix}${name}:*`,
    }));
  }

  const typedPattern = toTypedGatewayPattern(trimmed);
  if (typedPattern === null) return [];
  if (typedPattern === "*") {
    return [{ kind: "all-tools", pattern: null }];
  }

  const needle = term.toLowerCase();
  const hasWildcard = term.includes("*");

  const allToolsMatch: GatewayMcpToolPatternSuggestion[] =
    !prefix && needle.length >= 2 && "all tools".startsWith(needle)
      ? [{ kind: "all-tools", pattern: null }]
      : [];

  const matchingServers: GatewayMcpToolPatternSuggestion[] = matchServers(
    serverNames,
    needle,
  ).map((name) => ({
    kind: "server" as const,
    pattern: `${prefix}${name}:*`,
  }));

  const matchingTools: GatewayMcpToolPatternSuggestion[] = suggestableTools
    .filter(
      (entry) =>
        entry.slug.toLowerCase().includes(needle) ||
        entry.toolName.toLowerCase().includes(needle),
    )
    .slice(0, MAX_TOOL_SUGGESTIONS)
    .map((entry) => ({
      kind: "tool" as const,
      pattern: `${prefix}${entry.slug}`,
      serverName: entry.serverName,
    }));

  const matches = dedupeSuggestions(
    [...allToolsMatch, ...matchingServers, ...matchingTools],
    hasWildcard ? typedPattern : null,
  );

  if (term.endsWith(":") && matches.length > 0) {
    return matches;
  }

  const typed: GatewayMcpToolPatternSuggestion = {
    kind: "typed-pattern",
    pattern: typedPattern,
  };
  if (hasWildcard) return [typed, ...matches];

  const hasTyped = matches.some(
    (suggestion) =>
      suggestion.pattern?.toLowerCase() === typedPattern.toLowerCase(),
  );
  return hasTyped ? matches : [...matches, typed];
}

function buildEmptySuggestions(
  serverNames: readonly string[],
  suggestableTools: readonly {
    slug: string;
    serverName: string;
    toolName: string;
  }[],
  patterns: readonly string[],
): GatewayMcpToolPatternSuggestion[] {
  const suggestions: GatewayMcpToolPatternSuggestion[] = [
    ...(patterns.includes("*")
      ? []
      : [{ kind: "all-tools" as const, pattern: null }]),
    ...serverNames.map((name) => ({
      kind: "server" as const,
      pattern: `${name}:*`,
    })),
  ];

  const exampleTools = suggestableTools.slice(0, MAX_EMPTY_TOOL_EXAMPLES);
  for (const tool of exampleTools) {
    suggestions.push({
      kind: "tool",
      pattern: tool.slug,
      serverName: tool.serverName,
    });
  }
  return suggestions;
}

function matchServers(serverNames: readonly string[], needle: string) {
  if (!needle.endsWith(":")) {
    return serverNames.filter((name) => name.toLowerCase().includes(needle));
  }
  const serverQuery = needle.slice(0, -1);
  if (serverQuery.length === 0) return [];
  const exact = serverNames.filter(
    (name) => name.toLowerCase() === serverQuery,
  );
  if (exact.length > 0) return exact;
  return serverNames.filter((name) =>
    name.toLowerCase().startsWith(serverQuery),
  );
}

function dedupeSuggestions(
  suggestions: readonly GatewayMcpToolPatternSuggestion[],
  excludePattern: string | null,
): GatewayMcpToolPatternSuggestion[] {
  const seen = new Set(
    excludePattern === null ? [] : [excludePattern.toLowerCase()],
  );
  return suggestions.filter((suggestion) => {
    if (suggestion.pattern === null) return true;
    const key = suggestion.pattern.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
