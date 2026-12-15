import { useId } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Gauge } from "@langfuse/icons";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormCompositeField } from "@/src/components/design-system/FormCompositeField/FormCompositeField";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import {
  GatewayTargetsInput,
  type GatewayTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { ModelPatternsInput } from "@/src/features/ai-gateway/components/ModelPatternsInput/ModelPatternsInput";
import {
  GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS,
  GATEWAY_RATE_LIMIT_CALLER_SCOPES,
  GATEWAY_RATE_LIMIT_EVERYONE_LABEL,
  GATEWAY_RATE_LIMIT_MAX_NAME_LENGTH,
  GATEWAY_RATE_LIMIT_MAX_PATTERNS,
  GATEWAY_RATE_LIMIT_MAX_RPM,
  GATEWAY_RATE_LIMIT_MAX_TARGETS,
  GATEWAY_RATE_LIMIT_MODEL_SCOPE_LABELS,
  GATEWAY_RATE_LIMIT_MODEL_SCOPES,
  GATEWAY_RATE_LIMIT_PATTERN_HELP,
  GATEWAY_RATE_LIMIT_PATTERN_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { formatGatewayRateLimitSummary } from "@/src/features/ai-gateway/fns/formatGatewayRateLimitSummary";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import type {
  GatewayRateLimitCallerScope,
  GatewayRateLimitModelScope,
} from "@/src/features/ai-gateway/types/gatewayRateLimit";

const LIMIT_TYPE_OPTIONS = [
  { value: "requests" as const, label: "Requests" },
  {
    value: "tokens" as const,
    label: "Tokens",
    disabled: true as const,
    disabledReason: "Token limits (TPM) are coming soon.",
  },
];

const MODEL_SCOPE_OPTIONS = GATEWAY_RATE_LIMIT_MODEL_SCOPES.map((scope) => ({
  value: scope,
  label: GATEWAY_RATE_LIMIT_MODEL_SCOPE_LABELS[scope],
}));

const EVERYONE_OPTION = { label: GATEWAY_RATE_LIMIT_EVERYONE_LABEL };

const formSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Rate limits need a name")
    .max(GATEWAY_RATE_LIMIT_MAX_NAME_LENGTH),
  requestsPerMinute: z
    .string()
    .trim()
    .min(1, "Enter a request limit")
    .refine(
      (value) => parsePositiveInteger(value) !== null,
      "Enter a whole number of at least 1",
    )
    .refine(
      (value) => {
        const parsed = parsePositiveInteger(value);
        return parsed === null || parsed <= GATEWAY_RATE_LIMIT_MAX_RPM;
      },
      `Limit must be at most ${GATEWAY_RATE_LIMIT_MAX_RPM.toLocaleString("en-US")}`,
    ),
  modelPatterns: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(GATEWAY_RATE_LIMIT_PATTERN_MAX_LENGTH)
        .refine(
          (pattern) =>
            !isGatewayModelExcludePattern(pattern) ||
            pattern.slice(1).trim().length > 0,
          "Exclude pattern cannot be empty",
        ),
    )
    .max(
      GATEWAY_RATE_LIMIT_MAX_PATTERNS,
      `Add at most ${GATEWAY_RATE_LIMIT_MAX_PATTERNS} model patterns`,
    ),
  callerScope: z.enum(GATEWAY_RATE_LIMIT_CALLER_SCOPES),
  modelScope: z.enum(GATEWAY_RATE_LIMIT_MODEL_SCOPES),
  targets: z
    .array(z.custom<AsyncAutocompleteOption>())
    .min(1, "Select who this rate limit applies to")
    .max(
      GATEWAY_RATE_LIMIT_MAX_TARGETS,
      `Select at most ${GATEWAY_RATE_LIMIT_MAX_TARGETS} targets`,
    ),
});

type RateLimitFormInput = z.infer<typeof formSchema>;

export type GatewayRateLimitFormValues = {
  name: string;
  requestsPerMinute: number;
  modelPatterns: string[];
  callerScope: GatewayRateLimitCallerScope;
  modelScope: GatewayRateLimitModelScope;
  targets: AsyncAutocompleteOption[];
};

export type GatewayRateLimitFormDialogProps = {
  mode: "create" | "edit";
  initialValues: GatewayRateLimitFormValues;
  enabledModels: GatewayEnabledModels | undefined;
  targetPicker: GatewayTargetPicker;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: GatewayRateLimitFormValues) => void;
};

