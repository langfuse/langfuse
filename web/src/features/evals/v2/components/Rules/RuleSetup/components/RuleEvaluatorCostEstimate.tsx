/* eslint-disable no-nested-ternary -- Legacy UI usage retained during migration to design-system components. */
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { EvaluatorCostCalculationTooltipContent } from "@/src/features/evals/v2/components/EvaluatorCostCalculationTooltipContent/EvaluatorCostCalculationTooltipContent";
import { formatEvaluatorCostCalculation } from "@/src/features/evals/v2/fns/formatEvaluatorCostCalculation";
import type { RuleCostEstimate } from "@/src/features/evals/v2/hooks/useRuleCostEstimate";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";

export function RuleEvaluatorCostEstimate({
  estimate,
}: {
  estimate: RuleCostEstimate;
}) {
  return (
    <CustomTooltip
      content={
        <EvaluatorCostCalculationTooltipContent
          {...formatEvaluatorCostCalculation(estimate)}
        />
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="cursor-help font-mono text-sm tabular-nums underline decoration-dotted underline-offset-4"
        >
          {estimate.estimatedCostUsd === null
            ? "Unavailable"
            : estimate.period === "selection"
              ? `≈ ${formatUsd(estimate.estimatedCostUsd, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : `≈ ${formatUsd(estimate.estimatedCostUsd, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / week`}
        </span>
      )}
    </CustomTooltip>
  );
}
