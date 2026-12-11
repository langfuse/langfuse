import type { GatewayMcpServerStatus } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export function getGatewayMcpStatusBadgeColor(
  status: GatewayMcpServerStatus,
): "success" | "filled" | "error" {
  switch (status) {
    case "ENABLED":
      return "success";
    case "DISABLED":
      return "filled";
    case "ERROR":
      return "error";
  }
}
