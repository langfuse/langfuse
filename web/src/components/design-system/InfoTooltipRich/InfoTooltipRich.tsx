"use client";

import { InfoIcon } from "@langfuse/icons";
import type { ReactNode } from "react";

import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";

export function InfoTooltipRich({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <CustomTooltip content={<div className="max-w-xs">{children}</div>}>
      {({ getTriggerProps }) => (
        <InfoIcon
          size="base"
          color="muted"
          __rawClassName="cursor-help"
          aria-label={label}
          {...getTriggerProps()}
        />
      )}
    </CustomTooltip>
  );
}
