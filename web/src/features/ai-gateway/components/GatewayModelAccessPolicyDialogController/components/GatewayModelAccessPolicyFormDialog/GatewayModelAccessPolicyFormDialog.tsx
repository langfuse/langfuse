import { useId } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { SwitchInput } from "@/src/components/design-system/SwitchInput/SwitchInput";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { AllowedModelsPreview } from "@/src/features/ai-gateway/components/AllowedModelsPreview/AllowedModelsPreview";
import {
  GatewayTargetsInput,
  type GatewayEveryoneOptionOverride,
  type GatewayTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { ModelPatternsInput } from "@/src/features/ai-gateway/components/ModelPatternsInput/ModelPatternsInput";
import {
  GATEWAY_MODEL_ACCESS_POLICY_EVERYONE_LABEL,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_NAME_LENGTH,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
  GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH,
  GATEWAY_REASONING_LEVEL_DEFAULT_CAP,
  GATEWAY_REASONING_LEVEL_LABELS,
  GATEWAY_REASONING_LEVELS,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { GATEWAY_MODEL_PATTERN_HELP } from "@/src/features/ai-gateway/constants/gatewayModelPatternHelp";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import {
  GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE,
  type GatewayReasoningLevel,
} from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";

const REASONING_LEVEL_OPTIONS = GATEWAY_REASONING_LEVELS.map((level) => ({
  value: level,
  label: GATEWAY_REASONING_LEVEL_LABELS[level],
}));

const formSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Policies need a name")
    .max(GATEWAY_MODEL_ACCESS_POLICY_MAX_NAME_LENGTH),
  allowedModels: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH),
    )
    .min(1, "Add at least one model pattern")
    .max(
      GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
      `Add at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS} model patterns`,
    )
    .refine(
      (patterns) =>
        patterns.some((pattern) => !isGatewayModelExcludePattern(pattern)),
      GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE,
    ),
  onlyPricedModels: z.boolean(),
  allowFastMode: z.boolean(),
  maxReasoningLevel: z.enum(GATEWAY_REASONING_LEVELS).nullable(),
  targets: z
    .array(z.custom<AsyncAutocompleteOption>())
    .min(1, "Select who this policy applies to")
    .max(
      GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
      `Select at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS} targets`,
    ),
});

export type GatewayModelAccessPolicyFormValues = z.infer<typeof formSchema>;

export type GatewayModelAccessPolicyFormDialogProps = {
  mode: "create" | "edit";
  initialValues: GatewayModelAccessPolicyFormValues;
  enabledModels: GatewayEnabledModels | undefined;
  /** Priced model IDs for non-billed-cost providers; used when `onlyPricedModels` is enabled. */
  pricedModels?: ReadonlySet<string>;
  targetPicker: GatewayTargetPicker;
  everyoneOption?: GatewayEveryoneOptionOverride;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: GatewayModelAccessPolicyFormValues) => void;
};

