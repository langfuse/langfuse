"use client";

import { InfoIcon } from "@langfuse/icons";

import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

export function InfoHint({
  label,
  content,
}: {
  label: string;
  content: string;
}) {
  return (
    <CustomTooltip content={<div className="max-w-xs">{content}</div>}>
      {({ getTriggerProps }) => (
        <IconButton
          {...getTriggerProps()}
          icon={InfoIcon}
          label={label}
          size="xs"
          variant="ghost"
        />
      )}
    </CustomTooltip>
  );
}
