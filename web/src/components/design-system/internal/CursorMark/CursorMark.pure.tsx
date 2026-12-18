import { forwardRef } from "react";
import type { IconComponent, IconProps } from "@langfuse/icons";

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

export const CursorMark: IconComponent = forwardRef<SVGSVGElement, IconProps>(
  function CursorMark(props, ref) {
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
        <path
          d="M11.925 24l10.425-6-10.425-6L1.5 18l10.425 6z"
          fillOpacity="0.45"
        />
        <path d="M22.35 18V6L11.925 0v12l10.425 6z" fillOpacity="0.65" />
        <path d="M11.925 0L1.5 6v12l10.425-6V0z" fillOpacity="0.85" />
        <path d="M22.35 6L11.925 24V12L22.35 6z" fillOpacity="0.95" />
        <path d="M22.35 6l-10.425 6L1.5 6h20.85z" />
      </svg>
    );
  },
);
CursorMark.displayName = "CursorMark";
