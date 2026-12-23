import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";

export function getClientGatewayBaseUrl(serverGatewayBaseUrl?: string): string {
  if (serverGatewayBaseUrl) return serverGatewayBaseUrl;
  return typeof window !== "undefined"
    ? getGatewayBaseUrl(new URL(window.location.origin))
    : "https://gateway.cloud.langfuse.com/v1";
}
