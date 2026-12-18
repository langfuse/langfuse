import type { GatewayMcpVirtualServerSourceRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export function hasUnauthenticatedVirtualSources(
  sources: readonly GatewayMcpVirtualServerSourceRow[],
): boolean {
  return sources.some(
    (source) =>
      (source.authType === "API_KEY_USER" ||
        source.authType === "OAUTH_USER") &&
      !source.hasUserCredential,
  );
}
