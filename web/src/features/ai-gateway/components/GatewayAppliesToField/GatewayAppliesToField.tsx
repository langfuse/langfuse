import type { Control, FieldPathByValue, FieldValues } from "react-hook-form";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import {
  GatewayTargetsInput,
  type GatewayEveryoneOptionOverride,
  type GatewayTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";

export type GatewayAppliesToFieldProps<TFieldValues extends FieldValues> = {
  control: Control<TFieldValues>;
  name: FieldPathByValue<TFieldValues, AsyncAutocompleteOption[]>;
  picker: GatewayTargetPicker;
  everyoneOption?: GatewayEveryoneOptionOverride;
  required?: boolean;
};

/** Shared "Applies to" form field used by guardrails, access policies, rate limits, and bulk target assignment. */
export function GatewayAppliesToField<TFieldValues extends FieldValues>({
  control,
  name,
  picker,
  everyoneOption,
  required,
}: GatewayAppliesToFieldProps<TFieldValues>) {
  return (
    <FormField
      control={control}
      name={name}
      label="Applies to"
      required={required}
    >
      {({ id, inputDescribedById, error, value, onChange }) => (
        <GatewayTargetsInput
          id={id}
          describedById={inputDescribedById}
          value={value}
          onChange={onChange}
          picker={picker}
          everyoneOption={everyoneOption}
          error={Boolean(error)}
        />
      )}
    </FormField>
  );
}
