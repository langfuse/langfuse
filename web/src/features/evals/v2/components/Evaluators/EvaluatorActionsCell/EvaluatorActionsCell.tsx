import {
  Copy,
  ListTree,
  MoreVertical,
  Pencil,
  SquarePercent,
  Trash2,
} from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

export function EvaluatorActionsCell({
  canViewExecutions,
  onViewScores,
  onViewExecutions,
  onClone,
  onEdit,
  onDelete,
}: {
  canViewExecutions: boolean;
  onViewScores: () => void;
  onViewExecutions: () => void;
  onClone: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const capture = usePostHogClientCapture();

  const handlePrimaryAction = () => {
    capture("evaluators:overview_action_click", { action: "view_scores" });
    onViewScores();
  };

  return (
    <div className="flex w-full min-w-0 items-center justify-start gap-1">
      <Button
        type="button"
        variant="text"
        size="sm"
        text="View scores"
        icon={SquarePercent}
        onClick={handlePrimaryAction}
      />
      <DropdownMenu
        placement="bottom-end"
        items={[
          ...(canViewExecutions
            ? [
                {
                  type: "item" as const,
                  id: "view-executions",
                  title: "View executions",
                  icon: ListTree,
                  onClick: onViewExecutions,
                },
              ]
            : []),
          {
            type: "item",
            id: "edit",
            title: "Edit",
            icon: Pencil,
            onClick: onEdit,
          },
          {
            type: "item",
            id: "clone",
            title: "Clone",
            icon: Copy,
            onClick: onClone,
          },
          {
            type: "item",
            id: "delete",
            title: "Delete",
            icon: Trash2,
            onClick: onDelete,
          },
        ]}
      >
        {({ getTriggerProps }) => (
          <span className="shrink-0">
            <IconButton
              type="button"
              variant="ghost"
              size="sm"
              icon={MoreVertical}
              label="Evaluator actions"
              {...getTriggerProps()}
            />
          </span>
        )}
      </DropdownMenu>
    </div>
  );
}
