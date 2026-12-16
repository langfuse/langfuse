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
import {
  GatewayTargetsInput,
  type GatewayTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { ModelPatternsInput } from "@/src/features/ai-gateway/components/ModelPatternsInput/ModelPatternsInput";
import {
  GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS,
  GATEWAY_RATE_LIMIT_CALLER_SCOPES,
  GATEWAY_RATE_LIMIT_MAX_RPM,
  GATEWAY_RATE_LIMIT_MODEL_SCOPE_LABELS,
  GATEWAY_RATE_LIMIT_MODEL_SCOPES,
} from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import {
  API_KEY_TARGET_PREFIX,
  EVERYONE_TARGET_VALUE,
  GATEWAY_DEFAULT_EVERYONE_OPTION,
  GATEWAY_TARGET_MAX_ASSIGNMENTS,
  GROUP_TARGET_PREFIX,
  USER_TARGET_PREFIX,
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
  const targetsId = useId();
  const targetsErrorId = useId();
  const modelsErrorId = useId();
  const limitErrorId = useId();

  const form = useForm<RateLimitFormInput>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      ...initialValues,
      requestsPerMinute: String(initialValues.requestsPerMinute),
    },
    mode: "onChange",
  });

  const watchedTargets = useWatch({
    control: form.control,
    name: "targets",
  });
  const watchedCallerScope = useWatch({
    control: form.control,
    name: "callerScope",
  });
  const supportsGroups = targetPicker.supportsGroups ?? true;

  const { allowed: allowedCallerScopes } = getCallerScopeConstraints(
    watchedTargets,
    supportsGroups,
  );
  const callerScopeOptions = GATEWAY_RATE_LIMIT_CALLER_SCOPES.filter(
    (scope) =>
      allowedCallerScopes.includes(scope) || scope === watchedCallerScope,
  ).map((scope) => ({
    value: scope,
    label: GATEWAY_RATE_LIMIT_CALLER_SCOPE_LABELS[scope],
  }));

  const handleTargetsChange = (nextTargets: AsyncAutocompleteOption[]) => {
    const { allowed, preferred } = getCallerScopeConstraints(
      nextTargets,
      supportsGroups,
    );
    const current = form.getValues("callerScope");
    if (
      !allowed.includes(current) ||
      (mode === "create" && !form.getFieldState("callerScope").isDirty)
    ) {
      form.setValue("callerScope", preferred, { shouldValidate: true });
    }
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
          <Form.InputField
            control={form.control}
            name="name"
            label="Name"
            required
            placeholder="e.g. Frontier models"
          />

          <Form.CompositeField label="Applies to" required>
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
                <label
                  htmlFor={targetsId}
                  className="text-muted-foreground pt-2 text-sm"
                >
                  From
                </label>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Controller
                    control={form.control}
                    name="targets"
                    render={({ field, fieldState }) => (
                      <GatewayTargetsInput
                        id={targetsId}
                        describedById={
                          fieldState.error ? targetsErrorId : undefined
                        }
                        value={field.value}
                        onChange={(next) => {
                          field.onChange(next);
                          handleTargetsChange(next);
                        }}
                        picker={targetPicker}
                        everyoneOption={GATEWAY_DEFAULT_EVERYONE_OPTION}
                        error={Boolean(fieldState.error)}
                      />
                    )}
                  />
                  <Form.Error
                    id={targetsErrorId}
                    message={form.formState.errors.targets?.message}
                  />
                </div>
                <div className="col-start-2 flex items-center gap-2">
                  <span className="text-muted-foreground text-sm whitespace-nowrap">
                    counted per
                  </span>
                  <div className="w-52">
                    <Controller
                      control={form.control}
                      name="callerScope"
                      render={({ field, fieldState }) => (
                        <SelectInput
                          aria-label="Count callers per"
                          value={field.value}
                          options={callerScopeOptions}
                          onValueChange={field.onChange}
                          onBlur={field.onBlur}
                          ref={field.ref}
                          error={Boolean(fieldState.error)}
                          placeholder="Each API key"
                        />
                      )}
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
                <span className="text-muted-foreground pt-2 text-sm">to</span>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Controller
                    control={form.control}
                    name="modelPatterns"
                    render={({ field, fieldState }) => (
                      <ModelPatternsInput
                        label="Connections & models"
                        describedById={
                          fieldState.error ? modelsErrorId : undefined
                        }
                        name="modelPatterns"
                        patterns={field.value}
                        enabledModels={enabledModels}
                        onPatternsChange={field.onChange}
                        onBlur={field.onBlur}
                        inputRef={field.ref}
                      />
                    )}
                  />
                  <Form.Error
                    id={modelsErrorId}
                    message={form.formState.errors.modelPatterns?.message}
                  />
                </div>
                <div className="col-start-2 flex items-center gap-2">
                  <span className="text-muted-foreground text-sm whitespace-nowrap">
                    counted per
                  </span>
                  <div className="w-52">
                    <Controller
                      control={form.control}
                      name="modelScope"
                      render={({ field, fieldState }) => (
                        <SelectInput
                          aria-label="Count models per"
                          value={field.value}
                          options={MODEL_SCOPE_OPTIONS}
                          onValueChange={field.onChange}
                          onBlur={field.onBlur}
                          ref={field.ref}
                          error={Boolean(fieldState.error)}
                          placeholder="Each model"
                        />
                      )}
                    />
                  </div>
                </div>
              </div>
            </div>
          </Form.CompositeField>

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

function getCallerScopeConstraints(
  targets: readonly AsyncAutocompleteOption[],
  supportsGroups: boolean,
): {
  allowed: GatewayRateLimitCallerScope[];
  preferred: GatewayRateLimitCallerScope;
} {
  const isEveryone =
    targets.length === 0 ||
    targets.some((target) => target.value === EVERYONE_TARGET_VALUE);
  if (isEveryone) {
    return {
      allowed: supportsGroups
        ? ["per_api_key", "per_user", "per_group", "shared"]
        : ["per_api_key", "per_user", "shared"],
      preferred: "per_api_key",
    };
  }

  const hasGroup = targets.some((target) =>
    target.value.startsWith(GROUP_TARGET_PREFIX),
  );
  const hasUser = targets.some((target) =>
    target.value.startsWith(USER_TARGET_PREFIX),
  );
  const hasKey = targets.some((target) =>
    target.value.startsWith(API_KEY_TARGET_PREFIX),
  );

  const allowed: GatewayRateLimitCallerScope[] = ["per_api_key"];
  if (hasGroup || hasUser) allowed.push("per_user");
  if (supportsGroups && hasGroup) allowed.push("per_group");
  allowed.push("shared");

  if (hasGroup && !hasUser && !hasKey) {
    return { allowed, preferred: supportsGroups ? "per_group" : "shared" };
  }
  if (hasUser && !hasGroup && !hasKey) {
    return { allowed, preferred: "per_user" };
  }
  return { allowed, preferred: "per_api_key" };
}
