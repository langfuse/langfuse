import { Trash2, Users } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { OverviewSelectionBar } from "@/src/components/table/OverviewSelectionBar/OverviewSelectionBar";

export type GatewayTargetsSelectionBarProps = {
  selectedCount: number;
  isBusy: boolean;
  onClear: () => void;
  onSetAppliesTo: () => void;
  onDelete: () => void;
};

/** Bulk action bar shared by gateway tables that support "Set applies to" and delete. */
export function GatewayTargetsSelectionBar({
  selectedCount,
  isBusy,
  onClear,
  onSetAppliesTo,
  onDelete,
}: GatewayTargetsSelectionBarProps) {
  return (
    <OverviewSelectionBar selectedCount={selectedCount} onClear={onClear}>
      <Button
        variant="outline"
        size="sm"
        icon={Users}
        text="Set applies to"
        disabled={isBusy}
        onClick={onSetAppliesTo}
      />
      <Button
        variant="outline"
        size="sm"
        icon={Trash2}
        text="Delete"
        disabled={isBusy}
        onClick={onDelete}
      />
    </OverviewSelectionBar>
  );
}
