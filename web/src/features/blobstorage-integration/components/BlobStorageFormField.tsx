import { cloneElement, type ComponentProps, type ReactElement } from "react";

import { FormField } from "@/src/components/design-system/FormField/FormField";

type BlobStorageFormFieldProps = {
  label: string;
  /** Help text rendered between the label and the control. */
  sublabel?: string;
  error?: string;
  registerLabelTooltip?: ComponentProps<
    typeof FormField
  >["registerLabelTooltip"];
  children: ReactElement<{
    id?: string;
    "aria-describedby"?: string;
  }>;
};

/** Label, explanation, then one control. The label focuses that control. */
export function BlobStorageFormField({
  label,
  sublabel,
  error,
  registerLabelTooltip,
  children,
}: BlobStorageFormFieldProps) {
  return (
    <FormField
      label={label}
      sublabel={sublabel}
      error={error}
      registerLabelTooltip={registerLabelTooltip}
    >
      {({ id, inputDescribedById }) =>
        cloneElement(children, {
          id,
          "aria-describedby": inputDescribedById,
        })
      }
    </FormField>
  );
}
