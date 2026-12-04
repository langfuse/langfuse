import { Plus, Trash2 } from "@langfuse/icons";
import { useController, useFieldArray, type Control } from "react-hook-form";

import { Button } from "@/src/components/design-system/Button/Button";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import type { EditableGatewayApiKeyFields } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/types/editableGatewayApiKeyFieldsSchema";

const EMPTY_METADATA_FIELD = { key: "", value: "" };

type GatewayApiKeyMetadataFieldProps<
  TFieldValues extends EditableGatewayApiKeyFields,
> = {
  control: Control<TFieldValues>;
  /** Called instead of removing the last row, e.g. to drop the whole field. */
  onRemoveLast?: () => void;
};

export function GatewayApiKeyMetadataField<
  TFieldValues extends EditableGatewayApiKeyFields,
>({ control, onRemoveLast }: GatewayApiKeyMetadataFieldProps<TFieldValues>) {
  // Control is invariant in its form values, so a form that holds more fields
  // than these is narrowed to the slice this field edits.
  const editableControl =
    control as unknown as Control<EditableGatewayApiKeyFields>;
  const { fields, append, remove } = useFieldArray({
    control: editableControl,
    name: "metadata",
  });
  const handleAdd = () => append(EMPTY_METADATA_FIELD);
  const handleRemove = (index: number) => {
    if (fields.length === 1 && onRemoveLast) onRemoveLast();
    else remove(index);
  };

  return (
    <CustomTooltip
      content={
        <span>
          Attached to every trace from this key, so you can filter and group by
          it.
        </span>
      }
    >
      {({ getTriggerProps }) => (
        <FormField label="Metadata" registerLabelTooltip={getTriggerProps}>
          {(field) => (
            <div
              id={field.id}
              role="group"
              aria-label="Metadata"
              className="flex flex-col items-start gap-2"
            >
              {fields.map((metadataField, index) => (
                <MetadataRow
                  key={metadataField.id}
                  control={editableControl}
                  index={index}
                  onRemove={handleRemove}
                />
              ))}
              <Button
                text="Add metadata"
                variant="text"
                icon={Plus}
                onClick={handleAdd}
              />
            </div>
          )}
        </FormField>
      )}
    </CustomTooltip>
  );
}

function MetadataRow({
  control,
  index,
  onRemove,
}: {
  control: Control<EditableGatewayApiKeyFields>;
  index: number;
  onRemove: (index: number) => void;
}) {
  const { field: keyField } = useController({
    control,
    name: `metadata.${index}.key`,
  });
  const { field: valueField } = useController({
    control,
    name: `metadata.${index}.value`,
  });
  const handleRemove = () => onRemove(index);

  return (
    <div className="ph-no-capture flex w-full items-center gap-2">
      <Input
        aria-label="Metadata key"
        placeholder="key"
        name={keyField.name}
        value={keyField.value}
        onChange={keyField.onChange}
        onBlur={keyField.onBlur}
        ref={keyField.ref}
      />
      <Input
        aria-label="Metadata value"
        placeholder="value"
        name={valueField.name}
        value={valueField.value}
        onChange={valueField.onChange}
        onBlur={valueField.onBlur}
        ref={valueField.ref}
      />
      <IconButton
        icon={Trash2}
        label="Remove metadata field"
        size="sm"
        onClick={handleRemove}
      />
    </div>
  );
}
