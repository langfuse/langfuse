import { useId } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod/v4";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { GatewayAppliesToField } from "@/src/features/ai-gateway/components/GatewayAppliesToField/GatewayAppliesToField";
import type { GatewayTargetPicker } from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { ModelPatternsInput } from "@/src/features/ai-gateway/components/ModelPatternsInput/ModelPatternsInput";
import {
  GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS,
  GATEWAY_RATE_LIMIT_CALLER_SCOPES,
  GATEWAY_RATE_LIMIT_MAX_RPM,
  GATEWAY_RATE_LIMIT_MODEL_SCOPE_LABELS,
  GATEWAY_RATE_LIMIT_MODEL_SCOPES,
  GATEWAY_RATE_LIMIT_PATTERN_HELP,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import {
  GATEWAY_DEFAULT_EVERYONE_OPTION,
  GATEWAY_TARGET_MAX_ASSIGNMENTS,
} from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import { GatewayModelPatternsFormSchema } from "@/src/features/ai-gateway/types/gatewayModelPatternsSchema";
import {
  type GatewayRateLimitCallerScope,
  GatewayRateLimitCallerScopeSchema,
  type GatewayRateLimitModelScope,
  GatewayRateLimitModelScopeSchema,
  GatewayRateLimitNameSchema,
  GatewayRateLimitRpmSchema,
} from "@/src/features/ai-gateway/types/gatewayRateLimit";
import { createGatewayTargetsFormSchema } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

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

const noop = () => {};

const formSchema = z.object({
  name: GatewayRateLimitNameSchema,
  requestsPerMinute: z
    .string()
    .trim()
    .min(1, "Enter a request limit")
    .superRefine((value, ctx) => {
      const parsed = /^\d+$/.test(value)
        ? Number.parseInt(value, 10)
        : Number.NaN;
      const checked = GatewayRateLimitRpmSchema.safeParse(parsed);
      if (!checked.success) {
        ctx.addIssue({
          code: "custom",
          message:
            checked.error.issues[0]?.message ??
            "Enter a whole number of at least 1",
        });
      }
    }),
  modelPatterns: GatewayModelPatternsFormSchema,
  callerScope: GatewayRateLimitCallerScopeSchema,
  modelScope: GatewayRateLimitModelScopeSchema,
  targets: createGatewayTargetsFormSchema({
    emptyMessage: "Select who this rate limit applies to",
    maxTargets: GATEWAY_TARGET_MAX_ASSIGNMENTS,
  }),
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

  const form = useForm<RateLimitFormInput>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      ...initialValues,
      requestsPerMinute: String(initialValues.requestsPerMinute),
    },
    mode: "onChange",
  });

  const watchedCallerScope = useWatch({
    control: form.control,
    name: "callerScope",
  });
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
          onSubmit={form.handleSubmit((values) =>
            onSubmit({
              ...values,
              requestsPerMinute: Number.parseInt(
                values.requestsPerMinute.trim(),
                10,
              ),
            }),
          )}
        >
          <p className="text-muted-foreground text-sm">
            Rate limits work next to access policies: a policy says which models
            a caller may use, a rate limit says how often. A request must pass
            every rate limit that matches it.
          </p>

          <Form.InputField
            control={form.control}
            name="name"
            label="Name"
            required
            placeholder="e.g. Default per key"
          />

          <Form.CompositeField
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
                    onValueChange={noop}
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
              <Form.Error
                id={limitErrorId}
                message={form.formState.errors.requestsPerMinute?.message}
              />
            </div>
          </Form.CompositeField>

          <Form.Field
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
                onPatternsChange={onChange}
                onBlur={onBlur}
                inputRef={ref}
              />
            )}
          </Form.Field>

          <Form.CompositeField
            label="Counted for"
            description="Each … gets its own counter; together means one shared counter."
          >
            <div className="grid grid-cols-2 gap-3">
              <Form.SelectInputField
                control={form.control}
                name="callerScope"
                label="Callers"
                options={callerScopeOptions}
                placeholder="Each API key"
              />
              <Form.SelectInputField
                control={form.control}
                name="modelScope"
                label="Models"
                options={MODEL_SCOPE_OPTIONS}
                placeholder="Each model"
              />
            </div>
          </Form.CompositeField>

          <GatewayAppliesToField
            control={form.control}
            name="targets"
            picker={targetPicker}
            everyoneOption={GATEWAY_DEFAULT_EVERYONE_OPTION}
            required
          />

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
