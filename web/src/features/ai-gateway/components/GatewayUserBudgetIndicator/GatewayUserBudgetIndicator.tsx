import { useState } from "react";
import { Gauge } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";
import {
  GatewayUserBudgetDetails,
  type GatewayUserBudgetDetailsProps,
} from "@/src/features/ai-gateway/components/GatewayUserBudgetIndicator/components/GatewayUserBudgetDetails/GatewayUserBudgetDetails";
import { usdFormatter } from "@/src/utils/numbers";

/** Remaining-budget pill in the Overview header; opens the budget breakdown popover on click. */
export function GatewayUserBudgetIndicator({
  interval,
  limitUsd,
  spentUsd,
  organizationName,
}: GatewayUserBudgetIndicatorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const remainingUsd = Math.max(0, limitUsd - spentUsd);
  const pillText = `${usdFormatter(remainingUsd, 2, 2)} left`;

  return (
    <ControlledHoverCard
      open={isOpen}
      onOpenChange={setIsOpen}
      interaction="click"
      placement="bottom-end"
      sideOffset={8}
      aria-label="User budget"
      content={
        <GatewayUserBudgetDetails
          interval={interval}
          limitUsd={limitUsd}
          spentUsd={spentUsd}
          organizationName={organizationName}
        />
      }
    >
      {({ getTriggerProps }) => (
        <span className="inline-flex font-mono" {...getTriggerProps()}>
          <Button
            variant="outline"
            icon={Gauge}
            text={pillText}
            aria-expanded={isOpen}
            aria-haspopup="dialog"
          />
        </span>
      )}
    </ControlledHoverCard>
  );
}

export type GatewayUserBudgetIndicatorProps = GatewayUserBudgetDetailsProps;
