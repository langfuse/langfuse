import type { GatewayFanOutTargetPill } from "@/src/features/ai-gateway/components/GatewayFanOutDiagram/GatewayFanOutDiagram";
import { GATEWAY_MCP_ICON_COLOR_CLASSES } from "@/src/features/ai-gateway/constants/gatewayMcpServerLogos";
import { GATEWAY_MCP_SERVER_TEMPLATES } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";

/** Brand pills (logo + display name) for MCP server templates, in the given order. Templates without an icon logo are skipped. */
export function buildGatewayMcpDiagramPills(
  ids: ReadonlyArray<string>,
): readonly GatewayFanOutTargetPill[] {
  const templatesById = new Map(
    GATEWAY_MCP_SERVER_TEMPLATES.map((template) => [template.id, template]),
  );

  return ids.flatMap((id) => {
    const template = templatesById.get(id);
    if (!template || template.logo.kind !== "icon") return [];
    return [
      {
        id: template.id,
        label: template.name,
        icon: template.logo.icon,
        iconClassName: GATEWAY_MCP_ICON_COLOR_CLASSES[template.id],
      },
    ];
  });
}
