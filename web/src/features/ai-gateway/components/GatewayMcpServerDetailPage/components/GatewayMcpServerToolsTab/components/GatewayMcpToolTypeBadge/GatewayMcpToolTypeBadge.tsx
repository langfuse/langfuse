import { Badge } from "@/src/components/design-system/Badge/Badge";
import type { GatewayMcpToolType } from "@/src/features/ai-gateway/types/gatewayMcpTool";

export type GatewayMcpToolTypeBadgeProps = {
  type: Exclude<GatewayMcpToolType, "unspecified">;
};

export function GatewayMcpToolTypeBadge({
  type,
}: GatewayMcpToolTypeBadgeProps) {
  switch (type) {
    case "read_only":
      return <Badge color="filled" size="md" text="Read-only" />;
    case "write":
      return <Badge color="warning" size="md" text="Write" />;
    case "destructive":
      return <Badge color="error" size="md" text="Destructive" />;
  }
}
