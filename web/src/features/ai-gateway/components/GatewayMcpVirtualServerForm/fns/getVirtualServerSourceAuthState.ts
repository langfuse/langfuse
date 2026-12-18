import type { GatewayMcpAuthType } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type VirtualServerSourceAuthState =
  | "ready"
  | "needs_user_oauth"
  | "needs_user_api_key"
  | "needs_shared_credential";

export function getVirtualServerSourceAuthState(source: {
  authType: GatewayMcpAuthType;
  hasSharedCredential: boolean;
  hasUserCredential: boolean;
}): VirtualServerSourceAuthState {
  if (source.authType === "OAUTH_USER" && !source.hasUserCredential) {
    return "needs_user_oauth";
  }
  if (source.authType === "API_KEY_USER" && !source.hasUserCredential) {
    return "needs_user_api_key";
  }
  if (
    (source.authType === "API_KEY_SHARED" ||
      source.authType === "OAUTH_CLIENT_CREDENTIALS") &&
    !source.hasSharedCredential
  ) {
    return "needs_shared_credential";
  }
  return "ready";
}
