import { splitGatewayMcpPolicyEntry } from "@/src/features/ai-gateway/fns/gatewayPatterns/splitGatewayMcpPolicyEntry";
import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";

type NormalizedPolicy = {
  includes: readonly string[];
  excludes: readonly string[];
};

/**
 * Narrows a pre-normalized (lowercased, split) MCP access policy to the entries
 * that apply to `serverName`, keeping `/mcp/resolve` payloads small. For a virtual
 * server, excludes for its source servers are kept too, because the gateway also
 * applies them there. Returns `null` when the policy allows no tool of the server.
 */
export function filterGatewayPolicyForServer(
  policy: NormalizedPolicy,
  serverName: string,
  sourceServerNames: readonly string[] = [],
): { includes: string[]; excludes: string[] } | null {
  const includes = policy.includes.filter((entry) =>
    appliesToServer(entry, serverName),
  );
  const excludesEveryTool = policy.excludes.some(
    (entry) =>
      appliesToServer(entry, serverName) &&
      /^\*+$/.test(splitGatewayMcpPolicyEntry(entry).toolGlob),
  );
  if (includes.length === 0 || excludesEveryTool) return null;
  return {
    includes,
    excludes: policy.excludes.filter((entry) =>
      [serverName, ...sourceServerNames].some((name) =>
        appliesToServer(entry, name),
      ),
    ),
  };
}

function appliesToServer(entry: string, serverName: string) {
  const { serverGlob, toolGlob } = splitGatewayMcpPolicyEntry(entry);
  return (
    toolGlob.length > 0 &&
    matchesGatewayGlob(serverGlob, serverName.toLowerCase())
  );
}
