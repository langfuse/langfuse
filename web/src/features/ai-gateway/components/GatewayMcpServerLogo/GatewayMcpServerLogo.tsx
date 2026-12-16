import {
  GATEWAY_MCP_ICON_COLOR_CLASSES,
  GATEWAY_MCP_WIDE_ICON_IDS,
} from "@/src/features/ai-gateway/constants/gatewayMcpServerLogos";
import type { GatewayMcpServerTemplate } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import { cn } from "@/src/utils/tailwind";

const IMAGE_SIZE_CLASSES = {
  default: "size-5",
  wide: "h-5 w-7",
} as const;

export type GatewayMcpServerLogoProps = {
  template: Pick<GatewayMcpServerTemplate, "id" | "logo">;
};

/** Renders an MCP server template's brand icon or light/dark SVG mark inside a tile. */
export function GatewayMcpServerLogo({ template }: GatewayMcpServerLogoProps) {
  const { id, logo } = template;

  if (logo.kind === "image") {
    const sizeClass = GATEWAY_MCP_WIDE_ICON_IDS.has(id)
      ? IMAGE_SIZE_CLASSES.wide
      : IMAGE_SIZE_CLASSES.default;

    return (
      <>
        <img
          src={logo.src}
          alt=""
          aria-hidden
          className={cn(
            "shrink-0 object-contain",
            sizeClass,
            logo.darkSrc && "dark:hidden",
          )}
        />
        {logo.darkSrc ? (
          <img
            src={logo.darkSrc}
            alt=""
            aria-hidden
            className={cn(
              "hidden shrink-0 object-contain dark:block",
              sizeClass,
            )}
          />
        ) : null}
      </>
    );
  }

  const Icon = logo.icon;
  return (
    <span className={GATEWAY_MCP_ICON_COLOR_CLASSES[id]}>
      <Icon size="lg" aria-hidden />
    </span>
  );
}
