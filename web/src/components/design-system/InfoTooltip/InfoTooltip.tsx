"use client";

import { InfoIcon } from "@langfuse/icons";
import type { ReactNode } from "react";

import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";

export function InfoTooltip({
  label,
  content,
}: {
  label: string;
  content: ReactNode;
}) {
  return (
    <CustomTooltip content={<div className="max-w-xs">{content}</div>}>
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
