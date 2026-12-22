import { matchesGatewayGlob } from "@/src/features/ai-gateway/fns/matchesGatewayGlob";

type NormalizedPolicy = {
  includes: readonly string[];
  excludes: readonly string[];
};

/**
 * Narrows a pre-normalized (lowercased, split) MCP access policy to one server.
 * An entry is split at its first `:`: the left part checks the server name, the
 * right part the tool name. Without `:` it checks the tool name on any server.
 *
 * Returned entries spell out the server name (`*:delete_*` -> `github:delete_*`),
 * so the gateway's glob over `server:tool` cannot match across the `:`.
 * Returns `null` when the policy allows no tool of the server.
 */
export function filterGatewayPolicyForServer(
  policy: NormalizedPolicy,
  serverName: string,
): { includes: string[]; excludes: string[] } | null {
  const lowerServerName = serverName.toLowerCase();
  const includes = toServerEntries(policy.includes, lowerServerName);
  const excludes = toServerEntries(policy.excludes, lowerServerName);
  const excludesEveryTool = excludes.some((entry) =>
    /^\*+$/.test(entry.slice(lowerServerName.length + 1)),
  );
  return includes.length === 0 || excludesEveryTool
    ? null
    : { includes, excludes };
}

function toServerEntries(entries: readonly string[], lowerServerName: string) {
  return entries.flatMap((entry) => {
    const separator = entry.indexOf(":");
    const serverPart = separator === -1 ? "*" : entry.slice(0, separator);
    const toolPart = entry.slice(separator + 1);
    return toolPart.length > 0 &&
      matchesGatewayGlob(serverPart, lowerServerName)
      ? [`${lowerServerName}:${toolPart}`]
      : [];
  });
}
