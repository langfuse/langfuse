import { useDashboardBlocks } from "./dashboard-block-context";
import { DashboardBlocksAddControl } from "./DashboardBlocksAddControl";

export function DashboardBlocksAddMenu({
  onExistingWidget,
}: {
  onExistingWidget: () => void;
}) {
  const { capabilitiesPending } = useDashboardBlocks();
  return (
    <DashboardBlocksAddControl
      capabilitiesPending={capabilitiesPending}
      onAdd={onExistingWidget}
    />
  );
}
