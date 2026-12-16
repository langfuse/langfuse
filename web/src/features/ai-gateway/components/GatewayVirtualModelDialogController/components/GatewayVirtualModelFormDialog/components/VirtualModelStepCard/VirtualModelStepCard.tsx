import { type ChangeEvent } from "react";
import { clsx } from "clsx";
import {
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Trash2,
  X,
} from "@langfuse/icons";

import { TextActionButton } from "@/src/components/TextActionButton/TextActionButton";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Card } from "@/src/components/design-system/Card/Card";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { GATEWAY_VIRTUAL_MODEL_MAX_STEP_TARGETS } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { providerIcons } from "@/src/features/ai-gateway/constants/providerIcons";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import { distributeVirtualModelWeights } from "@/src/features/ai-gateway/fns/virtualModels/distributeVirtualModelWeights";
import { formatVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelTargetValue";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import type { GatewayProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { GatewayVirtualModelStepStrategy } from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import {
  countVirtualModelConfigOverrides,
  VirtualModelConfigEditor,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/components/VirtualModelConfigEditor/VirtualModelConfigEditor";
import {
  emptyVirtualModelConfigDraft,
  type VirtualModelConfigDraft,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";
import type { ParsedVirtualModelConfigDraft } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/parseVirtualModelConfigDraft";

export type VirtualModelSelectableOption = {
  connectionId: string;
  connectionName: string;
  provider: GatewayProvider;
  model: string;
  apiFormats: readonly GatewayApiFormat[];
};

type VirtualModelStepTargetDraft = {
  id?: string;
  connectionId: string;
  model: string;
  weight: number;
  configDraft: VirtualModelConfigDraft;
};

export type VirtualModelStepDraft = {
  strategy: GatewayVirtualModelStepStrategy;
  targets: VirtualModelStepTargetDraft[];
};

export type VirtualModelStepCardProps = {
  stepIndex: number;
  totalSteps: number;
  step: VirtualModelStepDraft;
  modelOptions: readonly VirtualModelSelectableOption[];
  targetErrors?: Readonly<Record<number, string>>;
  targetConfigStates?: readonly ParsedVirtualModelConfigDraft[];
  openTargetIndex?: number | null;
  errorMessage?: string;
  onChange: (nextStep: VirtualModelStepDraft) => void;
  onToggleTargetOverrides?: (targetIndex: number) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemoveStep: () => void;
};

export function VirtualModelStepCard({
  stepIndex,
  totalSteps,
  step,
  modelOptions,
  targetErrors,
  targetConfigStates,
  openTargetIndex = null,
  errorMessage,
  onChange,
  onToggleTargetOverrides,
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

  const optionByValue = new Map(
    modelOptions.map((option) => [
      formatVirtualModelTargetValue(option.connectionId, option.model),
      option,
    ]),
  );

  const selectOptions = modelOptions.map((option) => {
    const providerLabel = providerLabels[option.provider];
    const isDefaultConnectionName =
      normalizeLabel(option.connectionName) === normalizeLabel(providerLabel);
    return {
      value: formatVirtualModelTargetValue(option.connectionId, option.model),
      label: option.model,
      secondaryLabel: isDefaultConnectionName
        ? providerLabel
        : `${providerLabel} · ${option.connectionName}`,
      icon: providerIcons[option.provider],
    };
  });

  const selectedKeys = new Set(
    step.targets
      .filter((target) => target.connectionId && target.model)
      .map((target) =>
        formatVirtualModelTargetValue(target.connectionId, target.model),
      ),
  );

  const handleTargetModelChange = (targetIndex: number, rawValue: string) => {
    const selected = optionByValue.get(rawValue);
    if (!selected) return;
    onChange({
      ...step,
      targets: step.targets.map((target, index) => {
        if (index !== targetIndex) return target;
        const destinationChanged =
          selected.connectionId !== target.connectionId ||
          selected.model !== target.model;
        return {
          ...target,
          connectionId: selected.connectionId,
          model: selected.model,
          configDraft: destinationChanged
            ? {
                ...target.configDraft,
                headerRules: target.configDraft.headerRules.map((rule) =>
                  rule.hasStoredSecret
                    ? { ...rule, hasStoredSecret: false }
                    : rule,
                ),
              }
            : target.configDraft,
        };
      }),
    });
  };

  const handleWeightChange = (targetIndex: number, raw: string) => {
    const digits = raw.replace(/[^0-9]/g, "");
    const maxWeight = step.targets.length === 2 ? 99 : 100;
    const parsed =
      digits === "" ? 0 : Math.min(maxWeight, Number.parseInt(digits, 10));
    const shouldAutoComplement =
      step.targets.length === 2 && parsed >= 1 && parsed <= 99;
    onChange({
      ...step,
      targets: step.targets.map((target, index) => {
        if (index === targetIndex) return { ...target, weight: parsed };
        if (shouldAutoComplement) return { ...target, weight: 100 - parsed };
        return target;
      }),
    });
  };

  const handleTargetConfigChange = (
    targetIndex: number,
    nextConfigDraft: VirtualModelConfigDraft,
  ) => {
    onChange({
      ...step,
      targets: step.targets.map((target, index) =>
        index === targetIndex
          ? { ...target, configDraft: nextConfigDraft }
          : target,
      ),
    });
  };

  const handleAddTarget = () => {
    if (!canAddTarget) return;
    const nextCount = step.targets.length + 1;
    const nextWeights = distributeVirtualModelWeights(nextCount);
    const nextTargets = [
      ...step.targets,
      {
        connectionId: "",
        model: "",
        weight: 0,
        configDraft: emptyVirtualModelConfigDraft(),
      },
    ].map((target, index) => ({
      ...target,
      weight: nextWeights[index] ?? 0,
    }));
    onChange({ ...step, targets: nextTargets });
  };

  const handleRemoveTarget = (targetIndex: number) => {
    if (step.targets.length <= 1) return;
    const remaining = step.targets.filter((_, index) => index !== targetIndex);
    const nextWeights = distributeVirtualModelWeights(remaining.length);
    onChange({
      ...step,
      targets: remaining.map((target, index) => ({
        ...target,
        weight: nextWeights[index] ?? 0,
      })),
    });
  };

  return (
    <Card>
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="bg-muted text-muted-foreground inline-flex size-5 items-center justify-center rounded-sm text-xs font-bold">
              {stepIndex + 1}
            </span>
            <span className="text-foreground text-sm font-bold">
              {stepIndex === 0 ? "Primary" : "Fallback"}
            </span>
            {stepIndex > 0 ? (
              <span className="text-muted-foreground text-xs">
                {`if step ${stepIndex} fails`}
              </span>
            ) : null}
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
          {isWeightedSplit ? (
            <div className="text-muted-foreground grid grid-cols-[minmax(0,1fr)_5.25rem_8.5rem_1.75rem] items-center gap-2 text-xs">
              <span>Model</span>
              <span>Weight</span>
              <span />
              <span />
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            {step.targets.map((target, targetIndex) => (
              <VirtualModelTargetRow
                key={targetIndex}
                targetIndex={targetIndex}
                target={target}
                isWeightedSplit={isWeightedSplit}
                isOverridesOpen={openTargetIndex === targetIndex}
                optionByValue={optionByValue}
                selectOptions={selectOptions}
                selectedKeys={selectedKeys}
                targetError={targetErrors?.[targetIndex]}
                weightSumError={weightSumError}
                configState={targetConfigStates?.[targetIndex]}
                onModelChange={handleTargetModelChange}
                onWeightChange={handleWeightChange}
                onConfigChange={handleTargetConfigChange}
                onToggleOverrides={onToggleTargetOverrides}
                onRemoveTarget={handleRemoveTarget}
              />
            ))}
          </div>

          {(weightSumError ?? errorMessage) ? (
            <FormError message={weightSumError ?? errorMessage} />
          ) : null}

          {canAddTarget || isWeightedSplit ? (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              {canAddTarget ? (
                <TextActionButton
                  text="Split traffic with another model"
                  onClick={handleAddTarget}
                />
              ) : (
                <span />
              )}
              {isWeightedSplit ? (
                <span
                  className={clsx(
                    "text-xs tabular-nums",
                    weightSumError
                      ? "text-destructive font-bold"
                      : "text-muted-foreground",
                  )}
                >
                  {`Total ${totalWeight}%`}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

function VirtualModelTargetRow({
  targetIndex,
  target,
  isWeightedSplit,
  isOverridesOpen,
  optionByValue,
  selectOptions,
  selectedKeys,
  targetError,
  weightSumError,
  configState,
  onModelChange,
  onWeightChange,
  onConfigChange,
  onToggleOverrides,
  onRemoveTarget,
}: {
  targetIndex: number;
  target: VirtualModelStepTargetDraft;
  isWeightedSplit: boolean;
  isOverridesOpen: boolean;
  optionByValue: ReadonlyMap<string, VirtualModelSelectableOption>;
  selectOptions: Array<{
    value: string;
    label: string;
    secondaryLabel: string;
    icon: (typeof providerIcons)[GatewayProvider];
  }>;
  selectedKeys: ReadonlySet<string>;
  targetError?: string;
  weightSumError?: string;
  configState?: ParsedVirtualModelConfigDraft;
  onModelChange: (targetIndex: number, value: string) => void;
  onWeightChange: (targetIndex: number, raw: string) => void;
  onConfigChange: (
    targetIndex: number,
    nextDraft: VirtualModelConfigDraft,
  ) => void;
  onToggleOverrides?: (targetIndex: number) => void;
  onRemoveTarget: (targetIndex: number) => void;
}) {
  const currentValue =
    target.connectionId && target.model
      ? formatVirtualModelTargetValue(target.connectionId, target.model)
      : "";
  const rowOptions = selectOptions.map((option) =>
    option.value !== currentValue && selectedKeys.has(option.value)
      ? {
          ...option,
          disabled: true as const,
          disabledReason: "Already added to this step",
        }
      : option,
  );
  const hasMissingOption =
    Boolean(currentValue) && !optionByValue.has(currentValue);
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

  const hasOverrides = configState?.hasOverrides ?? false;
  const hasConfigError = configState?.hasErrors ?? false;
  const overrideCount = countVirtualModelConfigOverrides(
    target.configDraft,
  ).total;
  const overridesDisabled = !currentValue;

  const handleModelValueChange = (value: string) => {
    onModelChange(targetIndex, value);
  };

  const handleWeightInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    onWeightChange(targetIndex, event.target.value);
  };

  const handleToggleClick = () => {
    onToggleOverrides?.(targetIndex);
  };

  const handleRemoveClick = () => {
    onRemoveTarget(targetIndex);
  };

  const handleConfigDraftChange = (nextDraft: VirtualModelConfigDraft) => {
    onConfigChange(targetIndex, nextDraft);
  };

  return (
    <div className="flex flex-col gap-1">
      <div
        className={clsx(
          "grid items-center gap-2",
          isWeightedSplit
            ? "grid-cols-[minmax(0,1fr)_5.25rem_8.5rem_1.75rem]"
            : "grid-cols-[minmax(0,1fr)_8.5rem]",
        )}
      >
        <div className="min-w-0">
          <SelectInput
            value={currentValue}
            options={effectiveOptions}
            placeholder="Select a model"
            search={{ placeholder: "Search models..." }}
            emptyMessage="No models available."
            error={Boolean(targetError)}
            noCapture
            onValueChange={handleModelValueChange}
          />
        </div>

        {isWeightedSplit ? (
          <label
            className={clsx(
              "bg-background flex h-8 cursor-text items-center justify-between gap-1 rounded-md border px-2.5 focus-within:ring-3",
              weightSumError
                ? "border-destructive focus-within:ring-destructive/40"
                : "border-input focus-within:border-foreground/40 focus-within:ring-foreground/10",
            )}
          >
            <input
              type="text"
              inputMode="numeric"
              aria-label={`Traffic percentage for model ${targetIndex + 1}`}
              value={target.weight === 0 ? "" : String(target.weight)}
              onChange={handleWeightInputChange}
              className="text-foreground w-full min-w-0 border-0 bg-transparent p-0 font-mono text-sm tabular-nums outline-hidden"
            />
            <span className="text-muted-foreground shrink-0 text-sm">%</span>
          </label>
        ) : null}

        <button
          type="button"
          disabled={overridesDisabled}
          aria-expanded={isOverridesOpen}
          aria-pressed={isOverridesOpen}
          onClick={handleToggleClick}
          className={clsx(
            "focus-visible:ring-foreground/10 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border px-2.5 text-sm whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
            isOverridesOpen
              ? "border-foreground/30 bg-accent/60 text-foreground"
              : "border-border-contrast bg-background text-foreground hover:bg-accent hover:text-accent-foreground",
          )}
        >
          <SlidersHorizontal size="sm" aria-hidden />
          <span>Overrides</span>
          {overrideCount > 0 || hasConfigError ? (
            <Badge
              color={hasConfigError ? "error" : "filled"}
              size="sm"
              text={
                hasConfigError && overrideCount === 0
                  ? "!"
                  : String(overrideCount)
              }
            />
          ) : null}
        </button>

        {isWeightedSplit ? (
          <IconButton
            type="button"
            icon={X}
            label="Remove model from step"
            variant="plain"
            size="sm"
            onClick={handleRemoveClick}
          />
        ) : null}
      </div>

      {isOverridesOpen && !overridesDisabled ? (
        <div className="pt-1.5">
          <VirtualModelConfigEditor
            draft={target.configDraft}
            errors={configState?.errors ?? {}}
            hasOverrides={hasOverrides}
            onChange={handleConfigDraftChange}
          />
        </div>
      ) : null}

      {targetError ? <FormError message={targetError} /> : null}
    </div>
  );
}

function normalizeLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}
