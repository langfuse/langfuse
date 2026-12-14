import { useId } from "react";

import { ExpandToggle } from "@/src/components/design-system/ExpandToggle/ExpandToggle";
import { type PlanLine } from "@/src/ee/features/billing/constants/pricingPlans";

import { PlanLinesList } from "./PlanLinesList";

type PlanInheritedLinesProps = {
  /** The lines of the plans in between the current and the picked plan. */
  lines: ReadonlyArray<PlanLine>;
  isLoss: boolean;
  label: string;
  isShown: boolean;
  onShownChange: (isShown: boolean) => void;
};

/** The lines a change also gains or loses through the plans in between, folded away until asked for. */
export function PlanInheritedLines({
  lines,
  isLoss,
  label,
  isShown,
  onShownChange,
}: PlanInheritedLinesProps) {
  const listId = useId();

  return (
    <div className="flex flex-col items-start gap-2">
      <ExpandToggle
        variant="icon"
        size="sm"
        expanded={isShown}
        onExpandedChange={onShownChange}
        label={label}
        expandedLabel={label}
        controls={listId}
      />
      {isShown ? (
        <div id={listId} className="w-full">
          <PlanLinesList lines={lines} isLoss={isLoss} />
        </div>
      ) : null}
    </div>
  );
}
