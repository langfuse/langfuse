import type { GatewayLogo } from "@/src/features/ai-gateway/components/GatewayLogoMark/GatewayLogoMark";
import {
  GATEWAY_MCP_ICON_COLOR_CLASSES,
  GATEWAY_MCP_WIDE_ICON_IDS,
} from "@/src/features/ai-gateway/constants/gatewayMcpServerLogos";
import type { GatewayMcpServerTemplate } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";

/** Converts an MCP server template into a typed logo descriptor with brand tint and aspect scaling. */
export function toGatewayMcpServerLogo(
  template: Pick<GatewayMcpServerTemplate, "id" | "logo">,
): GatewayLogo {
  const scale = GATEWAY_MCP_WIDE_ICON_IDS.has(template.id) ? "wide" : "default";

  if (template.logo.kind === "image") {
    return {
      kind: "image",
      src: template.logo.src,
      darkSrc: template.logo.darkSrc,
      scale,
    };
  }

  return {
    kind: "icon",
    icon: template.logo.icon,
    colorClassName: GATEWAY_MCP_ICON_COLOR_CLASSES[template.id],
    scale,
  };
}
