import { useState } from "react";
import { ControlledDropdownMenu } from "@/src/components/design-system/ControlledDropdownMenu/ControlledDropdownMenu";
import { Button } from "@/src/components/ui/button";
import { Settings2 } from "@langfuse/icons";
import {
  type ExperimentDiffMode,
  type ExperimentResultsLayout,
} from "@/src/features/experiments/hooks/useExperimentResultsState";

type ExperimentDisplaySettingsProps = {
  layout: ExperimentResultsLayout;
  onLayoutChange: (layout: ExperimentResultsLayout) => void;
  diffMode: ExperimentDiffMode;
  onDiffModeChange: (diffMode: ExperimentDiffMode) => void;
  itemVisibility: "baseline-only" | "all";
  onItemVisibilityChange: (visibility: "baseline-only" | "all") => void;
  hasComparisons: boolean;
  hasBaseline: boolean;
};

const layoutOptions = [
  ["list", "List view: one column per metric"],
  ["grid", "Grid view: one column per experiment"],
  ["matrix", "Score matrix: scores as rows, runs as columns"],
] as const;

const diffOptions = [
  ["comparison", "Comparison → Baseline"],
  ["expected", "Expected → Output"],
  ["off", "Off — values only"],
] as const;

const visibilityOptions = [
  ["baseline-only", "Show only items in baseline"],
  ["all", "Show all items"],
] as const;

/**
 * The shape of the comparison, as one menu: which layout, what each cell's
 * second line is measured against, and whether items missing from the baseline
 * are listed.
 *
 * Comparison settings travel with a shared URL.
 */
export function ExperimentDisplaySettings({
  layout,
  onLayoutChange,
  diffMode,
  onDiffModeChange,
  itemVisibility,
  onItemVisibilityChange,
  hasComparisons,
  hasBaseline,
}: ExperimentDisplaySettingsProps) {
  const [open, setOpen] = useState(false);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);

  return (
    <ControlledDropdownMenu
      ariaLabel="Display settings"
      placement="bottom-end"
      open={open}
      onOpenChange={setOpen}
      activeItemId={activeItemId}
      onActiveItemChange={setActiveItemId}
      items={[
        {
          type: "submenu",
          id: "layout",
          title: "Layout",
          items: layoutOptions.map(([id, title]) => ({
            type: "radio",
            id,
            title,
            checked: id === layout,
            onSelect: () => {
              onLayoutChange(id);
              setOpen(false);
            },
          })),
        },
        {
          type: "submenu",
          id: "diff",
          title: "Diff",
          items: diffOptions.map(([id, title]) => ({
            type: "radio",
            id,
            title,
            checked: id === diffMode,
            onSelect: () => {
              onDiffModeChange(id);
              setOpen(false);
            },
          })),
        },
        {
          type: "submenu",
          id: "item-visibility",
          title: "Item Visibility",
          disabled:
            hasComparisons && hasBaseline
              ? undefined
              : { reason: "Requires a baseline and at least one comparison." },
          items: visibilityOptions.map(([id, title]) => ({
            type: "radio",
            id,
            title,
            checked: id === itemVisibility,
            onSelect: () => {
              onItemVisibilityChange(id);
              setOpen(false);
            },
          })),
        },
      ]}
    >
      {({ getTriggerProps }) => (
        <Button
          {...getTriggerProps()}
          variant="outline"
          className="h-8 px-2.5 text-xs"
        >
          <Settings2 size="base" color="default" />
          <span className="ml-2">Display</span>
        </Button>
      )}
    </ControlledDropdownMenu>
  );
}