export function GatewayModelAccessPolicyFormDialog({
  mode,
  initialValues,
  enabledModels,
  pricedModels,
  targetPicker,
  everyoneOption = { label: GATEWAY_MODEL_ACCESS_POLICY_EVERYONE_LABEL },
  isSubmitting,
  errorMessage,
  onSubmit,
}: GatewayModelAccessPolicyFormDialogProps) {
  const formId = useId();
  const form = useForm<GatewayModelAccessPolicyFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const patterns = form.watch("allowedModels");
  const onlyPricedModels = form.watch("onlyPricedModels");
  const allowFastMode = form.watch("allowFastMode");
  const maxReasoningLevel = form.watch("maxReasoningLevel");

  const handleAllowFastModeChange = (checked: boolean) => {
    form.setValue("allowFastMode", checked, {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  const handleLimitReasoningChange = (checked: boolean) => {
    form.setValue(
      "maxReasoningLevel",
      checked ? GATEWAY_REASONING_LEVEL_DEFAULT_CAP : null,
      { shouldDirty: true, shouldValidate: true },
    );
  };

  const handleMaxReasoningLevelChange = (level: GatewayReasoningLevel) => {
    form.setValue("maxReasoningLevel", level, {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  const hasNonBilledModels =
    enabledModels?.models.some(
      (model) => !providerReportsBilledCost(model.provider),
    ) ?? false;
  const pricingPending =
    onlyPricedModels && hasNonBilledModels && pricedModels === undefined;
  const matcher = compileGatewayModelAccessPolicies([
    { allowedModels: patterns, onlyPricedModels },
  ]);
  const allowedModelSlugs =
    enabledModels && !pricingPending
      ? new Set(
          enabledModels.models
            .filter((model) => {
              const isPriced =
                providerReportsBilledCost(model.provider) ||
                (pricedModels?.has(model.model) ?? false);
              return matcher.matches(
                model.slug,
                onlyPricedModels ? { isPriced } : undefined,
              );
            })
            .map((model) => model.slug),
        )
      : undefined;
  const unknownCatalogConnectionNames =
    enabledModels?.connections
      .filter((connection) => connection.isCatalogUnknown)
      .map((connection) => connection.name) ?? [];

  const handleValidSubmit = (values: GatewayModelAccessPolicyFormValues) => {
    onSubmit(values);
  };

  return (
    <Dialog
      title={mode === "create" ? "Add access policy" : "Edit access policy"}
      size="md"
      noCapture
      actions={[
        {
          label: mode === "create" ? "Add policy" : "Save changes",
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
            Policies targeting a group, user, or API key replace the{" "}
            {GATEWAY_MODEL_ACCESS_POLICY_EVERYONE_LABEL} policy. If a caller
            matches multiple policies, their allowed models are combined.
          </p>

          <FormField control={form.control} name="name" label="Name">
            {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
              <Input
                id={id}
                aria-describedby={inputDescribedById}
                placeholder="e.g. Frontier models"
                value={value}
                onChange={onChange}
                onBlur={onBlur}
                error={Boolean(error)}
              />
            )}
          </FormField>

          <div className="flex flex-col gap-2">
            <FormField
              control={form.control}
              name="allowedModels"
              label="Models"
              description={GATEWAY_MODEL_PATTERN_HELP}
            >
              {({ inputDescribedById, value, onChange, onBlur, ref }) => (
                <ModelPatternsInput
                  label="Models"
                  describedById={inputDescribedById}
                  name="allowedModels"
                  patterns={value}
                  enabledModels={enabledModels}
                  emptyRepresentsAll={false}
                  onPatternsChange={onChange}
                  onBlur={onBlur}
                  inputRef={ref}
                />
              )}
            </FormField>
            {patterns.length > 0 &&
            enabledModels !== undefined &&
            allowedModelSlugs !== undefined ? (
              <AllowedModelsPreview
                models={enabledModels.models}
                allowedSlugs={allowedModelSlugs}
                unknownCatalogConnectionNames={unknownCatalogConnectionNames}
                subjectLabel="Assigned callers"
              />
            ) : null}
          </div>

          <FormField
            control={form.control}
            name="onlyPricedModels"
            label="Only allow models with a price"
          >
            {({
              id,
              inputDescribedById,
              error,
              name,
              value,
              onChange,
              onBlur,
              ref,
            }) => (
              <SwitchInput
                id={id}
                description="Blocks models without an organization or Langfuse price. Providers that report billed cost directly (OpenRouter, Vercel, xAI) are always allowed."
                name={name}
                checked={value}
                onBlur={onBlur}
                onCheckedChange={onChange}
                ref={ref}
                aria-describedby={inputDescribedById}
                aria-invalid={Boolean(error)}
              />
            )}
          </FormField>

          <RequestOptionsSection
            allowFastMode={allowFastMode}
            maxReasoningLevel={maxReasoningLevel}
            onAllowFastModeChange={handleAllowFastModeChange}
            onLimitReasoningChange={handleLimitReasoningChange}
            onMaxReasoningLevelChange={handleMaxReasoningLevelChange}
          />

          <FormField control={form.control} name="targets" label="Applies to">
            {({ id, inputDescribedById, error, value, onChange }) => (
              <GatewayTargetsInput
                id={id}
                describedById={inputDescribedById}
                value={value}
                onChange={onChange}
                picker={targetPicker}
                everyoneOption={everyoneOption}
                error={Boolean(error)}
              />
            )}
          </FormField>

          {errorMessage !== null ? (
            <Banner variant="error" title="Policy could not be saved">
              {errorMessage}
            </Banner>
          ) : null}
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}

function RequestOptionsSection({
  allowFastMode,
  maxReasoningLevel,
  onAllowFastModeChange,
  onLimitReasoningChange,
  onMaxReasoningLevelChange,
}: {
  allowFastMode: boolean;
  maxReasoningLevel: GatewayReasoningLevel | null;
  onAllowFastModeChange: (checked: boolean) => void;
  onLimitReasoningChange: (checked: boolean) => void;
  onMaxReasoningLevelChange: (level: GatewayReasoningLevel) => void;
}) {
  const allowFastModeId = useId();
  const limitReasoningId = useId();
  const hasReasoningCap = maxReasoningLevel !== null;

  const handleFastModeCheckedChange = (checked: boolean | "indeterminate") => {
    onAllowFastModeChange(checked === true);
  };

  const handleLimitReasoningCheckedChange = (
    checked: boolean | "indeterminate",
  ) => {
    onLimitReasoningChange(checked === true);
  };

  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-foreground text-sm font-bold">Request options</h3>

      <label
        htmlFor={allowFastModeId}
        className="flex cursor-pointer items-start gap-2.5"
      >
        <span className="pt-0.5">
          <Checkbox
            id={allowFastModeId}
            checked={allowFastMode}
            onCheckedChange={handleFastModeCheckedChange}
          />
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="text-foreground text-sm leading-5">
            Allow fast mode
          </span>
          <span className="text-muted-foreground text-xs leading-4">
            Lets eligible callers request provider fast modes.
          </span>
        </span>
      </label>

      <label
        htmlFor={limitReasoningId}
        className="flex cursor-pointer items-start gap-2.5"
      >
        <span className="pt-0.5">
          <Checkbox
            id={limitReasoningId}
            checked={hasReasoningCap}
            onCheckedChange={handleLimitReasoningCheckedChange}
          />
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="text-foreground text-sm leading-5">
            Limit maximum reasoning level
          </span>
          <span className="text-muted-foreground text-xs leading-4">
            Unchecked means no cap. A cap of “none” disables reasoning.
          </span>
        </span>
      </label>

      {hasReasoningCap ? (
        <FormField label="Maximum reasoning level">
          {({ id, inputDescribedById }) => (
            <SelectInput
              id={id}
              aria-describedby={inputDescribedById}
              value={maxReasoningLevel}
              options={REASONING_LEVEL_OPTIONS}
              placeholder="Select maximum reasoning level"
              onValueChange={onMaxReasoningLevelChange}
            />
          )}
        </FormField>
      ) : null}
    </div>
  );
}
