import { forwardRef } from "react";
import { Plug, type IconComponent, type IconProps } from "@langfuse/icons";

import { GatewayLogoMark } from "@/src/features/ai-gateway/components/GatewayLogoMark/GatewayLogoMark";
import { GATEWAY_MCP_SERVER_TEMPLATES } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import { toGatewayMcpServerLogo } from "@/src/features/ai-gateway/fns/toGatewayMcpServerLogo";
import { cn } from "@/src/utils/tailwind";

const ICON_BY_SERVER_NAME = new Map<string, IconComponent>(
  GATEWAY_MCP_SERVER_TEMPLATES.flatMap((template) => {
    const logo = toGatewayMcpServerLogo(template);
    const Icon: IconComponent = forwardRef<
      SVGSVGElement,
      Omit<IconProps, "ref">
    >(function TemplateDropdownIcon(props, _ref) {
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
    });
    return [
      [template.defaultName.toLowerCase(), Icon],
      [template.id.toLowerCase(), Icon],
    ];
  }),
);

export function getGatewayMcpServerIcon(serverName: string): IconComponent {
  const key = serverName.trim().toLowerCase();
  const prefix = key.split(/[-_]/, 1)[0] ?? "";
  return (
    ICON_BY_SERVER_NAME.get(key) ?? ICON_BY_SERVER_NAME.get(prefix) ?? Plug
  );
}
