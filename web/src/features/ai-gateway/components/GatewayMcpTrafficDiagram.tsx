import {
  GatewayFanOutDiagram,
  type GatewayFanOutTargets,
} from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/GatewayFanOutDiagram";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";
import { GATEWAY_TRAFFIC_SOURCES } from "@/src/features/ai-gateway/constants/gatewayTrafficSources";
import { buildGatewayMcpDiagramPills } from "@/src/features/ai-gateway/fns/buildGatewayMcpDiagramPills";

const MCP_DIAGRAM_SERVER_IDS = [
  "github",
  "linear",
  "notion",
  "sentry",
] as const;

const MCP_DIAGRAM_TARGETS: GatewayFanOutTargets = {
  pills: buildGatewayMcpDiagramPills(MCP_DIAGRAM_SERVER_IDS),
  footerLabel: "and any remote MCP server",
};

export function GatewayMcpTrafficDiagram() {
  return (
    <GatewayPlaceholder.Diagram>
      <GatewayFanOutDiagram
        sources={GATEWAY_TRAFFIC_SOURCES}
        targets={MCP_DIAGRAM_TARGETS}
      />
    </GatewayPlaceholder.Diagram>
  );
}
