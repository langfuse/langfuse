"use client";

import { FastForward, Hand } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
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

/**
 * A run reads the mode when it starts, so while Halo is working the other mode
 * cannot be picked; switching works again once the run finishes or stops to
 * ask for approval.
 */
export function InAppAgentApprovalModeMenu({
  mode,
  isRunWorking = false,
  onModeChange,
}: {
  mode: InAppAgentApprovalMode;
  isRunWorking?: boolean;
  onModeChange: (mode: InAppAgentApprovalMode) => void;
}) {
  const current = APPROVAL_MODES[mode];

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
        disabled:
          isRunWorking && option !== mode
            ? { reason: "You can switch once Halo finishes this step" }
            : undefined,
        onClick: () => {
          onModeChange(option);
        },
      }))}
    >
      {({ getTriggerProps }) => (
        <Button
          {...getTriggerProps()}
          text={current.shortTitle}
          icon={current.icon}
          variant="ghost"
          size="sm"
        />
      )}
    </DropdownMenu>
  );
}
