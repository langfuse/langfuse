import { type EvalTemplateType, EvalTemplateTypeEnum } from "@langfuse/shared";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";

export function formatEvaluatorCostCalculation({
  matchingObservations,
  sampling,
  testRunCostUsd,
  estimatedCostUsd,
  evaluatorType,
  period = "week",
}: {
  matchingObservations: number;
  sampling: number;
  testRunCostUsd: number | null;
  estimatedCostUsd: number | null;
  evaluatorType: EvalTemplateType;
  period?: "week" | "selection";
}) {
  if (evaluatorType === EvalTemplateTypeEnum.CODE) {
    return {
      calculation: null,
      explanation:
        "Code evaluators do not call an LLM, so they do not incur model-provider / LLM costs.",
    };
  }

  const isSelection = period === "selection";
  const observations = isSelection
    ? `${formatNumber(matchingObservations, { minimumFractionDigits: 0, maximumFractionDigits: 0 })} observations`
    : `${formatNumber(matchingObservations, { minimumFractionDigits: 0, maximumFractionDigits: 0 })} matching observations`;
  const samplingRate = `${formatNumber(sampling * 100, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}% sampling`;
  const periodLabel = isSelection ? "for this run" : "/ week";
  const scope = isSelection
    ? "Expected cost on your linked API key (not Langfuse)."
    : "Expected cost on your linked API key (not Langfuse). Matching observations are based on the last 7 days.";

  if (matchingObservations === 0) {
    return {
      calculation: `${observations} × ${samplingRate} ≈ ${formatUsd(0, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${periodLabel}`,
      explanation: scope,
    };
  }
  if (testRunCostUsd === null || estimatedCostUsd === null) {
    const window = isSelection ? "" : " from the last 7 days";
    return {
      calculation: null,
      explanation: `No cost-bearing evaluator trace was available${window}, and the fallback test call did not return a usable model cost. Expected cost would be charged to your linked API key, not Langfuse.`,
    };
  }

  return {
    calculation: `${observations} × ${samplingRate} × ${formatUsd(testRunCostUsd, { minimumFractionDigits: 2, maximumFractionDigits: 6 })} per evaluation ≈ ${formatUsd(estimatedCostUsd, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${periodLabel}`,
    explanation: `${scope} Per-evaluation cost uses the latest cost-bearing evaluator trace from that period, or a fallback test call.`,
  };
}
