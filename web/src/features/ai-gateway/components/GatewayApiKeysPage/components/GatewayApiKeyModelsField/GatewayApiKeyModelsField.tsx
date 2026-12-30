import { useController, type Control } from "react-hook-form";

import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { AllowedModelsPreview } from "@/src/features/ai-gateway/components/AllowedModelsPreview/AllowedModelsPreview";
import { ModelPatternsInput } from "@/src/features/ai-gateway/components/ModelPatternsInput/ModelPatternsInput";
import type { EditableGatewayApiKeyFields } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/types/editableGatewayApiKeyFieldsSchema";
import { GATEWAY_MODEL_PATTERN_HELP } from "@/src/features/ai-gateway/constants/gatewayModelPatternHelp";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";

type GatewayApiKeyModelsFieldProps<
  TFieldValues extends EditableGatewayApiKeyFields,
> = {
  control: Control<TFieldValues>;
  /** Undefined hides the allowed models preview. */
  enabledModels: GatewayEnabledModels | undefined;
};

export function GatewayApiKeyModelsField<
  TFieldValues extends EditableGatewayApiKeyFields,
>({ control, enabledModels }: GatewayApiKeyModelsFieldProps<TFieldValues>) {
  // Control is invariant in its form values, so a form that holds more fields
  // than these is narrowed to the slice this field edits.
  const { field } = useController({
    control: control as unknown as Control<EditableGatewayApiKeyFields>,
    name: "modelPatterns",
  });
  const patterns = field.value;
  const allowedSlugs = enabledModels
    ? new Set([
        ...enabledModels.models
          .filter((model) => matchesGatewayPatterns(patterns, model.slug))
          .map((model) => model.slug),
        ...(enabledModels.virtualModels ?? [])
          .filter((virtualModel) =>
            matchesGatewayPatterns(patterns, virtualModel.fullSlug),
          )
          .map((virtualModel) => virtualModel.fullSlug),
      ])
    : undefined;
  const unknownCatalogConnectionNames =
    enabledModels?.connections
      .filter((connection) => connection.isCatalogUnknown)
      .map((connection) => connection.name) ?? [];

  return (
    <div className="flex flex-col gap-2">
      <CustomTooltip
        content={
          <span>
            Limits which models this key can call. Models blocked by access
            policies stay blocked.
          </span>
        }
      >
        {({ getTriggerProps }) => (
          <FormField
            label="Models"
            description={GATEWAY_MODEL_PATTERN_HELP}
            registerLabelTooltip={getTriggerProps}
          >
            {(formField) => (
              <ModelPatternsInput
                label="Models"
                describedById={formField.inputDescribedById}
                name={field.name}
                patterns={patterns}
                enabledModels={enabledModels}
                onPatternsChange={field.onChange}
                onBlur={field.onBlur}
                inputRef={field.ref}
              />
            )}
          </FormField>
        )}
      </CustomTooltip>
      {patterns.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Allowed models: all models allowed by your access policies
        </p>
      ) : null}
      {patterns.length > 0 && enabledModels && allowedSlugs ? (
        <AllowedModelsPreview
          models={enabledModels.models}
          virtualModels={enabledModels.virtualModels}
          allowedSlugs={allowedSlugs}
          unknownCatalogConnectionNames={unknownCatalogConnectionNames}
        />
      ) : null}
    </div>
  );
}
