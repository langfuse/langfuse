import { useId } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { RadioCardGroup } from "@/src/components/design-system/RadioCardGroup/RadioCardGroup";
import { AllowedModelsPreview } from "@/src/features/ai-gateway/components/AllowedModelsPreview/AllowedModelsPreview";
import { ModelPatternsInput } from "@/src/features/ai-gateway/components/ModelPatternsInput/ModelPatternsInput";
import {
  GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS,
  GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayModelAccessPolicies";
import { compileGatewayModelAccessPolicies } from "@/src/features/ai-gateway/fns/compileGatewayModelAccessPolicies";
import { isGatewayModelExcludePattern } from "@/src/features/ai-gateway/fns/gatewayModelPatterns";
import { GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE } from "@/src/features/ai-gateway/types/gatewayModelAccessPolicy";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";

type DefaultAccessPreset = "all" | "custom" | "none";

const PRESET_OPTIONS = [
  { value: "all", label: "All enabled models" },
  { value: "custom", label: "Custom patterns" },
  { value: "none", label: "No models (allow-list)" },
] as const;

const PATTERN_HELP = [
  { type: "text", text: "Use " },
  { type: "code", text: "*" },
  { type: "text", text: " to include all models and " },
  { type: "code", text: "-" },
  { type: "text", text: " to exclude, e.g. " },
  { type: "code", text: "*" },
  { type: "text", text: " with " },
  { type: "code", text: "-*opus*" },
  { type: "text", text: "." },
] as const;

const defaultFormSchema = z
  .object({
    preset: z.enum(["all", "custom", "none"]),
    patterns: z.array(z.string()),
  })
  .superRefine((values, ctx) => {
    if (values.preset !== "custom") return;
    if (values.patterns.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["patterns"],
        message: "Add at least one model pattern",
      });
      return;
    }
    if (values.patterns.length > GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS) {
      ctx.addIssue({
        code: "custom",
        path: ["patterns"],
        message: `Add at most ${GATEWAY_MODEL_ACCESS_POLICY_MAX_PATTERNS} model patterns`,
      });
      return;
    }
    if (
      values.patterns.some(
        (p) =>
          p.trim().length === 0 ||
          p.trim().length > GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH,
      )
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["patterns"],
        message: `Model patterns must be between 1 and ${GATEWAY_MODEL_ACCESS_POLICY_PATTERN_MAX_LENGTH} characters`,
      });
      return;
    }
    if (!values.patterns.some((p) => !isGatewayModelExcludePattern(p))) {
      ctx.addIssue({
        code: "custom",
        path: ["patterns"],
        message: GATEWAY_POLICY_INCLUDE_REQUIRED_MESSAGE,
      });
    }
  });

type DefaultPolicyFormValues = z.infer<typeof defaultFormSchema>;

export type GatewayDefaultModelAccessPolicyDialogProps = {
  initialPatterns: string[];
  enabledModels: GatewayEnabledModels | undefined;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (allowedModels: string[]) => void;
};

export function GatewayDefaultModelAccessPolicyDialog({
  initialPatterns,
  enabledModels,
  isSubmitting,
  errorMessage,
  onSubmit,
}: GatewayDefaultModelAccessPolicyDialogProps) {
  const formId = useId();
  const initialPreset = resolvePreset(initialPatterns);
  const form = useForm<DefaultPolicyFormValues>({
    resolver: zodResolver(defaultFormSchema),
    defaultValues: {
      preset: initialPreset,
      patterns:
        initialPreset === "custom"
          ? initialPatterns
          : [...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS],
    },
    mode: "onChange",
  });

  const preset = form.watch("preset");
  const patterns = form.watch("patterns");

  const matchedModels =
    preset === "custom" && enabledModels
      ? enabledModels.models.filter((model) =>
          compileGatewayModelAccessPolicies([patterns])(model.slug),
        )
      : undefined;
  const unknownCatalogConnectionNames =
    enabledModels?.connections
      .filter((connection) => connection.isCatalogUnknown)
      .map((connection) => connection.name) ?? [];

  const handleValidSubmit = (values: DefaultPolicyFormValues) => {
    if (values.preset === "all") {
      onSubmit([...GATEWAY_MODEL_ACCESS_POLICY_DEFAULT_PATTERNS]);
      return;
    }
    if (values.preset === "none") {
      onSubmit([]);
      return;
    }
    onSubmit(values.patterns);
  };

  return (
    <Dialog
      title="Edit default access"
      size="md"
      noCapture
      actions={[
        {
          label: "Save changes",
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
            Applies to callers who do not match a more specific access policy.
          </p>

          <Controller
            control={form.control}
            name="preset"
            render={({ field }) => (
              <RadioCardGroup
                aria-label="Default model access"
                orientation="vertical"
                options={PRESET_OPTIONS}
                value={field.value}
                onValueChange={field.onChange}
              />
            )}
          />

          {preset === "custom" ? (
            <div className="flex flex-col gap-2">
              <FormField
                control={form.control}
                name="patterns"
                label="Models"
                description={PATTERN_HELP}
              >
                {({ inputDescribedById, value, onChange, onBlur, ref }) => (
                  <ModelPatternsInput
                    label="Models"
                    describedById={inputDescribedById}
                    name="patterns"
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
                  subjectLabel="Organization callers"
                />
              ) : null}
            </div>
          ) : null}

          {preset === "none" ? (
            <Banner variant="info" title="Allow-list mode">
              Callers can only use models explicitly granted to them by a group,
              user, or API key policy. Newly added connections and models start
              blocked by default.
            </Banner>
          ) : null}

          {errorMessage !== null ? (
            <Banner variant="error" title="Default policy could not be saved">
              {errorMessage}
            </Banner>
          ) : null}
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}

function resolvePreset(patterns: readonly string[]): DefaultAccessPreset {
  if (patterns.length === 0) return "none";
  if (patterns.length === 1 && patterns[0] === "*") return "all";
  return "custom";
}
