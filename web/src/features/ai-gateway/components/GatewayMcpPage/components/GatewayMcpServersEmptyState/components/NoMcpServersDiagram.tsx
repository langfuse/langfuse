import {
  GatewayFanOutDiagram,
  type GatewayFanOutTargetPill,
  type GatewayFanOutTargets,
} from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/GatewayFanOutDiagram";
import { GatewayPlaceholder } from "@/src/features/ai-gateway/components/GatewayPlaceholder/GatewayPlaceholder";
import { GATEWAY_MCP_ICON_COLOR_CLASSES } from "@/src/features/ai-gateway/constants/gatewayMcpServerLogos";
import { GATEWAY_MCP_SERVER_TEMPLATES } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";

const MCP_TRAFFIC_SOURCES = [
  "Claude Code",
  "Cursor",
  "Codex",
  "Your agents",
] as const;

const MCP_DIAGRAM_SERVER_IDS = [
  "github",
  "linear",
  "notion",
  "sentry",
] as const;

const MCP_DIAGRAM_TARGETS: GatewayFanOutTargets = {
  pills: buildMcpDiagramPills(),
  footerLabel: "and any remote MCP server",
};

export function NoMcpServersDiagram() {
  return (
    <GatewayPlaceholder.Diagram>
      <GatewayFanOutDiagram
        sources={MCP_TRAFFIC_SOURCES}
        targets={MCP_DIAGRAM_TARGETS}
      />
    </GatewayPlaceholder.Diagram>
  );
}

function buildMcpDiagramPills(): readonly GatewayFanOutTargetPill[] {
  const templatesById = new Map(
    GATEWAY_MCP_SERVER_TEMPLATES.map((template) => [template.id, template]),
  );

  return MCP_DIAGRAM_SERVER_IDS.flatMap((id) => {
    const template = templatesById.get(id);
    if (!template || template.logo.kind !== "icon") return [];
    return [
      {
        id: template.id,
        label: template.defaultName,
        icon: template.logo.icon,
        iconClassName: GATEWAY_MCP_ICON_COLOR_CLASSES[template.id],
      },
    ];
  });
}
