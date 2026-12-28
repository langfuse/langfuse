import {
  type EvalTemplateType,
  EvalTemplateTypeEnum,
  isTranscriptTargetObject,
} from "@langfuse/shared";
import { InfoIcon } from "@langfuse/icons";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Slider } from "@/src/components/ui/Slider";
import {
  SAMPLING_SLIDER_MIN,
  SAMPLING_SLIDER_STEP,
} from "@/src/features/evals/v2/constants/ruleSampling";
import { EvaluatorCostCalculationTooltipContent } from "@/src/features/evals/v2/components/EvaluatorCostCalculationTooltipContent/EvaluatorCostCalculationTooltipContent";
import type { ActivationEstimate } from "@/src/features/evals/v2/fns/requestRuleActivation";
import { formatEvaluatorCostCalculation } from "@/src/features/evals/v2/fns/formatEvaluatorCostCalculation";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";

export function EvaluatorSavedCostSummary({
  estimates,
  unavailableEstimateCount,
  matchingObservations,
  sampling,
  isEstimating,
  onSamplingChange,
  evaluatorType,
  backfill,
  targetObject,
}: {
  estimates: ActivationEstimate[];
  unavailableEstimateCount: number;
  matchingObservations: number;
  sampling: number;
  isEstimating: boolean;
  onSamplingChange: ((sampling: number) => void) | null;
  evaluatorType: EvalTemplateType;
  backfill:
    | { enabled: false }
    | {
        enabled: true;
        matchingObservations: number;
        maxItems: number;
        testRunCostUsd: number | null;
        isEstimating: boolean;
      };
  /** Transcript targets have no cost estimate yet, so only sampling is shown. */
  targetObject?: EvaluatorTargetObject;
}) {
  const showsEstimate =
    targetObject === undefined || !isTranscriptTargetObject(targetObject);
  const estimate = estimates[0];
  const sampledObservations = Math.round(matchingObservations * sampling);
  const estimatedCostUsd = (() => {
    if (matchingObservations === 0) {
      return 0;
    }
    if (estimate) {
      return estimate.matchingObservations * sampling * estimate.testRunCostUsd;
    }
    return null;
  })();
  const backfillObservationCount = backfill.enabled
    ? Math.min(backfill.matchingObservations, backfill.maxItems)
    : 0;
  const backfillTestRunCostUsd = backfill.enabled
    ? backfill.testRunCostUsd
    : null;
  const backfillEstimatedCostUsd =
    backfillTestRunCostUsd === null
      ? null
      : backfillObservationCount * sampling * backfillTestRunCostUsd;

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-bold">Sampling</h3>
          {!onSamplingChange ? (
            <InfoHint
              label="Sampling is set by the selected rule"
              content="The sampling rate is inherited from the selected rule. You can edit it directly in the rule."
            />
          ) : null}
        </div>
        <Slider
          min={SAMPLING_SLIDER_MIN}
          max={1}
          step={SAMPLING_SLIDER_STEP}
          value={[sampling]}
          showInput
          displayAsPercentage
          disabled={!onSamplingChange}
          onValueChange={(value) => onSamplingChange?.(value[0] ?? sampling)}
        />
      </section>

      {showsEstimate && evaluatorType === EvalTemplateTypeEnum.CODE ? (
        <section>
          <h3 className="text-sm font-bold">Matches</h3>
          {isEstimating ? (
            <div className="mt-2 space-y-2">
              <div className="bg-skeleton h-5 w-24 rounded-md" />
              <div className="bg-skeleton h-3 w-16 rounded-md" />
            </div>
          ) : (
            <>
              <p className="mt-1 font-mono text-base font-bold tabular-nums">
                {formatNumber(matchingObservations, {
                  notation: "compact",
                  maximumFractionDigits: 1,
                })}{" "}
                / week
              </p>
              <p className="text-muted-foreground text-xs tabular-nums">
                {formatNumber(sampledObservations, {
                  notation: "compact",
                  maximumFractionDigits: 1,
                })}{" "}
                sampled
              </p>
            </>
          )}
        </section>
      ) : null}

      {showsEstimate && evaluatorType !== EvalTemplateTypeEnum.CODE ? (
        <section className="border-t pt-4">
          {isEstimating ? (
            <div className="space-y-2">
              <div className="bg-skeleton h-6 w-24 rounded-md" />
              <div className="bg-skeleton h-3 w-20 rounded-md" />
            </div>
          ) : (
            <>
              <p className="text-muted-foreground mb-1 font-mono text-[10px] tracking-wider uppercase">
                Recurring
              </p>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-lg font-bold tabular-nums">
                  {estimatedCostUsd === null
                    ? "Unavailable"
                    : `≈ ${formatUsd(estimatedCostUsd, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                </span>
                <CustomTooltip
                  content={
                    <div className="max-w-xs">
                      <EvaluatorCostCalculationTooltipContent
                        {...formatEvaluatorCostCalculation({
                          matchingObservations,
                          sampling,
                          testRunCostUsd: estimate?.testRunCostUsd ?? null,
                          estimatedCostUsd,
                          evaluatorType,
                        })}
                      />
                    </div>
                  }
                >
                  {({ getTriggerProps }) => (
                    <IconButton
                      {...getTriggerProps()}
                      icon={InfoIcon}
                      label="How estimated LLM costs are calculated"
                      size="xs"
                      variant="ghost"
                    />
                  )}
                </CustomTooltip>
              </div>
              <p className="text-muted-foreground text-xs">
                estimated LLM costs / week
              </p>
              {unavailableEstimateCount > 0 ? (
                <p className="text-muted-foreground mt-2 text-xs">
                  No recent cost-bearing evaluator trace or successful fallback
                  test was available.
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      {evaluatorType !== EvalTemplateTypeEnum.CODE && backfill.enabled ? (
        <section className="border-t pt-4">
          {backfill.isEstimating ? (
            <div className="space-y-2">
              <div className="bg-skeleton h-6 w-24 rounded-md" />
              <div className="bg-skeleton h-3 w-20 rounded-md" />
            </div>
          ) : (
            <>
              <p className="text-muted-foreground mb-1 font-mono text-[10px] tracking-wider uppercase">
                One-time backfill
              </p>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-lg font-bold tabular-nums">
                  {backfillEstimatedCostUsd !== null
                    ? `≈ ${formatUsd(backfillEstimatedCostUsd, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : "Unavailable"}
                </span>
                <CustomTooltip
                  content={
                    <div className="max-w-xs">
                      <EvaluatorCostCalculationTooltipContent
                        {...formatEvaluatorCostCalculation({
                          matchingObservations: backfillObservationCount,
                          sampling,
                          testRunCostUsd: backfillTestRunCostUsd,
                          estimatedCostUsd: backfillEstimatedCostUsd,
                          evaluatorType,
                          period: "selection",
                        })}
                      />
                    </div>
                  }
                >
                  {({ getTriggerProps }) => (
                    <IconButton
                      {...getTriggerProps()}
                      icon={InfoIcon}
                      label="How estimated backfill costs are calculated"
                      size="xs"
                      variant="ghost"
                    />
                  )}
                </CustomTooltip>
              </div>
              <p className="text-muted-foreground text-xs">
                estimated LLM costs, once
              </p>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
