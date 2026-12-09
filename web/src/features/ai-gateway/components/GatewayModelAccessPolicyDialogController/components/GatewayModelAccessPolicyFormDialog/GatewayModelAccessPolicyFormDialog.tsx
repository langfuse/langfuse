import { useId, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { ExpandToggle } from "@/src/components/design-system/ExpandToggle/ExpandToggle";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { AllowedModelsPreview } from "@/src/features/ai-gateway/components/AllowedModelsPreview/AllowedModelsPreview";
import { PolicyToggleRow } from "@/src/features/ai-gateway/components/GatewayModelAccessPolicyDialogController/components/GatewayModelAccessPolicyFormDialog/components/PolicyToggleRow/PolicyToggleRow";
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
    (enabledModels?.models.some(
      (model) => !providerReportsBilledCost(model.provider),
    ) ??
      false) ||
    (enabledModels?.virtualModels?.some(
      (vm) => (vm.nonBilledTargetModels?.length ?? 0) > 0,
    ) ??
      false);
  const pricingPending =
    onlyPricedModels && hasNonBilledModels && pricedModels === undefined;
  const matcher = compileGatewayModelAccessPolicies([
    { allowedModels: patterns, onlyPricedModels },
  ]);
  const allowedModelSlugs =
    enabledModels && !pricingPending
      ? new Set([
          ...enabledModels.models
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
          ...(enabledModels.virtualModels ?? [])
            .filter((virtualModel) => {
              const isPriced =
                Boolean(virtualModel.hasBilledCostTarget) ||
                (virtualModel.nonBilledTargetModels?.some((model) =>
                  pricedModels?.has(model),
                ) ??
                  false);
              return matcher.matches(
                virtualModel.fullSlug,
                onlyPricedModels ? { isPriced } : undefined,
              );
            })
            .map((virtualModel) => virtualModel.fullSlug),
        ])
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
                virtualModels={enabledModels.virtualModels}
                allowedSlugs={allowedModelSlugs}
                unknownCatalogConnectionNames={unknownCatalogConnectionNames}
                subjectLabel="Assigned callers"
              />
            ) : null}
          </div>

          <Controller
            control={form.control}
            name="onlyPricedModels"
            render={({ field, fieldState }) => (
              <PolicyToggleRow
                label="Only allow models with a price"
                description="Require configured pricing to call a model."
                tooltip="Blocks models without an organization or Langfuse price. Providers that report billed cost directly (OpenRouter, Vercel, xAI) are always allowed."
                name={field.name}
                checked={field.value}
                onBlur={field.onBlur}
                onCheckedChange={field.onChange}
                ref={field.ref}
                aria-invalid={Boolean(fieldState.error)}
              />
            )}
          />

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
  const panelId = useId();
  const [isExpanded, setIsExpanded] = useState(
    () => !allowFastMode || maxReasoningLevel !== null,
  );
  const hasReasoningCap = maxReasoningLevel !== null;

  const handleReasoningLevelValueChange = (next: string) => {
    const match = GATEWAY_REASONING_LEVELS.find((level) => level === next);
    if (match) onMaxReasoningLevelChange(match);
  };

  return (
    <div className="flex flex-col gap-3">
      <h3>
        <ExpandToggle
          expanded={isExpanded}
          onExpandedChange={setIsExpanded}
          label="Request options"
          expandedLabel="Request options"
          variant="icon"
          iconPosition="right"
          size="sm"
          emphasis="strong"
          controls={isExpanded ? panelId : undefined}
        />
      </h3>

      {isExpanded ? (
        <div id={panelId} className="flex flex-col gap-3">
          <PolicyToggleRow
            label="Allow fast mode"
            description="Lets eligible callers request provider fast modes."
            checked={allowFastMode}
            onCheckedChange={onAllowFastModeChange}
          />

          <PolicyToggleRow
            label="Limit reasoning level"
            description="Blocks requests above the selected reasoning level."
            checked={hasReasoningCap}
            onCheckedChange={onLimitReasoningChange}
          >
            {hasReasoningCap ? (
              <Tabs
                activationMode="manual"
                value={maxReasoningLevel}
                onValueChange={handleReasoningLevelValueChange}
              >
                <Tabs.List
                  variant="inset"
                  size="md"
                  layout="full"
                  aria-label="Maximum reasoning level"
                >
                  {GATEWAY_REASONING_LEVELS.map((level) => (
                    <Tabs.Trigger
                      key={level}
                      value={level}
                      label={GATEWAY_REASONING_LEVEL_LABELS[level]}
                    />
                  ))}
                </Tabs.List>
              </Tabs>
            ) : null}
          </PolicyToggleRow>
        </div>
      ) : null}
    </div>
  );
}
