import { useId } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { AllowedModelsPreview } from "@/src/features/ai-gateway/components/AllowedModelsPreview/AllowedModelsPreview";
import {
  GatewayGuardrailTargetsInput,
  type GatewayEveryoneOptionOverride,
  type GatewayGuardrailTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayGuardrailTargetsInput/GatewayGuardrailTargetsInput";
import { ModelPatternsInput } from "@/src/features/ai-gateway/components/ModelPatternsInput/ModelPatternsInput";
import {
  GATEWAY_MODEL_ACCESS_POLICY_EVERYONE_LABEL,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_NAME_LENGTH,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
  GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";

const PATTERN_HELP = [
  { type: "text", text: "Use " },
  { type: "code", text: "*" },
  { type: "text", text: " as a wildcard, e.g. " },
  { type: "code", text: "openai:gpt-5*" },
  { type: "text", text: ". Start with " },
  { type: "code", text: "-" },
  { type: "text", text: " to exclude, e.g. " },
  { type: "code", text: "-*opus*" },
  { type: "text", text: "." },
] as const;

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
  targetPicker: GatewayGuardrailTargetPicker;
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
  const pricedSwitchId = useId();
  const pricedDescriptionId = useId();
  const form = useForm<GatewayModelAccessPolicyFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const patterns = form.watch("allowedModels");
  const onlyPricedModels = form.watch("onlyPricedModels");

  const hasNonBilledModels =
    enabledModels?.models.some(
      (model) => !providerReportsBilledCost(model.provider),
    ) ?? false;
  const pricingPending =
    onlyPricedModels && hasNonBilledModels && pricedModels === undefined;
  const matcher = compileGatewayModelAccessPolicies([
    { allowedModels: patterns, onlyPricedModels },
  ]);
  const matchedModels =
    enabledModels && !pricingPending
      ? enabledModels.models.filter((model) => {
          const isPriced =
            providerReportsBilledCost(model.provider) ||
            (pricedModels?.has(model.model) ?? false);
          return matcher(
            model.slug,
            onlyPricedModels ? { isPriced } : undefined,
          );
        })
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
              description={PATTERN_HELP}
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
            {patterns.length > 0 && matchedModels !== undefined ? (
              <AllowedModelsPreview
                models={matchedModels}
                unknownCatalogConnectionNames={unknownCatalogConnectionNames}
                subjectLabel="Assigned callers"
              />
            ) : null}
          </div>

          <Controller
            control={form.control}
            name="onlyPricedModels"
            render={({ field }) => (
              <div className="flex items-start gap-3 pt-1">
                <Switch
                  id={pricedSwitchId}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  aria-describedby={pricedDescriptionId}
                />
                <div className="flex flex-col gap-0.5">
                  <label
                    htmlFor={pricedSwitchId}
                    className="cursor-pointer text-sm leading-5"
                  >
                    Only allow models with a price
                  </label>
                  <p
                    id={pricedDescriptionId}
                    className="text-muted-foreground text-xs"
                  >
                    Blocks models without an organization or Langfuse price.
                    Providers that report billed cost directly (OpenRouter,
                    Vercel, xAI) are always allowed.
                  </p>
                </div>
              </div>
            )}
          />

          <FormField control={form.control} name="targets" label="Applies to">
            {({ id, inputDescribedById, error, value, onChange }) => (
              <GatewayGuardrailTargetsInput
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
