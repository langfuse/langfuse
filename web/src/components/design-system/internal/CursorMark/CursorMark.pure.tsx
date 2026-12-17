import { forwardRef } from "react";
import type { IconComponent, IconProps } from "@langfuse/icons";
import { AgentMarkSvg } from "../AgentMarkSvg/AgentMarkSvg.pure";

export const CursorMark: IconComponent = forwardRef<SVGSVGElement, IconProps>(
  function CursorMark(props, ref) {
    return (
      <AgentMarkSvg ref={ref} {...props}>
        <path
          d="M11.925 24l10.425-6-10.425-6L1.5 18l10.425 6z"
          fillOpacity="0.45"
        />
        <path d="M22.35 18V6L11.925 0v12l10.425 6z" fillOpacity="0.65" />
        <path d="M11.925 0L1.5 6v12l10.425-6V0z" fillOpacity="0.85" />
        <path d="M22.35 6L11.925 24V12L22.35 6z" fillOpacity="0.95" />
        <path d="M22.35 6l-10.425 6L1.5 6h20.85z" />
      </AgentMarkSvg>
    );
  },
);
CursorMark.displayName = "CursorMark";
