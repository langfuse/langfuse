"use client";

import { FastForward, Hand } from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import type { InAppAgentApprovalMode } from "@langfuse/shared/in-app-agent";

const APPROVAL_MODES = {
  ask: {
    title: "Ask before changes",
    shortTitle: "Ask first",
    description: "Halo asks before every change",
    icon: Hand,
  },
  auto: {
    title: "Auto-approve changes",
    shortTitle: "Auto",
    description:
      "Halo makes changes without asking. Deletes and label changes still ask.",
    icon: FastForward,
  },
} as const;

export function InAppAgentApprovalModeMenu({
  mode,
  onModeChange,
}: {
  mode: InAppAgentApprovalMode;
  onModeChange: (mode: InAppAgentApprovalMode) => void;
}) {
  const current = APPROVAL_MODES[mode];
  const CurrentIcon = current.icon;

  return (
    <DropdownMenu
      ariaLabel="Approval mode"
      placement="top-end"
      items={(["ask", "auto"] as const).map((option) => ({
        type: "entity" as const,
        id: `approval-mode-${option}`,
        title: APPROVAL_MODES[option].title,
        description: APPROVAL_MODES[option].description,
        icon: APPROVAL_MODES[option].icon,
        selected: option === mode,
        onClick: () => {
          onModeChange(option);
        },
      }))}
    >
      {({ getTriggerProps }) => (
        <Button
          {...getTriggerProps()}
          type="button"
          size="sm"
          variant="ghost"
          className="text-muted-foreground h-7 shrink-0 gap-1 px-2 text-xs"
          title={current.title}
          aria-label={`Approval mode: ${current.shortTitle}`}
        >
          <CurrentIcon size="sm" aria-hidden="true" />
          {current.shortTitle}
          <DropdownIndicator nudge />
        </Button>
      )}
    </DropdownMenu>
  );
}
