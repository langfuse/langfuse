"use client";

import { InfoIcon } from "@langfuse/icons";

import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip.pure";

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
        <span
          {...getTriggerProps()}
          tabIndex={0}
          aria-label={label}
          className="ring-offset-background focus-visible:ring-ring inline-flex shrink-0 cursor-help rounded-md align-middle focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
        >
          <InfoIcon size="base" color="muted" aria-hidden />
        </span>
      )}
    </CustomTooltip>
  );
}
