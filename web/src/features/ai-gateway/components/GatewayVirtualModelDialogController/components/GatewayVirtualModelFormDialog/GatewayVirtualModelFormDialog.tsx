import { useId, useMemo } from "react";
import { Plus } from "@langfuse/icons";
import { Controller, useForm } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_STEPS,
  GATEWAY_VIRTUAL_MODEL_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { formatVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelTargetValue";
import { mergeVirtualModelConfig } from "@/src/features/ai-gateway/fns/virtualModels/mergeVirtualModelConfig";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import {
  type GatewayVirtualModelConfig,
  GatewayVirtualModelConfigSchema,
  GatewayVirtualModelSlugSchema,
  type GatewayVirtualModelStep,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import { VirtualModelConfigEditor } from "./components/VirtualModelConfigEditor/VirtualModelConfigEditor";
import {
  VirtualModelStepCard,
  type VirtualModelSelectableOption,
  type VirtualModelStepDraft,
} from "./components/VirtualModelStepCard/VirtualModelStepCard";
import {
  emptyVirtualModelConfigDraft,
  type VirtualModelConfigDraft,
} from "./fns/emptyVirtualModelConfigDraft";
import {
  parseVirtualModelConfigDraft,
  type ParsedVirtualModelConfigDraft,
} from "./fns/parseVirtualModelConfigDraft";
import { toVirtualModelConfigDraft } from "./fns/toVirtualModelConfigDraft";

const SHORT_API_FORMAT_LABELS: Record<GatewayApiFormat, string> = {
  "openai.responses": "Responses",
  "openai.chat-completions": "Completions",
  "openai.decisions": "Decisions",
  "openai.embeddings": "Embeddings",
  "anthropic.messages": "Messages",
};

const FULL_API_FORMAT_LABELS: Record<GatewayApiFormat, string> = {
  "openai.responses": "OpenAI Responses",
  "openai.chat-completions": "OpenAI Chat Completions",
  "openai.decisions": "OpenAI Decisions",
  "openai.embeddings": "OpenAI Embeddings",
  "anthropic.messages": "Anthropic Messages",
};

export type GatewayVirtualModelFormValues = {
  slug: string;
  steps: GatewayVirtualModelStep[];
  config?: GatewayVirtualModelConfig;
};

type FormDraftValues = {
  slug: string;
  steps: VirtualModelStepDraft[];
  configDraft: VirtualModelConfigDraft;
};

export type GatewayVirtualModelFormDialogProps = {
  mode: "create" | "edit";
  initialValues: GatewayVirtualModelFormValues;
  modelOptions: readonly VirtualModelSelectableOption[];
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: GatewayVirtualModelFormValues) => void;
};

export function GatewayVirtualModelFormDialog({
  mode,
  initialValues,
  modelOptions,
  isSubmitting,
  errorMessage,
  onSubmit,
}: GatewayVirtualModelFormDialogProps) {
  const formId = useId();
  const form = useForm<FormDraftValues>({
    defaultValues: toFormDraftValues(initialValues),
    mode: "onChange",
  });

  const slugValue = form.watch("slug").trim().toLowerCase();
  const displaySlug = slugValue || "coding-v2";
  const watchedSteps = form.watch("steps");
  const watchedConfigDraft = form.watch("configDraft");

  const optionFormatsByKey = useMemo(
    () =>
      new Map(
        modelOptions.map((option) => [
          formatVirtualModelTargetValue(option.connectionId, option.model),
          option.apiFormats,
        ]),
      ),
    [modelOptions],
  );

  const { sharedApiFormats, targetApiErrors } = useMemo(
    () => analyzeTargetApiCompatibility(watchedSteps, optionFormatsByKey),
    [watchedSteps, optionFormatsByKey],
  );

  const parsedVmConfig = useMemo(
    () => parseVirtualModelConfigDraft(watchedConfigDraft),
    [watchedConfigDraft],
  );

  const parsedTargetConfigs = useMemo(
    () =>
      watchedSteps.map((step) =>
        step.targets.map((target) =>
          parseVirtualModelConfigDraft(target.configDraft),
        ),
      ),
    [watchedSteps],
  );

  const hasIncompatibleApiFormats = Object.keys(targetApiErrors).length > 0;

  const submitDisabledReason = getSubmitDisabledReason({
    slug: slugValue,
    steps: watchedSteps,
    hasIncompatibleApiFormats,
    parsedVmConfig,
    parsedTargetConfigs,
  });

  const handleFormSubmit = form.handleSubmit((draftValues) => {
    const vmParsed = parseVirtualModelConfigDraft(draftValues.configDraft);
    if (vmParsed.hasErrors) return;

    const steps: GatewayVirtualModelStep[] = [];
    for (const step of draftValues.steps) {
      const targets: GatewayVirtualModelStep["targets"] = [];
      for (const target of step.targets) {
        const targetParsed = parseVirtualModelConfigDraft(target.configDraft);
        if (targetParsed.hasErrors) return;
        targets.push({
          connectionId: target.connectionId,
          model: target.model,
          weight: target.weight,
          ...(targetParsed.config ? { config: targetParsed.config } : {}),
        });
      }
      steps.push({ strategy: step.strategy, targets });
    }

    onSubmit({
      slug: draftValues.slug.trim().toLowerCase(),
      steps,
      ...(vmParsed.config ? { config: vmParsed.config } : {}),
    });
  });

  return (
    <Dialog
      title={mode === "create" ? "Add virtual model" : "Edit virtual model"}
      size="md"
      noCapture
      actions={[
        {
          label: mode === "create" ? "Create virtual model" : "Save changes",
          type: "submit",
          form: formId,
          loading: isSubmitting,
          disabled: Boolean(submitDisabledReason),
          disabledReason: submitDisabledReason,
        },
      ]}
    >
      <Dialog.Body>
        <Form
          id={formId}
          density="compact"
          actions={[]}
          onSubmit={handleFormSubmit}
        >
          <div className="flex flex-col gap-1.5">
            <FormField control={form.control} name="slug" label="Slug">
              {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
                <Input
                  id={id}
                  aria-describedby={inputDescribedById}
                  prefix={{
                    label: GATEWAY_VIRTUAL_MODEL_PREFIX,
                    appearance: "segmented",
                  }}
                  placeholder="coding-v2"
                  value={value}
                  onChange={(event) =>
                    onChange(event.target.value.toLowerCase())
                  }
                  onBlur={onBlur}
                  error={Boolean(error)}
                />
              )}
            </FormField>
            <p className="text-muted-foreground text-xs leading-5">
              Callers pass{" "}
              <span className="inline-flex align-middle">
                <Badge
                  color="filled"
                  size="sm"
                  text={`${GATEWAY_VIRTUAL_MODEL_PREFIX}${displaySlug}`}
                />
              </span>{" "}
              as the model
              <SharedApiFormatSuffix
                formats={hasIncompatibleApiFormats ? null : sharedApiFormats}
              />
            </p>
          </div>

          <Controller
            control={form.control}
            name="steps"
            render={({ field }) => {
              const steps = field.value;
              const canAddStep = steps.length < GATEWAY_VIRTUAL_MODEL_MAX_STEPS;

              const updateStep = (
                index: number,
                nextStep: VirtualModelStepDraft,
              ) => {
                field.onChange(
                  steps.map((step, i) => (i === index ? nextStep : step)),
                );
              };

              const moveStep = (fromIndex: number, toIndex: number) => {
                if (toIndex < 0 || toIndex >= steps.length) return;
                const next = [...steps];
                const [moved] = next.splice(fromIndex, 1);
                if (!moved) return;
                next.splice(toIndex, 0, moved);
                field.onChange(next);
              };

              const removeStep = (index: number) => {
                if (steps.length <= 1) return;
                field.onChange(steps.filter((_, i) => i !== index));
              };

              const addFallbackStep = () => {
                if (!canAddStep) return;
                field.onChange([
                  ...steps,
                  {
                    strategy: "weighted",
                    targets: [
                      {
                        connectionId: "",
                        model: "",
                        weight: 100,
                        configDraft: emptyVirtualModelConfigDraft(),
                      },
                    ],
                  },
                ]);
              };

              return (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-foreground text-sm font-bold">
                      Routing
                    </span>
                    <p className="text-muted-foreground text-xs">
                      Steps are tried in order. Models within a step share
                      traffic by weight.
                    </p>
                  </div>

                  <div className="flex flex-col">
                    {steps.map((step, stepIndex) => (
                      <div key={stepIndex} className="flex flex-col">
                        {stepIndex > 0 ? (
                          <div className="border-border ml-4 border-l py-2 pl-3">
                            <span className="text-muted-foreground text-xs">
                              {`If step ${stepIndex} can't serve the request`}
                            </span>
                          </div>
                        ) : null}
                        <VirtualModelStepCard
                          stepIndex={stepIndex}
                          totalSteps={steps.length}
                          step={step}
                          modelOptions={modelOptions}
                          targetErrors={targetApiErrors[stepIndex]}
                          targetConfigStates={parsedTargetConfigs[stepIndex]}
                          onChange={(nextStep) =>
                            updateStep(stepIndex, nextStep)
                          }
                          onMoveUp={() => moveStep(stepIndex, stepIndex - 1)}
                          onMoveDown={() => moveStep(stepIndex, stepIndex + 1)}
                          onRemoveStep={() => removeStep(stepIndex)}
                        />
                      </div>
                    ))}
                  </div>

                  {canAddStep ? (
                    <div className="pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        icon={Plus}
                        text="Add fallback step"
                        onClick={addFallbackStep}
                      />
                    </div>
                  ) : null}
                </div>
              );
            }}
          />

          <Controller
            control={form.control}
            name="configDraft"
            render={({ field }) => (
              <VirtualModelConfigEditor
                title="Request configuration"
                description="Defaults for parameters, timeouts, retries, and headers applied to every target unless overridden."
                draft={field.value}
                errors={parsedVmConfig.errors}
                configuredCount={parsedVmConfig.configuredCount}
                onChange={field.onChange}
              />
            )}
          />

          {errorMessage ? (
            <Banner variant="error">{errorMessage}</Banner>
          ) : null}
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}

function SharedApiFormatSuffix({
  formats,
}: {
  formats: readonly GatewayApiFormat[] | null;
}) {
  if (!formats || formats.length === 0) {
    return <>.</>;
  }
  return (
    <>
      {" via "}
      {formats.map((format, index) => (
        <span key={format}>
          {index > 0 && ", "}
          <Tooltip
            label={`${FULL_API_FORMAT_LABELS[format]} API — supported by all selected models.`}
          >
            {({ getTriggerProps }) => (
              <span
                {...getTriggerProps()}
                className="inline-flex cursor-help align-middle"
              >
                <Badge
                  color="filled"
                  size="sm"
                  text={SHORT_API_FORMAT_LABELS[format]}
                  title=""
                />
              </span>
            )}
          </Tooltip>
        </span>
      ))}
      .
    </>
  );
}

function toFormDraftValues(
  values: GatewayVirtualModelFormValues,
): FormDraftValues {
  return {
    slug: values.slug,
    steps: values.steps.map((step) => ({
      strategy: step.strategy,
      targets: step.targets.map((target) => ({
        connectionId: target.connectionId,
        model: target.model,
        weight: target.weight,
        configDraft: toVirtualModelConfigDraft(target.config),
      })),
    })),
    configDraft: toVirtualModelConfigDraft(values.config),
  };
}

function formatShortApiList(formats: readonly GatewayApiFormat[]): string {
  const labels = formats.map((format) => SHORT_API_FORMAT_LABELS[format]);
  if (labels.length <= 1) return labels[0] ?? "";
  if (labels.length === 2) return `${labels[0]} or ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, or ${labels[labels.length - 1]}`;
}

function analyzeTargetApiCompatibility(
  steps: readonly VirtualModelStepDraft[],
  optionFormatsByKey: ReadonlyMap<string, readonly GatewayApiFormat[]>,
): {
  sharedApiFormats: GatewayApiFormat[] | null;
  targetApiErrors: Record<number, Record<number, string>>;
} {
  let baselineFormats: GatewayApiFormat[] | null = null;
  const targetApiErrors: Record<number, Record<number, string>> = {};

  for (const [stepIndex, step] of steps.entries()) {
    for (const [targetIndex, target] of step.targets.entries()) {
      if (!target.connectionId || !target.model) continue;
      const formats = optionFormatsByKey.get(
        formatVirtualModelTargetValue(target.connectionId, target.model),
      );
      if (!formats || formats.length === 0) continue;
      if (baselineFormats === null) {
        baselineFormats = [...formats];
        continue;
      }
      const overlap: GatewayApiFormat[] = baselineFormats.filter((format) =>
        formats.includes(format),
      );
      if (overlap.length > 0) {
        baselineFormats = overlap;
      } else {
        const stepErrors = targetApiErrors[stepIndex] ?? {};
        stepErrors[targetIndex] =
          `Only supports ${formatShortApiList(formats)}, other models need ${formatShortApiList(baselineFormats)}.`;
        targetApiErrors[stepIndex] = stepErrors;
      }
    }
  }

  return {
    sharedApiFormats:
      Object.keys(targetApiErrors).length > 0 ? [] : baselineFormats,
    targetApiErrors,
  };
}

function getSubmitDisabledReason(params: {
  slug: string;
  steps: readonly VirtualModelStepDraft[];
  hasIncompatibleApiFormats: boolean;
  parsedVmConfig: ParsedVirtualModelConfigDraft;
  parsedTargetConfigs: readonly (readonly ParsedVirtualModelConfigDraft[])[];
}): string | undefined {
  if (!params.slug) {
    return "Enter a slug for the virtual model";
  }
  if (!GatewayVirtualModelSlugSchema.safeParse(params.slug).success) {
    return "Slug must use lowercase letters, numbers, and hyphens only";
  }
  for (const [stepIndex, step] of params.steps.entries()) {
    const stepLabel = `step ${stepIndex + 1}`;
    if (step.targets.some((target) => !target.connectionId || !target.model)) {
      return `Select a model for ${stepLabel}`;
    }
    const keys = new Set(
      step.targets.map((target) =>
        formatVirtualModelTargetValue(target.connectionId, target.model),
      ),
    );
    if (keys.size !== step.targets.length) {
      return `Remove duplicate models in ${stepLabel}`;
    }
    if (step.targets.length > 1) {
      const totalWeight = step.targets.reduce(
        (sum, target) =>
          sum + (Number.isFinite(target.weight) ? target.weight : 0),
        0,
      );
      if (totalWeight !== 100) {
        return `Weights in ${stepLabel} must add up to 100%`;
      }
    }
    const targetStates = params.parsedTargetConfigs[stepIndex] ?? [];
    for (const [targetIndex, targetState] of targetStates.entries()) {
      if (targetState.hasErrors) {
        return `Fix invalid target overrides in ${stepLabel}`;
      }
      const merged = mergeVirtualModelConfig(
        params.parsedVmConfig.config,
        targetState.config,
      );
      if (
        merged &&
        !GatewayVirtualModelConfigSchema.safeParse(merged).success
      ) {
        return `Combined configuration for model ${targetIndex + 1} in ${stepLabel} exceeds limits`;
      }
    }
  }
  if (params.parsedVmConfig.hasErrors) {
    return "Fix invalid fields in Request configuration";
  }
  if (params.hasIncompatibleApiFormats) {
    return "All selected models must share a common API format";
  }
  return undefined;
}
