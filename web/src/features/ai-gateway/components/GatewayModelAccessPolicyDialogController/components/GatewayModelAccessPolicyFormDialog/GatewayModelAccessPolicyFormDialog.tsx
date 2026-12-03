import { useId } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { AllowedModelsPreview } from "@/src/features/ai-gateway/components/AllowedModelsPreview/AllowedModelsPreview";
import {
  GatewayGuardrailTargetsInput,
  type GatewayGuardrailTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayGuardrailTargetsInput/GatewayGuardrailTargetsInput";
import { ModelPatternsInput } from "@/src/features/ai-gateway/components/ModelPatternsInput/ModelPatternsInput";
import {
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_NAME_LENGTH,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
  GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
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
    .max(GATEWAY_MODEL_ACCESS_POLICY_MAX_NAME_LENGTH)
    .refine(
      (name) =>
        name.toLowerCase() !==
        GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_NAME.toLowerCase(),
      'The name "Default" is reserved for the built-in default policy',
    ),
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
  targets: z
    .array(z.custom<AsyncAutocompleteOption>())
    .min(1, "Select who this policy applies to")
    .max(
      GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS,
      `Select at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_TARGETS} targets`,
    ),
  excludeFromDefault: z.boolean(),
});

export type GatewayModelAccessPolicyFormValues = z.infer<typeof formSchema>;

export type GatewayModelAccessPolicyFormDialogProps = {
  mode: "create" | "edit";
  initialValues: GatewayModelAccessPolicyFormValues;
  /** True when the org's Default policy currently grants all enabled models (`*`). */
  isDefaultAllModels: boolean;
  enabledModels: GatewayEnabledModels | undefined;
  targetPicker: GatewayGuardrailTargetPicker;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: GatewayModelAccessPolicyFormValues) => void;
};

export function GatewayModelAccessPolicyFormDialog({
  mode,
  initialValues,
  isDefaultAllModels,
  enabledModels,
  targetPicker,
  isSubmitting,
  errorMessage,
  onSubmit,
}: GatewayModelAccessPolicyFormDialogProps) {
  const formId = useId();
  const excludeCheckboxId = useId();
  const form = useForm<GatewayModelAccessPolicyFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const patterns = form.watch("allowedModels");
  const hasSpecificIncludes = patterns.some(
    (pattern) => !isGatewayModelExcludePattern(pattern) && pattern !== "*",
  );
  const showExcludeFromDefaultOption =
    mode === "create" && isDefaultAllModels && hasSpecificIncludes;

  const matchedModels = enabledModels
    ? enabledModels.models.filter((model) =>
        compileGatewayModelAccessPolicies([patterns])(model.slug),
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

          <FormField control={form.control} name="targets" label="Applies to">
            {({ id, inputDescribedById, error, value, onChange }) => (
              <GatewayGuardrailTargetsInput
                id={id}
                describedById={inputDescribedById}
                value={value}
                onChange={onChange}
                picker={targetPicker}
                allowEveryone={false}
                error={Boolean(error)}
              />
            )}
          </FormField>

          {showExcludeFromDefaultOption ? (
            <Banner
              variant="info"
              title="Default currently allows all enabled models"
            >
              <div className="flex flex-col gap-2">
                <p>
                  Everyone in the organization can already call these models
                  through the Default policy unless you exclude them from
                  Default.
                </p>
                <Controller
                  control={form.control}
                  name="excludeFromDefault"
                  render={({ field }) => {
                    const handleCheckedChange = (
                      checked: boolean | "indeterminate",
                    ) => {
                      field.onChange(checked === true);
                    };
                    return (
                      <label
                        htmlFor={excludeCheckboxId}
                        className="flex cursor-pointer items-center gap-2 text-sm"
                      >
                        <Checkbox
                          id={excludeCheckboxId}
                          checked={field.value}
                          onCheckedChange={handleCheckedChange}
                        />
                        <span>Also exclude these patterns from Default</span>
                      </label>
                    );
                  }}
                />
              </div>
            </Banner>
          ) : null}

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
