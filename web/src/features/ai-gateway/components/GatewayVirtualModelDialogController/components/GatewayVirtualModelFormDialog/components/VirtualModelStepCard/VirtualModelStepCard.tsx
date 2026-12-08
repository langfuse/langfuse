import { ChevronDown, ChevronUp, Trash2, X } from "@langfuse/icons";

import { TextActionButton } from "@/src/components/TextActionButton/TextActionButton";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { providerIcons } from "@/src/features/ai-gateway/constants/providerIcons";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import { distributeVirtualModelWeights } from "@/src/features/ai-gateway/fns/distributeVirtualModelWeights";
import { formatVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/formatVirtualModelTargetValue";
import { parseVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/parseVirtualModelTargetValue";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { GatewayVirtualModelStep } from "@/src/features/ai-gateway/types/gatewayVirtualModel";

export type VirtualModelSelectableOption = {
  connectionId: string;
  connectionName: string;
  provider: GatewayProvider;
  model: string;
  apiFormats: readonly GatewayApiFormat[];
};

export type VirtualModelStepCardProps = {
  stepIndex: number;
  totalSteps: number;
  step: GatewayVirtualModelStep;
  modelOptions: readonly VirtualModelSelectableOption[];
  getRequiredApiFormatsForTarget?: (
    targetIndex: number,
  ) => readonly GatewayApiFormat[] | null;
  errorMessage?: string;
  onChange: (nextStep: GatewayVirtualModelStep) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemoveStep: () => void;
};

export function VirtualModelStepCard({
  stepIndex,
  totalSteps,
  step,
  modelOptions,
  getRequiredApiFormatsForTarget,
  errorMessage,
  onChange,
  onMoveUp,
  onMoveDown,
  onRemoveStep,
}: VirtualModelStepCardProps) {
  const isWeightedSplit = step.targets.length > 1;
  const canAddTarget =
    step.targets.length < GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS;
  const totalWeight = step.targets.reduce(
    (sum, target) => sum + (Number.isFinite(target.weight) ? target.weight : 0),
    0,
  );
  const weightSumError =
    isWeightedSplit && totalWeight !== 100
      ? `Weights add up to ${totalWeight}% — must total 100%.`
      : undefined;

  const selectOptions = modelOptions.map((option) => ({
    value: formatVirtualModelTargetValue(option.connectionId, option.model),
    label: option.model,
    secondaryLabel:
      option.connectionName.toLowerCase() ===
      providerLabels[option.provider].toLowerCase()
        ? providerLabels[option.provider]
        : `${providerLabels[option.provider]} · ${option.connectionName}`,
    icon: providerIcons[option.provider],
    apiFormats: option.apiFormats,
  }));

  const selectedKeys = new Set(
    step.targets
      .filter((target) => target.connectionId && target.model)
      .map((target) =>
        formatVirtualModelTargetValue(target.connectionId, target.model),
      ),
  );

  const handleTargetModelChange = (targetIndex: number, rawValue: string) => {
    const parsed = parseVirtualModelTargetValue(rawValue);
    if (!parsed) return;
    onChange({
      ...step,
      targets: step.targets.map((target, index) =>
        index === targetIndex
          ? {
              ...target,
              connectionId: parsed.connectionId,
              model: parsed.model,
            }
          : target,
      ),
    });
  };

  const handleWeightChange = (targetIndex: number, raw: string) => {
    const digits = raw.replace(/[^0-9]/g, "");
    const parsed =
      digits === "" ? 0 : Math.min(100, Number.parseInt(digits, 10));
    onChange({
      ...step,
      targets: step.targets.map((target, index) =>
        index === targetIndex ? { ...target, weight: parsed } : target,
      ),
    });
  };

  const handleAddTarget = () => {
    if (!canAddTarget) return;
    const nextCount = step.targets.length + 1;
    const nextWeights = distributeVirtualModelWeights(nextCount);
    const nextTargets = [
      ...step.targets,
      { connectionId: "", model: "", weight: 0 },
    ].map((target, index) => ({
      ...target,
      weight: nextWeights[index] ?? 0,
    }));
    onChange({ ...step, targets: nextTargets });
  };

  const handleRemoveTarget = (targetIndex: number) => {
    if (step.targets.length <= 1) return;
    const remaining = step.targets.filter((_, index) => index !== targetIndex);
    const nextWeights =
      remaining.length === 1
        ? [100]
        : distributeVirtualModelWeights(remaining.length);
    onChange({
      ...step,
      targets: remaining.map((target, index) => ({
        ...target,
        weight: nextWeights[index] ?? 0,
      })),
    });
  };

  return (
    <div className="border-border bg-background flex flex-col gap-3 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="bg-muted text-muted-foreground inline-flex size-5 items-center justify-center rounded-full text-xs font-bold">
            {stepIndex + 1}
          </span>
          <span className="text-foreground text-sm font-bold">
            {stepIndex === 0 ? "Primary" : "Fallback"}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <IconButton
            type="button"
            icon={ChevronUp}
            label="Move step up"
            variant="plain"
            size="sm"
            disabled={stepIndex === 0}
            onClick={onMoveUp}
          />
          <IconButton
            type="button"
            icon={ChevronDown}
            label="Move step down"
            variant="plain"
            size="sm"
            disabled={stepIndex === totalSteps - 1}
            onClick={onMoveDown}
          />
          <IconButton
            type="button"
            icon={Trash2}
            label="Remove step"
            variant="plain"
            size="sm"
            disabled={totalSteps <= 1}
            onClick={onRemoveStep}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          {isWeightedSplit ? (
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground min-w-0 flex-1 text-xs">
                Split by weight
              </span>
              <span className="text-muted-foreground w-20 text-left text-xs">
                Weight
              </span>
              <span className="w-6 shrink-0" aria-hidden />
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            {step.targets.map((target, targetIndex) => {
              const currentValue =
                target.connectionId && target.model
                  ? formatVirtualModelTargetValue(
                      target.connectionId,
                      target.model,
                    )
                  : "";
              const requiredFormats =
                getRequiredApiFormatsForTarget?.(targetIndex) ?? null;
              const requiredFormatSet =
                requiredFormats !== null ? new Set(requiredFormats) : null;
              const rowOptions = selectOptions.map(
                ({ apiFormats, ...option }) => {
                  if (
                    option.value !== currentValue &&
                    selectedKeys.has(option.value)
                  ) {
                    return {
                      ...option,
                      disabled: true as const,
                      disabledReason: "Already added to this step",
                    };
                  }
                  if (
                    option.value !== currentValue &&
                    requiredFormatSet !== null &&
                    !apiFormats.some((format) => requiredFormatSet.has(format))
                  ) {
                    return {
                      ...option,
                      disabled: true as const,
                      disabledReason:
                        "No shared API format with the other selected models",
                    };
                  }
                  return option;
                },
              );
              const hasMissingOption =
                Boolean(currentValue) &&
                !selectOptions.some((option) => option.value === currentValue);
              const effectiveOptions = hasMissingOption
                ? [
                    {
                      value: currentValue,
                      label: target.model,
                      secondaryLabel: "Unavailable connection",
                    },
                    ...rowOptions,
                  ]
                : rowOptions;

              return (
                <div key={targetIndex} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <SelectInput
                      value={currentValue}
                      options={effectiveOptions}
                      placeholder="Select a model"
                      search={{ placeholder: "Search models..." }}
                      emptyMessage="No models available."
                      noCapture
                      onValueChange={(value) =>
                        handleTargetModelChange(targetIndex, value)
                      }
                    />
                  </div>

                  {isWeightedSplit ? (
                    <>
                      <div className="flex w-20 shrink-0 items-center gap-1">
                        <Input
                          type="text"
                          inputMode="numeric"
                          aria-label={`Weight percentage for model ${targetIndex + 1}`}
                          value={
                            target.weight === 0 ? "" : String(target.weight)
                          }
                          onChange={(event) =>
                            handleWeightChange(targetIndex, event.target.value)
                          }
                          error={Boolean(weightSumError)}
                        />
                        <span className="text-muted-foreground shrink-0 text-xs">
                          %
                        </span>
                      </div>
                      <IconButton
                        type="button"
                        icon={X}
                        label="Remove model from step"
                        variant="plain"
                        size="sm"
                        onClick={() => handleRemoveTarget(targetIndex)}
                      />
                    </>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        {(weightSumError ?? errorMessage) ? (
          <p className="text-destructive text-xs">
            {weightSumError ?? errorMessage}
          </p>
        ) : null}

        {canAddTarget ? (
          <div>
            <TextActionButton
              tone="muted"
              text={
                isWeightedSplit
                  ? "Add model to split"
                  : "Split traffic with another model"
              }
              onClick={handleAddTarget}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
