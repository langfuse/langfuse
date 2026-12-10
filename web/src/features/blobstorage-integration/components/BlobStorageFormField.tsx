import { type ComponentProps, type ReactElement } from "react";

import { FormCompositeField } from "@/src/components/design-system/FormCompositeField/FormCompositeField";
import { FormError } from "@/src/components/design-system/FormError/FormError";

type BlobStorageFormFieldProps = {
  label: string;
  /** Help text rendered between the label and the control. */
  sublabel?: string;
  error?: string;
  registerLabelTooltip?: ComponentProps<
    typeof FormCompositeField
  >["registerLabelTooltip"];
  children: ReactElement;
};

/** Label, explanation, then control. Help text stays visible while a dropdown is open. */
export function BlobStorageFormField({
  label,
  sublabel,
  error,
  registerLabelTooltip,
  children,
}: BlobStorageFormFieldProps) {
  return (
    <FormCompositeField
      label={label}
      sublabel={sublabel}
      registerLabelTooltip={registerLabelTooltip}
    >
      <div className="flex flex-col gap-1">
        {children}
        {error ? <FormError message={error} /> : null}
      </div>
    </FormCompositeField>
  );
}
