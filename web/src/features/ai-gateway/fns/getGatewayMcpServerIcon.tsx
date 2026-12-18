import { forwardRef } from "react";
import { Plug, type IconComponent, type IconProps } from "@langfuse/icons";

import { GatewayLogoMark } from "@/src/features/ai-gateway/components/GatewayLogoMark/GatewayLogoMark";
import { GATEWAY_MCP_SERVER_TEMPLATES } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import { toGatewayMcpServerLogo } from "@/src/features/ai-gateway/fns/toGatewayMcpServerLogo";
import { cn } from "@/src/utils/tailwind";

function createTemplateDropdownIcon(
  template: (typeof GATEWAY_MCP_SERVER_TEMPLATES)[number],
): IconComponent {
  const logo = toGatewayMcpServerLogo(template);

  const TemplateIcon = forwardRef<SVGSVGElement, Omit<IconProps, "ref">>(
    function TemplateDropdownIcon(props, _ref) {
      return (
        <span
          aria-hidden
          className={cn(
            "inline-flex size-4 shrink-0 items-center justify-center",
            props.__rawClassName,
          )}
        >
          <GatewayLogoMark logo={logo} size="dropdown" />
        </span>
      );
    },
  );

  return TemplateIcon;
}

const TEMPLATE_ICONS = GATEWAY_MCP_SERVER_TEMPLATES.map((template) => ({
  id: template.id.toLowerCase(),
  defaultName: template.defaultName.toLowerCase(),
  icon: createTemplateDropdownIcon(template),
}));

/**
 * Resolves a brand logo icon for a configured MCP server name by matching known
 * MCP templates, falling back to `Plug` for custom servers.
 */
export function getGatewayMcpServerIcon(serverName: string): IconComponent {
  const normalized = serverName.trim().toLowerCase();
  const exact = TEMPLATE_ICONS.find(
    (entry) => entry.defaultName === normalized || entry.id === normalized,
  );
  if (exact) return exact.icon;

  const prefixed = TEMPLATE_ICONS.find(
    (entry) =>
      normalized.startsWith(`${entry.defaultName}-`) ||
      normalized.startsWith(`${entry.defaultName}_`),
  );
  return prefixed?.icon ?? Plug;
}
