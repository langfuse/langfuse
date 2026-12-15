import { useState } from "react";

import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import {
  type CloudPlan,
  cloudPlans,
  pricingPlans,
} from "@/src/ee/features/billing/constants/pricingPlans";
import { planIncludedLines } from "@/src/ee/features/billing/fns/planIncludedLines";
import {
  type PlanLimitChange,
  planLimitChanges,
} from "@/src/ee/features/billing/fns/planLimitChanges";
import { planLineChanges } from "@/src/ee/features/billing/fns/planLineChanges";

import { PlanCustomerLogos } from "./PlanCustomerLogos";
import { PlanInheritedLines } from "./PlanInheritedLines";
import { PlanLimitsGrid } from "./PlanLimitsGrid";
import { PlanLinesList } from "./PlanLinesList";

type PlanPickerChangeProps = {
  currentPlan: CloudPlan;
  pickedPlan: CloudPlan;
  /** One sentence when the pick would undo or replace something already scheduled. */
  pendingNote: string | null;
  /** A trial is compared from Hobby, so Hobby's limits apply only once it ends. */
  isTrial: boolean;
};

const limitsHeading = (
  isCurrent: boolean,
  isTrial: boolean,
  isUpgrade: boolean,
  limits: ReadonlyArray<PlanLimitChange>,
): string => {
  if (isCurrent) return isTrial ? "After your trial" : "Your limits";
  if (limits.every((limit) => limit.direction === "same"))
    return "Limits stay the same";
  return isUpgrade ? "Higher limits" : "Lower limits";
};

const featuresHeading = (
  isUpgrade: boolean,
  currentPlanName: string,
  ownFrom: string,
): string =>
  isUpgrade
    ? `Everything in ${currentPlanName}, plus`
    : `You lose these ${ownFrom} features`;

/** What picking a plan changes: its limits against the current plan's, and the features gained or lost. */
export function PlanPickerChange({
  currentPlan,
  pickedPlan,
  pendingNote,
  isTrial,
}: PlanPickerChangeProps) {
  const picked = pricingPlans[pickedPlan];
  const isCurrent = pickedPlan === currentPlan;
  const isUpgrade =
    cloudPlans.indexOf(pickedPlan) > cloudPlans.indexOf(currentPlan);
  const limits = planLimitChanges(currentPlan, pickedPlan);
  const lines = planLineChanges(currentPlan, pickedPlan);
  // Generic on purpose: the lines say what they are, the plan names only add length.
  const inheritedLabel = isUpgrade
    ? `Also included, from previous plans (${lines.inherited.length})`
    : `You also lose, from the plans in between (${lines.inherited.length})`;
  // Open for one picked plan only: picking another plan closes it again.
  const [inheritedShownFor, setInheritedShownFor] = useState<CloudPlan | null>(
    null,
  );
  const isInheritedShown = inheritedShownFor === pickedPlan;

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h3 className="text-lg leading-tight font-bold">{picked.name}</h3>
            <span className="inline-flex text-xs">
              <InlineButton
                text="Learn more"
                href="https://langfuse.com/pricing"
              />
            </span>
          </div>
          <p className="text-muted-foreground">{picked.description}</p>
          <div className="pt-2">
            <PlanCustomerLogos plan={pickedPlan} />
          </div>
        </div>

        {pendingNote ? <p className="border-l-2 pl-3">{pendingNote}</p> : null}

        <section className="flex flex-col gap-2">
          <h4 className="text-muted-foreground text-xs font-bold">
            {limitsHeading(isCurrent, isTrial, isUpgrade, limits)}
          </h4>
          <PlanLimitsGrid
            limits={limits}
            hasUsageFootnote={picked.monthlyPrice > 0}
          />
        </section>
      </div>

      {isCurrent ? (
        <section className="mt-auto flex flex-col gap-2 border-t p-5">
          <h4 className="text-muted-foreground text-xs font-bold">
            Also included
          </h4>
          <PlanLinesList lines={planIncludedLines(pickedPlan)} isLoss={false} />
        </section>
      ) : (
        <section className="mt-auto flex flex-col gap-2 border-t p-5">
          <h4 className="text-muted-foreground text-xs font-bold">
            {featuresHeading(
              isUpgrade,
              pricingPlans[currentPlan].name,
              lines.ownFrom,
            )}
          </h4>
          <PlanLinesList lines={lines.own} isLoss={!isUpgrade} />
          {lines.inherited.length > 0 && (
            <PlanInheritedLines
              lines={lines.inherited}
              isLoss={!isUpgrade}
              label={inheritedLabel}
              isShown={isInheritedShown}
              onShownChange={(isShown) =>
                setInheritedShownFor(isShown ? pickedPlan : null)
              }
            />
          )}
        </section>
      )}
    </div>
  );
}
