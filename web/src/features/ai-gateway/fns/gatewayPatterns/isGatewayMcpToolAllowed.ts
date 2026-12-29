import { splitGatewayMcpPolicyEntry } from "@/src/features/ai-gateway/fns/gatewayPatterns/splitGatewayMcpPolicyEntry";
import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";

/**
 * Previews the gateway's decision for one tool and a pre-normalized policy. For a
 * virtual server, pass the tool's own name (no `<source>__` prefix) and its source
 * server, whose excludes apply too.
 */
export function isGatewayMcpToolAllowed(params: {
  policy: { includes: readonly string[]; excludes: readonly string[] };
  serverName: string;
  sourceServerName: string;
  toolName: string;
}): boolean {
  const { policy, serverName, sourceServerName, toolName } = params;
  const matches = (entry: string, server: string) => {
    const { serverGlob, toolGlob } = splitGatewayMcpPolicyEntry(entry);
    return (
      matchesGatewayGlob(serverGlob, server.toLowerCase()) &&
      matchesGatewayGlob(toolGlob, toolName.toLowerCase())
    );
  };
  return (
    policy.includes.some((entry) => matches(entry, serverName)) &&
    !policy.excludes.some(
      (entry) => matches(entry, serverName) || matches(entry, sourceServerName),
    )
  );
}