export function GatewayRateLimitFormDialog({
  mode,
  initialValues,
  enabledModels,
  targetPicker,
  isSubmitting,
  errorMessage,
  onSubmit,
}: GatewayRateLimitFormDialogProps) {
  const formId = useId();
  const limitErrorId = useId();
  const callersSelectId = useId();
  const modelsSelectId = useId();

  const form = useForm<RateLimitFormInput>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      ...initialValues,
      requestsPerMinute: String(initialValues.requestsPerMinute),
    },
    mode: "onChange",
  });

  const watchedRpm = form.watch("requestsPerMinute");
  const watchedPatterns = form.watch("modelPatterns");
  const watchedCallerScope = form.watch("callerScope");
  const watchedModelScope = form.watch("modelScope");
  const supportsGroups = targetPicker.supportsGroups ?? true;

  const callerScopeOptions = GATEWAY_RATE_LIMIT_CALLER_SCOPES.filter(
    (scope) =>
      scope !== "per_group" ||
      supportsGroups ||
      watchedCallerScope === "per_group",
  ).map((scope) => ({
    value: scope,
    label: GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS[scope],
  }));

  const summarySegments = formatGatewayRateLimitSummary({
    callerScope: watchedCallerScope,
    modelScope: watchedModelScope,
    requestsPerMinute: parsePositiveInteger(watchedRpm),
    modelPatterns: watchedPatterns,
  });

  const handleLimitTypeChange = () => {
    // Only request limits are selectable while token limits are disabled.
  };

  const handleValidSubmit = (values: RateLimitFormInput) => {
    const requestsPerMinute = parsePositiveInteger(values.requestsPerMinute);
    if (requestsPerMinute === null) return;
    onSubmit({
      name: values.name,
      requestsPerMinute,
      modelPatterns: values.modelPatterns,
      callerScope: values.callerScope,
      modelScope: values.modelScope,
      targets: values.targets,
    });
  };

  return (
    <Dialog
      title={mode === "create" ? "Add rate limit" : "Edit rate limit"}
      size="md"
      noCapture
      actions={[
        {
          label: mode === "create" ? "Add rate limit" : "Save changes",
          type: "submit",
          form: formId,
          loading: isSubmitting,
          disabled: !form.formState.isValid,
        },
      ]}
    >
      <Dialog.Body>
        <Form
          id={formId}
          density="compact"
          actions={[]}
          onSubmit={form.handleSubmit(handleValidSubmit)}
        >
          <p className="text-muted-foreground text-sm">
            Rate limits work next to access policies: a policy says which models
            a caller may use, a rate limit says how often. A request must pass
            every rate limit that matches it.
          </p>

          <FormField control={form.control} name="name" label="Name" required>
            {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
              <Input
                id={id}
                aria-describedby={inputDescribedById}
                placeholder="e.g. Default per key"
                value={value}
                onChange={onChange}
                onBlur={onBlur}
                error={Boolean(error)}
              />
            )}
          </FormField>

          <FormCompositeField
            label="Limit"
            required
            description="Token limits (TPM) are coming soon."
          >
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <div className="w-36 shrink-0">
                  <SelectInput
                    aria-label="Limit type"
                    value="requests"
                    options={LIMIT_TYPE_OPTIONS}
                    onValueChange={handleLimitTypeChange}
                    placeholder="Requests"
                  />
                </div>
                <Controller
                  control={form.control}
                  name="requestsPerMinute"
                  render={({ field, fieldState }) => (
                    <div className="w-36 shrink-0">
                      <Input
                        aria-label="Requests per minute"
                        aria-describedby={
                          fieldState.error ? limitErrorId : undefined
                        }
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={GATEWAY_RATE_LIMIT_MAX_RPM}
                        step={1}
                        placeholder="120"
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        error={Boolean(fieldState.error)}
                      />
                    </div>
                  )}
                />
                <span className="text-muted-foreground text-sm whitespace-nowrap">
                  per minute
                </span>
              </div>
              <FormError
                id={limitErrorId}
                message={form.formState.errors.requestsPerMinute?.message}
              />
            </div>
          </FormCompositeField>

          <FormField
            control={form.control}
            name="modelPatterns"
            label="Models"
            description={GATEWAY_RATE_LIMIT_PATTERN_HELP}
          >
            {({ inputDescribedById, value, onChange, onBlur, ref }) => (
              <ModelPatternsInput
                label="Models"
                describedById={inputDescribedById}
                name="modelPatterns"
                patterns={value}
                enabledModels={enabledModels}
                emptyRepresentsAll
                showEmptyTag={false}
                placeholder="All models, or add models, connections or patterns"
                onPatternsChange={onChange}
                onBlur={onBlur}
                inputRef={ref}
              />
            )}
          </FormField>

          <FormCompositeField
            label="Counted for"
            description="Each … gets its own counter; together means one shared counter."
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={callersSelectId}
                  className="text-muted-foreground text-xs"
                >
                  Callers
                </label>
                <Controller
                  control={form.control}
                  name="callerScope"
                  render={({ field }) => (
                    <SelectInput
                      id={callersSelectId}
                      aria-label="Callers"
                      value={field.value}
                      options={callerScopeOptions}
                      onValueChange={field.onChange}
                      onBlur={field.onBlur}
                      placeholder="Each API key"
                    />
                  )}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={modelsSelectId}
                  className="text-muted-foreground text-xs"
                >
                  Models
                </label>
                <Controller
                  control={form.control}
                  name="modelScope"
                  render={({ field }) => (
                    <SelectInput
                      id={modelsSelectId}
                      aria-label="Models"
                      value={field.value}
                      options={MODEL_SCOPE_OPTIONS}
                      onValueChange={field.onChange}
                      onBlur={field.onBlur}
                      placeholder="Each model"
                    />
                  )}
                />
              </div>
            </div>
          </FormCompositeField>

          <FormField
            control={form.control}
            name="targets"
            label="Applies to"
            required
          >
            {({ id, inputDescribedById, error, value, onChange }) => (
              <GatewayTargetsInput
                id={id}
                describedById={inputDescribedById}
                value={value}
                onChange={onChange}
                picker={targetPicker}
                everyoneOption={EVERYONE_OPTION}
                error={Boolean(error)}
              />
            )}
          </FormField>

          <div className="bg-muted/40 border-border flex items-center gap-2 rounded-md border px-3 py-2.5 text-sm">
            <span className="flex shrink-0">
              <Gauge size="base" color="muted" aria-hidden />
            </span>
            <span>
              {summarySegments.map((segment, index) =>
                segment.bold ? (
                  <strong key={index} className="font-bold">
                    {segment.text}
                  </strong>
                ) : (
                  <span key={index}>{segment.text}</span>
                ),
              )}
            </span>
          </div>

          {errorMessage !== null ? (
            <Banner variant="error" title="Rate limit could not be saved">
              {errorMessage}
            </Banner>
          ) : null}
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}

function parsePositiveInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}
