import type { GatewayMcpAuthType } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export function getVirtualServerSourceAuthState(source: {
  authType: GatewayMcpAuthType;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
}) {
  if (source.authType === "OAUTH_USER" && !source.hasUserCredential) {
    return "needs_user_oauth" as const;
  }
  if (source.authType === "API_KEY_USER" && !source.hasUserCredential) {
    return "needs_user_api_key" as const;
  }
  if (
    (source.authType === "API_KEY_SHARED" ||
      source.authType === "OAUTH_CLIENT_CREDENTIALS") &&
    !source.hasSharedCredential
  ) {
    return "needs_shared_credential" as const;
  }
  return "ready" as const;
}

export type VirtualServerSourceAuthState = ReturnType<
  typeof getVirtualServerSourceAuthState
>;
