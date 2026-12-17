import { forwardRef, type ReactNode } from "react";
import type { IconProps } from "@langfuse/icons";

const MARK_PIXELS = { sm: 12, base: 14, lg: 20, xl: 28 } as const;
const MARK_COLORS = {
  inherit: undefined,
  default: "hsl(var(--icon-foreground))",
  foreground: "hsl(var(--foreground))",
  muted: "hsl(var(--muted-foreground))",
  secondary: "hsl(var(--foreground-secondary))",
  tertiary: "hsl(var(--foreground-tertiary))",
  destructive: "hsl(var(--destructive))",
} as const;

type AgentMarkSvgProps = IconProps & {
  children: ReactNode;
};

export const AgentMarkSvg = forwardRef<SVGSVGElement, AgentMarkSvgProps>(
  function AgentMarkSvg(props, ref) {
    const size = props.size ?? "base";
    const color = props.color ?? "inherit";
    const pixels = MARK_PIXELS[size];

    return (
      <svg
        ref={ref}
        viewBox="0 0 24 24"
        width={pixels}
        height={pixels}
        fill="currentColor"
        aria-hidden={props["aria-hidden"]}
        aria-label={props["aria-label"]}
        role={props.role}
        className={props.__rawClassName}
        style={{
          flexShrink: 0,
          color: MARK_COLORS[color],
          ...props.__rawStyle,
        }}
      >
        {props.children}
      </svg>
    );
  },
);
AgentMarkSvg.displayName = "AgentMarkSvg";
