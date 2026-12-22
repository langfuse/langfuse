import { filterGatewayPolicyForServer } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayPolicyForServer";
import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";

type NormalizedPolicy = Parameters<typeof filterGatewayPolicyForServer>[0];

/**
 * Returns the `tools` a pre-normalized MCP access policy allows on `serverName`.
 * For a virtual server, pass each source with its own tool names (no `<source>__`
 * prefix): excludes for the source server also block its tools in the virtual one.
 */
export function filterGatewayMcpToolsByPolicy(params: {
  policy: NormalizedPolicy;
  serverName: string;
  sourceServerName: string;
  tools: readonly string[];
}): string[] {
  const { policy, serverName, sourceServerName, tools } = params;
  const serverPolicy = filterGatewayPolicyForServer(policy, serverName);
  const sourcePolicy = filterGatewayPolicyForServer(
    { includes: ["*"], excludes: policy.excludes },
    sourceServerName,
  );
  if (serverPolicy === null || sourcePolicy === null) return [];
  return tools.filter(
    (tool) =>
      allowsSlug(serverPolicy, `${serverName}:${tool}`) &&
      allowsSlug(sourcePolicy, `${sourceServerName}:${tool}`),
  );
}

function allowsSlug(policy: NormalizedPolicy, slug: string) {
  const lowerSlug = slug.toLowerCase();
  return (
    policy.includes.some((entry) => matchesGatewayGlob(entry, lowerSlug)) &&
    !policy.excludes.some((entry) => matchesGatewayGlob(entry, lowerSlug))
  );
}
