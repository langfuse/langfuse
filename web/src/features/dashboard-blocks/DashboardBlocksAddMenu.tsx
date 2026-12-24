import { type ComponentProps } from "react";
import { useDashboardBlocks } from "./dashboard-block-context";
import { DashboardBlocksAddControl } from "./DashboardBlocksAddControl";

export function DashboardBlocksAddMenu({
  text,
  onExistingWidget,
}: Pick<ComponentProps<typeof DashboardBlocksAddControl>, "text"> & {
  onExistingWidget: () => void;
}) {
  const { capabilitiesPending } = useDashboardBlocks();
  return (
    <DashboardBlocksAddControl
      text={text}
      capabilitiesPending={capabilitiesPending}
      onAdd={onExistingWidget}
    />
  );
}
