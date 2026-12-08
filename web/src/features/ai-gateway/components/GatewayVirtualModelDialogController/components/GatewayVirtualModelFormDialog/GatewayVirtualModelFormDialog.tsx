import { useId, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Info, Plus } from "@langfuse/icons";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_STEPS,
  GATEWAY_VIRTUAL_MODEL_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { formatVirtualModelTargetValue } from "@/src/features/ai-gateway/fns/virtualModels/formatVirtualModelTargetValue";
import type { GatewayApiFormat } from "@/src/features/ai-gateway/server/provider/registry";
import {
  GatewayVirtualModelSlugSchema,
  GatewayVirtualModelStepsSchema,
  type GatewayVirtualModelStep,
} from "@/src/features/ai-gateway/types/gatewayVirtualModel";
import {
  VirtualModelStepCard,
  type VirtualModelSelectableOption,
} from "./components/VirtualModelStepCard/VirtualModelStepCard";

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

const formSchema = z.object({
  slug: GatewayVirtualModelSlugSchema,
  steps: GatewayVirtualModelStepsSchema,
});

export type GatewayVirtualModelFormValues = z.infer<typeof formSchema>;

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
  const form = useForm<GatewayVirtualModelFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const slugValue = form.watch("slug").trim().toLowerCase();
  const displaySlug = slugValue || "coding-v2";
  const watchedSteps = form.watch("steps");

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

  const hasIncompatibleApiFormats = Object.keys(targetApiErrors).length > 0;

  const submitDisabledReason = getSubmitDisabledReason({
    slug: slugValue,
    steps: watchedSteps,
    hasIncompatibleApiFormats,
    isFormValid: form.formState.isValid,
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
          onSubmit={form.handleSubmit(onSubmit)}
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
            <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
              <span>Callers pass</span>
              <code className="bg-muted rounded px-1 py-0.5 font-mono text-xs">
                {GATEWAY_VIRTUAL_MODEL_PREFIX}
                {displaySlug}
              </code>
              <span>as the model</span>
              {!hasIncompatibleApiFormats &&
              sharedApiFormats &&
              sharedApiFormats.length > 0 ? (
                <>
                  <span>via</span>
                  {sharedApiFormats.map((format, index) => (
                    <span key={format} className="inline-flex items-center">
                      {index > 0 ? <span className="mr-1">,</span> : null}
                      <code className="bg-muted rounded px-1 py-0.5 font-mono text-xs">
                        {SHORT_API_FORMAT_LABELS[format]}
                      </code>
                    </span>
                  ))}
                  <CustomTooltip
                    content={
                      <span>
                        {`Available APIs shared by all selected models: ${sharedApiFormats.map((format) => FULL_API_FORMAT_LABELS[format]).join(", ")}.`}
                      </span>
                    }
                  >
                    {({ getTriggerProps }) => (
                      <span
                        {...getTriggerProps()}
                        className="text-muted-foreground inline-flex cursor-help items-center"
                      >
                        <Info size="sm" aria-label="Supported API formats" />
                      </span>
                    )}
                  </CustomTooltip>
                  <span>.</span>
                </>
              ) : (
                <span>.</span>
              )}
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
                nextStep: GatewayVirtualModelStep,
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
                    targets: [{ connectionId: "", model: "", weight: 100 }],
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
                    {steps.map((step, stepIndex) => {
                      const stepErrors = form.formState.errors.steps;
                      const stepError = Array.isArray(stepErrors)
                        ? (stepErrors[stepIndex]?.targets?.message ??
                          stepErrors[stepIndex]?.targets?.root?.message)
                        : undefined;

                      return (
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
                            errorMessage={
                              typeof stepError === "string"
                                ? stepError
                                : undefined
                            }
                            onChange={(nextStep) =>
                              updateStep(stepIndex, nextStep)
                            }
                            onMoveUp={() => moveStep(stepIndex, stepIndex - 1)}
                            onMoveDown={() =>
                              moveStep(stepIndex, stepIndex + 1)
                            }
                            onRemoveStep={() => removeStep(stepIndex)}
                          />
                        </div>
                      );
                    })}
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

          {errorMessage ? (
            <Banner variant="error">{errorMessage}</Banner>
          ) : null}
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}

function formatShortApiList(formats: readonly GatewayApiFormat[]): string {
  const labels = formats.map((format) => SHORT_API_FORMAT_LABELS[format]);
  if (labels.length <= 1) return labels[0] ?? "";
  if (labels.length === 2) return `${labels[0]} or ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, or ${labels[labels.length - 1]}`;
}

function analyzeTargetApiCompatibility(
  steps: readonly GatewayVirtualModelStep[],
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
  steps: readonly GatewayVirtualModelStep[];
  hasIncompatibleApiFormats: boolean;
  isFormValid: boolean;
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
  }
  if (params.hasIncompatibleApiFormats) {
    return "All selected models must share a common API format";
  }
  if (!params.isFormValid) {
    return "Complete all required fields to continue";
  }
  return undefined;
}
